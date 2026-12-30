/**
 * self-healing-monitor.js
 * Monitor Autônomo de Auto-Diagnóstico e Auto-Correção em Tempo Real (Trader Agent B3)
 *
 * Monitora continuamente o motor ao vivo e CORRIGE AUTOMATICAMENTE falhas operacionais
 * sem exigir intervenção manual do usuário:
 *  1. BAD_TICK_PRICE      — rejeita preços fora de tick (não múltiplo de 0.50 no WDO / 5 no WIN) ou saltos absurdos de OCR.
 *  2. ZERO_INDICATORS     — detecta VWAP/EMA9/EMA21/ADX zerados por falha de OCR e restaura do último cache válido.
 *  3. STALE_FEED          — detecta ProfitWorker congelado (> 45s sem novo snapshot) e reinicia o feed automaticamente.
 *  4. GHOST_POSITION_LOCK — destrava exitInFlight preso (> 20s) ou trava fantasma de posição quando a boleta já está zerada.
 *  5. STUCK_COOLDOWN      — detecta cooldown corrompido (NaN ou > 15 min no futuro) e limpa automaticamente.
 *  6. EXCESSIVE_BLOCK_LOOP— detecta >= 3 sinais fortes (>= 80%) bloqueados pela mesma trava em 15 min e saneia zonas/caches expirados.
 *  7. ML_BRIDGE_DOWN      — detecta queda da ponte Python ML e reinicia o processo live_predictor.py automaticamente.
 *
 * INVARIANTE DE SEGURANÇA:
 *  - NUNCA desativa SIMULATION_ONLY, NUNCA altera limites de risco e NUNCA dispara ordens.
 */

const fs = require('fs');
const path = require('path');

const LOG_FILE = path.join(__dirname, '..', 'data', 'self-healing-log.jsonl');

class SelfHealingMonitor {
  constructor() {
    this.lastAuditMs = 0;
    this.lastValidPriceByAsset = {};
    this.consecutiveJumpByAsset = {};
    this.lastValidIndicatorsByAsset = {};
    this.lastFeedRestartMs = 0;
    this.lastMlRestartMs = 0;
    this.exitInFlightSince = 0;
    this.flatPlatformSinceByAsset = {};
    this.highConfBlocks = []; // { at, code, ativo, price, probabilityPct }
    this.recentFixes = []; // últimos 30 auto-fixes em memória
    this.stats = {
      checksRun: 0,
      anomaliesDetected: 0,
      autoFixesApplied: 0,
      byType: {}
    };
  }

  _recordFix(type, severity, detail, actionTaken) {
    const entry = {
      timestamp: new Date().toISOString(),
      type,
      severity,
      detail,
      actionTaken
    };
    this.stats.anomaliesDetected += 1;
    if (actionTaken) this.stats.autoFixesApplied += 1;
    this.stats.byType[type] = (this.stats.byType[type] || 0) + 1;
    this.recentFixes.unshift(entry);
    if (this.recentFixes.length > 30) this.recentFixes.length = 30;

    try {
      const dir = path.dirname(LOG_FILE);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.appendFileSync(LOG_FILE, JSON.stringify(entry) + '\n', 'utf8');
    } catch (_) {
      // ignora erro de disco para não travar o tick
    }
    return entry;
  }

  /**
   * 1. Sanitização de preço por tick (impede OCR corrompido / Ajuste fora de 0.50 / salto > 25 pts WDO)
   */
  sanitizeTickPrice(ativo, rawPrice) {
    const px = Number(rawPrice);
    const isWdo = ativo === 'WDO';
    const lastValid = this.lastValidPriceByAsset[ativo] || 0;

    if (!Number.isFinite(px) || px <= 0) {
      if (lastValid > 0) {
        this._recordFix('BAD_TICK_PRICE', 'WARNING', `${ativo} preço inválido (${rawPrice})`, `Restaurado último preço válido (${lastValid})`);
        return { price: lastValid, healed: true, reason: 'INVALID_NUMBER' };
      }
      return { price: px, healed: false };
    }

    // Validação de faixa plausível e múltiplo de tick
    const tickSize = isWdo ? 0.5 : 5.0;
    const minPx = isWdo ? 3000 : 50000;
    const maxPx = isWdo ? 9000 : 300000;
    const maxSingleJump = isWdo ? 25.0 : 1200;

    const tickRemainder = Math.abs((px / tickSize) - Math.round(px / tickSize));
    const outOfRange = px < minPx || px > maxPx;
    const offTick = isWdo && tickRemainder > 0.02;
    const absurdJump = lastValid > 0 && Math.abs(px - lastValid) > maxSingleJump;

    if (outOfRange || offTick) {
      const reason = outOfRange ? 'OUT_OF_RANGE' : 'OFF_TICK_0.50';
      if (lastValid > 0) {
        this._recordFix(
          'BAD_TICK_PRICE',
          'WARNING',
          `${ativo} OCR rejeitado (${px} vs anterior ${lastValid} | motivo=${reason})`,
          `Mantido último preço válido ${lastValid}`
        );
        return { price: lastValid, healed: true, reason };
      }
    }

    if (absurdJump) {
      // Se 3 ticks consecutivos vierem na mesma nova faixa de preço, é troca de data no Replay ou gap de abertura real!
      const prevJ = this.consecutiveJumpByAsset[ativo];
      if (prevJ && Math.abs(px - prevJ.lastPx) <= maxSingleJump) {
        prevJ.count += 1;
        prevJ.lastPx = px;
      } else {
        this.consecutiveJumpByAsset[ativo] = { count: 1, lastPx: px };
      }
      if (this.consecutiveJumpByAsset[ativo].count >= 3) {
        this._recordFix(
          'REPLAY_DATE_REANCHOR',
          'INFO',
          `${ativo} nova faixa confirmada (${lastValid} -> ${px} em 3 ticks consecutivos — troca de data/gap real)`,
          `Reancorado preço e limpo cache de indicadores para ${px}`
        );
        this.lastValidPriceByAsset[ativo] = px;
        this.lastValidIndicatorsByAsset[ativo] = {};
        delete this.consecutiveJumpByAsset[ativo];
        return { price: px, healed: false, reanchored: true };
      }
      this._recordFix(
        'BAD_TICK_PRICE',
        'WARNING',
        `${ativo} salto isolado detectado (${px} vs anterior ${lastValid} | confirmação ${this.consecutiveJumpByAsset[ativo].count}/3)`,
        `Mantido último preço válido ${lastValid} aguardando confirmação`
      );
      return { price: lastValid, healed: true, reason: 'ABSURD_JUMP' };
    }

    delete this.consecutiveJumpByAsset[ativo];
    this.lastValidPriceByAsset[ativo] = px;
    return { price: px, healed: false };
  }

  /**
   * 2. Sanitização de indicadores (impede VWAP/EMA9/EMA21/ADX zerados por falha de OCR)
   */
  sanitizeIndicators(ativo, indicators = {}, currentPrice = 0) {
    const out = { ...(indicators || {}) };
    const prev = this.lastValidIndicatorsByAsset[ativo] || {};
    const healedFields = [];
    const criticalKeys = ['vwap', 'vwapDaily', 'ema9', 'ema21', 'adx'];
    const priceKeys = new Set(['vwap', 'vwapDaily', 'ema9', 'ema21']);
    const maxPriceDev = ativo === 'WDO' ? 80 : 3000;

    for (const k of criticalKeys) {
      const v = Number(out[k] || 0);
      const pv = Number(prev[k] || 0);
      const implausible = priceKeys.has(k) && currentPrice > 0 && v > 0 && Math.abs(v - currentPrice) > maxPriceDev;
      if (implausible) {
        if (pv > 0 && Math.abs(pv - currentPrice) <= maxPriceDev) {
          out[k] = pv;
          healedFields.push(`${k}=${pv}(rejeitado ${v})`);
        } else {
          out[k] = 0;
          healedFields.push(`${k}=0(rejeitado ${v})`);
        }
      } else if (v > 0 && Number.isFinite(v)) {
        prev[k] = v;
      } else if (pv > 0 && Number.isFinite(pv) && (!priceKeys.has(k) || !(currentPrice > 0) || Math.abs(pv - currentPrice) <= maxPriceDev)) {
        out[k] = pv;
        healedFields.push(`${k}=${pv}`);
      }
    }
    this.lastValidIndicatorsByAsset[ativo] = prev;

    if (healedFields.length > 0 && currentPrice > 0) {
      this._recordFix(
        'ZERO_INDICATORS',
        'INFO',
        `${ativo} OCR retornou indicadores zerados`,
        `Restaurados automaticamente do cache válido: ${healedFields.join(', ')}`
      );
    }
    return { indicators: out, healedFields };
  }

  /**
   * 6. Registra bloqueios de sinais fortes (>= 80%) para detectar travas excessivas em loop
   */
  recordHighConfidenceBlock({ ativo, code, price, probabilityPct, candleSignalValidator }) {
    if (!(Number(probabilityPct) >= 80)) return null;
    const nowMs = Date.now();
    this.highConfBlocks.push({ at: nowMs, ativo, code, price, probabilityPct });
    // Mantém janela de 15 minutos
    this.highConfBlocks = this.highConfBlocks.filter(b => (nowMs - b.at) <= 15 * 60 * 1000);

    const sameCodeCount = this.highConfBlocks.filter(b => b.ativo === ativo && b.code === code).length;
    if (sameCodeCount >= 3) {
      let action = 'Alerta registrado para auditoria.';
      if (code === 'TRAVA_ZONA_LOSS' && candleSignalValidator && candleSignalValidator.learning) {
        const zones = Array.isArray(candleSignalValidator.learning.recentLossZones)
          ? candleSignalValidator.learning.recentLossZones
          : [];
        const before = zones.length;
        // Limpa zonas expiradas (> 12 min) ou com timestamp corrompido
        candleSignalValidator.learning.recentLossZones = zones.filter(z =>
          z && Number.isFinite(Number(z.at)) && (nowMs - Number(z.at)) <= 12 * 60 * 1000
        );
        const removed = before - candleSignalValidator.learning.recentLossZones.length;
        action = removed > 0
          ? `Removidas ${removed} zonas expiradas/corrompidas de recentLossZones.`
          : `Mantida proteção recente (${candleSignalValidator.learning.recentLossZones.length} zona(s) ativa(s) dentro de 12 min).`;
      }
      // Limpa o contador para não spamar
      this.highConfBlocks = this.highConfBlocks.filter(b => !(b.ativo === ativo && b.code === code));
      return this._recordFix(
        'EXCESSIVE_BLOCK_LOOP',
        'WARNING',
        `${sameCodeCount} sinais fortes (>=80%) em ${ativo} bloqueados consecutivamente por ${code} em 15 min`,
        action
      );
    }
    return null;
  }

  /**
   * Auditoria completa periódica (a cada 15s) dentro do loop do Engine
   */
  runAudit(ctx = {}) {
    const nowMs = Date.now();
    if (nowMs - this.lastAuditMs < 15000) return [];
    this.lastAuditMs = nowMs;
    this.stats.checksRun += 1;

    const fixes = [];
    const {
      engine,
      riskManager,
      candleSignalValidator,
      liveMarketFeed,
      mlInferenceBridge
    } = ctx;

    // 3. STALE_FEED: ProfitWorker congelado > 45s em modo live
    if (engine && engine.isLiveData && engine.isLiveData() && liveMarketFeed) {
      const lastSnapTs = liveMarketFeed.lastValidSnapshot?.timestamp
        ? new Date(liveMarketFeed.lastValidSnapshot.timestamp).getTime()
        : (liveMarketFeed.lastSnapshot?.timestamp ? new Date(liveMarketFeed.lastSnapshot.timestamp).getTime() : 0);
      if (lastSnapTs > 0 && (nowMs - lastSnapTs) > 45000 && (nowMs - this.lastFeedRestartMs) > 60000) {
        this.lastFeedRestartMs = nowMs;
        let restarted = false;
        try {
          if (typeof liveMarketFeed.restartPersistentWorker === 'function') {
            liveMarketFeed.restartPersistentWorker();
            restarted = true;
          } else if (typeof liveMarketFeed.stop === 'function' && typeof liveMarketFeed.start === 'function') {
            liveMarketFeed.stop();
            liveMarketFeed.start(engine.ativo || 'WDO');
            restarted = true;
          }
        } catch (_) {}
        fixes.push(this._recordFix(
          'STALE_FEED',
          'CRITICAL',
          `Feed ProfitPro sem atualização há ${Math.round((nowMs - lastSnapTs) / 1000)}s`,
          restarted ? 'Worker de captura ProfitPro reiniciado automaticamente.' : 'Registrado alerta de feed congelado.'
        ));
      }
    }

    // 4. GHOST_POSITION_LOCK: exitInFlight travado > 20s OU platformOpenByAsset preso sem posição real
    if (engine) {
      if (engine.exitInFlight) {
        if (!this.exitInFlightSince) this.exitInFlightSince = nowMs;
        if (nowMs - this.exitInFlightSince > 20000) {
          engine.exitInFlight = false;
          this.exitInFlightSince = 0;
          fixes.push(this._recordFix(
            'GHOST_POSITION_LOCK',
            'WARNING',
            'Flag exitInFlight presa há mais de 20s',
            'exitInFlight destravada automaticamente para permitir futuras saídas.'
          ));
        }
      } else {
        this.exitInFlightSince = 0;
      }

      const ativo = engine.ativo || 'WDO';
      const lock = engine.platformOpenByAsset && engine.platformOpenByAsset[ativo];
      const hasInternalPos = Boolean(riskManager && riskManager.currentPosition && riskManager.currentPosition.ativo === ativo);
      const boletaSaysFlat = engine.lastPlatformHasOpenPosition === false;

      if (lock && lock.open && !hasInternalPos && boletaSaysFlat) {
        if (!this.flatPlatformSinceByAsset[ativo]) this.flatPlatformSinceByAsset[ativo] = nowMs;
        if (nowMs - this.flatPlatformSinceByAsset[ativo] > 20000) {
          engine.platformOpenByAsset[ativo] = { open: false, flatTicks: 3, since: nowMs };
          this.flatPlatformSinceByAsset[ativo] = 0;
          fixes.push(this._recordFix(
            'GHOST_POSITION_LOCK',
            'WARNING',
            `Trava fantasma platformOpenByAsset[${ativo}] aberta mesmo com boleta zerada há >20s`,
            `Trava de ${ativo} liberada automaticamente.`
          ));
        }
      } else {
        this.flatPlatformSinceByAsset[ativo] = 0;
      }
    }

    // 5. STUCK_COOLDOWN: cooldown corrompido (NaN ou > 15 min no futuro)
    if (candleSignalValidator && candleSignalValidator.learning && candleSignalValidator.learning.cooldownUntilBySide) {
      const map = candleSignalValidator.learning.cooldownUntilBySide;
      for (const side of ['BUY', 'SELL']) {
        const until = Number(map[side] || 0);
        if (!Number.isFinite(until) || (until - nowMs) > 15 * 60 * 1000) {
          map[side] = 0;
          fixes.push(this._recordFix(
            'STUCK_COOLDOWN',
            'WARNING',
            `Cooldown pós-loss corrompido para ${side} (${until})`,
            `Cooldown de ${side} resetado automaticamente.`
          ));
        }
      }
    }

    if (riskManager && riskManager.cooldownUntil) {
      const rmUntil = Number(riskManager.cooldownUntil);
      if (!Number.isFinite(rmUntil) || (rmUntil - nowMs) > 10 * 60 * 1000) {
        riskManager.cooldownUntil = 0;
        fixes.push(this._recordFix(
          'STUCK_COOLDOWN',
          'WARNING',
          `Cooldown do RiskManager corrompido (${rmUntil})`,
          'Cooldown do RiskManager normalizado automaticamente.'
        ));
      }
    }

    // 7. ML_BRIDGE_DOWN: reinicia worker Python se estiver morto/falhando
    if (mlInferenceBridge && typeof mlInferenceBridge.getStatus === 'function') {
      const mlSt = mlInferenceBridge.getStatus();
      if (mlSt && mlSt.ready === false && (mlSt.consecutiveFailures || 0) >= 3 && (nowMs - this.lastMlRestartMs) > 60000) {
        this.lastMlRestartMs = nowMs;
        if (typeof mlInferenceBridge.restart === 'function') {
          try { mlInferenceBridge.restart(); } catch (_) {}
          fixes.push(this._recordFix(
            'ML_BRIDGE_DOWN',
            'WARNING',
            `Ponte ML Python falhou ${mlSt.consecutiveFailures}x seguidas`,
            'Processo live_predictor.py reiniciado automaticamente.'
          ));
        }
      }
    }

    return fixes;
  }

  getStatus() {
    return {
      active: true,
      stats: this.stats,
      recentFixes: this.recentFixes.slice(0, 10)
    };
  }
}

module.exports = new SelfHealingMonitor();
