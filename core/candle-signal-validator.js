/**
 * candle-signal-validator.js
 * Valida sinais da regra de coloração (Candle VERDE = Compra, Candle VERMELHO = Venda)
 * para WDO e WIN, cruzando os demais indicadores na tela, calculando Probabilidade de Acerto
 * e Nível de Confiança, gravando log estruturado de ações e aprendendo com erros e acertos.
 */

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const LEARNING_FILE = path.join(DATA_DIR, 'candle-signal-learning.json');
const ACTIONS_LOG_FILE = path.join(DATA_DIR, 'wdo-agent-actions-log.jsonl');

class CandleSignalValidator {
  constructor() {
    this.minConfirmScore = 50;
    this.minProbabilityPct = 55;
    this.executedBuckets = new Set();
    this.learning = this.loadLearning();
  }

  loadLearning() {
    try {
      if (fs.existsSync(LEARNING_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(LEARNING_FILE, 'utf8'));
        if (parsed && parsed.statsByPattern) return parsed;
      }
    } catch (_) {}
    return {
      totalWins: 0,
      totalLosses: 0,
      consecutiveLossesBySide: { BUY: 0, SELL: 0 },
      cooldownUntilBySide: { BUY: 0, SELL: 0 },
      statsByPattern: {},
      recentLessons: []
    };
  }

  saveLearning() {
    try {
      if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(LEARNING_FILE, JSON.stringify(this.learning, null, 2), 'utf8');
    } catch (_) {}
  }

  appendActionLog(entry) {
    try {
      if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
      const line = JSON.stringify({ timestamp: new Date().toISOString(), ...entry });
      fs.appendFileSync(ACTIONS_LOG_FILE, line + '\n', 'utf8');
    } catch (_) {}
  }

  getCandleBucketKey(ativo, side, now = new Date()) {
    const bucket2m = Math.floor(now.getMinutes() / 2) * 2;
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(bucket2m).padStart(2, '0');
    return `${ativo}_${now.toISOString().slice(0, 10)}_${hh}:${mm}_${side}`;
  }

  markExecuted(bucketKey) {
    if (bucketKey) this.executedBuckets.add(bucketKey);
  }

  /**
   * Registra resultado de um trade encerrado para aprendizado contínuo (erros e acertos)
   */
  recordOutcome({ ativo = 'WDO', side, patternKey, isWin, pnlPoints = 0, entryPrice = null }) {
    if (side !== 'BUY' && side !== 'SELL') return;
    const pKey = patternKey || `${ativo}_${side}_DEFAULT`;
    if (!this.learning.statsByPattern[pKey]) {
      this.learning.statsByPattern[pKey] = { wins: 0, losses: 0, totalPnlPts: 0 };
    }
    if (!Array.isArray(this.learning.recentLossZones)) {
      this.learning.recentLossZones = [];
    }
    const st = this.learning.statsByPattern[pKey];
    if (isWin) {
      this.learning.totalWins++;
      st.wins++;
      this.learning.consecutiveLossesBySide[side] = 0;
      this.learning.cooldownUntilBySide[side] = 0;
    } else {
      this.learning.totalLosses++;
      st.losses++;
      const streak = (this.learning.consecutiveLossesBySide[side] || 0) + 1;
      this.learning.consecutiveLossesBySide[side] = streak;
      // Cooldown adaptativo após erro na mesma direção: 4 min no 1º loss, 10 min a partir do 2º loss seguido
      const cooldownMs = streak >= 2 ? 10 * 60 * 1000 : 4 * 60 * 1000;
      this.learning.cooldownUntilBySide[side] = Date.now() + cooldownMs;
      if (Number.isFinite(Number(entryPrice)) && Number(entryPrice) > 0) {
        this.learning.recentLossZones.unshift({
          ativo,
          side,
          price: Number(entryPrice),
          at: Date.now()
        });
        if (this.learning.recentLossZones.length > 25) {
          this.learning.recentLossZones.pop();
        }
      }
    }
    st.totalPnlPts = Number((st.totalPnlPts + Number(pnlPoints || 0)).toFixed(2));

    const lesson = {
      at: new Date().toISOString(),
      ativo,
      side,
      patternKey: pKey,
      outcome: isWin ? 'ACERTO' : 'ERRO',
      pnlPoints: Number(pnlPoints || 0),
      patternWinRatePct: Number(((st.wins / Math.max(1, st.wins + st.losses)) * 100).toFixed(1))
    };
    this.learning.recentLessons.unshift(lesson);
    if (this.learning.recentLessons.length > 50) this.learning.recentLessons.pop();

    this.saveLearning();
    this.appendActionLog({ type: 'TRADE_OUTCOME_LEARNED', ...lesson });
    return lesson;
  }

  /**
   * Travas rígidas em código baseadas no aprendizado real (impedem repetir loss no mesmo local ou operar contra-tendência):
   * 1. Bloqueio de Zona de Loss (±12 pts WDO / ±400 pts WIN por 20 min na mesma direção)
   * 2. Bloqueio de Cooldown Pós-Loss na mesma direção (4 min após 1º loss, 10 min após 2º loss)
   * 3. Bloqueio Anti-Contra-Tendência (proibido SELL acima da VWAP+EMA9+EMA21 e BUY abaixo da VWAP+EMA9+EMA21)
   */
  checkHardLearningGuard({ ativo = 'WDO', side, currentPrice, platformIndicators = {}, nowMs = Date.now() }) {
    if (side !== 'BUY' && side !== 'SELL') return { blocked: false };
    const px = Number(currentPrice || 0);
    const isWdo = ativo === 'WDO';

    // 1. Trava de Cooldown pós-loss na mesma direção
    const cooldownUntil = (this.learning.cooldownUntilBySide && this.learning.cooldownUntilBySide[side]) || 0;
    if (cooldownUntil > nowMs) {
      const remSec = Math.ceil((cooldownUntil - nowMs) / 1000);
      return {
        blocked: true,
        code: 'TRAVA_COOLDOWN_POS_LOSS',
        reason: `Aprendizado rígido: direção ${side} em pausa por mais ${remSec}s após loss recente (evita sequência de losses no mesmo lado).`
      };
    }

    // 2. Trava de Zona de Loss (nunca repetir loss na mesma faixa de preço)
    const zoneRadius = isWdo ? 12.0 : 400;
    const zoneTtlMs = 20 * 60 * 1000;
    const zones = Array.isArray(this.learning.recentLossZones) ? this.learning.recentLossZones : [];
    const hitZone = zones.find(z =>
      z && z.ativo === ativo && z.side === side &&
      (nowMs - Number(z.at || 0)) <= zoneTtlMs &&
      px > 0 && Math.abs(px - Number(z.price || 0)) <= zoneRadius
    );
    if (hitZone) {
      const remMin = Math.ceil((zoneTtlMs - (nowMs - hitZone.at)) / 60000);
      return {
        blocked: true,
        code: 'TRAVA_ZONA_LOSS',
        reason: `Aprendizado rígido: ${side} bloqueado em ${px} — já houve LOSS nessa mesma região (${hitZone.price}, raio ±${zoneRadius} pts, bloqueio por mais ${remMin} min).`
      };
    }

    // 3. Trava Anti-Contra-Tendência e Anti-Exaustão (proibido comprar topo esticado ou vender fundo esticado)
    const pi = platformIndicators || {};
    const vwap = Number(pi.vwapDaily || pi.vwap || 0);
    const ema9 = Number(pi.ema9 || 0);
    const ema21 = Number(pi.ema21 || 0);
    const atrUpper = Number(pi.atrUpper || 0);
    const atrLower = Number(pi.atrLower || 0);
    const rawStoch = (pi.stochRsi != null && Number(pi.stochRsi) >= 0) ? Number(pi.stochRsi) : null;
    const stochNorm = rawStoch === null ? null : (rawStoch > 1.5 ? rawStoch / 100 : rawStoch);

    if (px > 0 && vwap > 0 && ema9 > 0 && ema21 > 0) {
      if (side === 'SELL' && px > vwap && px > ema9 && px > ema21) {
        return {
          blocked: true,
          code: 'TRAVA_ANTI_VENDA_CONTRA_TENDENCIA',
          reason: `Aprendizado rígido: SELL bloqueado em ${px} — preço ACIMA da VWAP (${vwap}), EMA9 (${ema9}) e EMA21 (${ema21}). Proibido vender contra tendência tentando adivinhar topo.`
        };
      }
      if (side === 'BUY' && px < vwap && px < ema9 && px < ema21) {
        return {
          blocked: true,
          code: 'TRAVA_ANTI_COMPRA_CONTRA_TENDENCIA',
          reason: `Aprendizado rígido: BUY bloqueado em ${px} — preço ABAIXO da VWAP (${vwap}), EMA9 (${ema9}) e EMA21 (${ema21}). Proibido comprar contra tendência tentando adivinhar fundo.`
        };
      }
    }

    // 4. Trava Anti-Exaustão / Perseguição de Topo ou Fundo (evita comprar no topo esticado como em 5803)
    const maxDistEma9 = isWdo ? 5.0 : 180;
    const atrMargin = isWdo ? 2.0 : 80;
    if (side === 'BUY' && px > 0) {
      if (ema9 > 0 && (px - ema9) > maxDistEma9) {
        return {
          blocked: true,
          code: 'TRAVA_COMPRA_ESTICADA_EMA9',
          reason: `BUY bloqueado em ${px}: preço esticado +${(px - ema9).toFixed(1)} pts acima da EMA9 (${ema9}). Aguardar pullback na média.`
        };
      }
      if (atrUpper > 0 && px >= (atrUpper - atrMargin)) {
        return {
          blocked: true,
          code: 'TRAVA_COMPRA_TOPO_ATR',
          reason: `BUY bloqueado em ${px}: colado/acima do teto Frasson ATR (${atrUpper}) — região de exaustão de topo.`
        };
      }
      if (stochNorm !== null && stochNorm >= 0.80) {
        return {
          blocked: true,
          code: 'TRAVA_COMPRA_SOBRECOMPRADA',
          reason: `BUY bloqueado em ${px}: IFR Estocástico em sobrecompra (${stochNorm.toFixed(2)} >= 0.80).`
        };
      }
    }
    if (side === 'SELL' && px > 0) {
      if (ema9 > 0 && (ema9 - px) > maxDistEma9) {
        return {
          blocked: true,
          code: 'TRAVA_VENDA_ESTICADA_EMA9',
          reason: `SELL bloqueado em ${px}: preço esticado -${(ema9 - px).toFixed(1)} pts abaixo da EMA9 (${ema9}). Aguardar pullback na média.`
        };
      }
      if (atrLower > 0 && px <= (atrLower + atrMargin)) {
        return {
          blocked: true,
          code: 'TRAVA_VENDA_FUNDO_ATR',
          reason: `SELL bloqueado em ${px}: colado/abaixo do fundo Frasson ATR (${atrLower}) — região de exaustão de fundo.`
        };
      }
      if (stochNorm !== null && stochNorm <= 0.20) {
        return {
          blocked: true,
          code: 'TRAVA_VENDA_SOBREVENDIDA',
          reason: `SELL bloqueado em ${px}: IFR Estocástico em sobrevenda (${stochNorm.toFixed(2)} <= 0.20).`
        };
      }
    }

    return { blocked: false };
  }

  validate({
    ativo = 'WDO',
    candleColorSignal,
    currentPrice,
    platformIndicators = {},
    cumulativeDelta = 0,
    aggressionRatio = 50,
    now = new Date()
  }) {
    const color = candleColorSignal && candleColorSignal.color ? String(candleColorSignal.color).toUpperCase() : 'NEUTRAL';
    if (color !== 'GREEN' && color !== 'RED') {
      return {
        approved: false,
        side: 'NONE',
        score: 0,
        probabilityPct: 0,
        confidenceLevel: 'BAIXA',
        status: 'AGUARDANDO_CANDLE_COLORIDO',
        reasons: ['Último candle sem coloração verde/vermelha.']
      };
    }

    const side = color === 'GREEN' ? 'BUY' : 'SELL';
    const bucketKey = this.getCandleBucketKey(ativo, side, now);
    if (this.executedBuckets.has(bucketKey)) {
      return {
        approved: false,
        side,
        score: 0,
        probabilityPct: 0,
        confidenceLevel: 'BAIXA',
        status: 'CANDLE_JA_EXECUTADO',
        bucketKey,
        reasons: [`Sinal ${side} já executado neste candle (${bucketKey}).`]
      };
    }

    // Proteção de aprendizado pós-erro na mesma direção
    const nowMs = now.getTime();
    const cooldownUntil = (this.learning.cooldownUntilBySide && this.learning.cooldownUntilBySide[side]) || 0;
    if (cooldownUntil > nowMs) {
      const remSec = Math.ceil((cooldownUntil - nowMs) / 1000);
      const res = {
        approved: false,
        side,
        score: 0,
        probabilityPct: 0,
        confidenceLevel: 'BAIXA',
        bucketKey,
        status: 'VETO_APRENDIZADO_POS_ERRO',
        reasons: [`Aprendizado pós-erro: direção ${side} em pausa por mais ${remSec}s após stop recente.`]
      };
      this.appendActionLog({ type: 'SIGNAL_BLOCKED', ativo, price: currentPrice, ...res });
      return res;
    }

    const price = Number(currentPrice || 0);
    const pi = platformIndicators || {};
    const vwap = Number(pi.vwapDaily || pi.vwap || 0);
    const ema9 = Number(pi.ema9 || 0);
    const ema21 = Number(pi.ema21 || 0);
    const ema200 = Number(pi.ema200 || 0);
    const atrUpper = Number(pi.atrUpper || 0);
    const atrLower = Number(pi.atrLower || 0);
    const stochRaw = (pi.stochRsi != null && Number(pi.stochRsi) >= 0)
      ? Number(pi.stochRsi)
      : ((pi.rsi != null && Number(pi.rsi) > 0) ? Number(pi.rsi) : null);
    const stochNorm = stochRaw != null ? (stochRaw > 1.05 ? stochRaw / 100 : stochRaw) : null;
    const delta = Number(cumulativeDelta || 0);
    const aggr = Number(aggressionRatio ?? 50);
    const pmBuy = Number(pi.powerMeterBuyPct || 0);
    const pmSell = Number(pi.powerMeterSellPct || 0);
    const hasPm = (pmBuy + pmSell) > 0;

    // Tolerância de extensão ATR calibrada por ativo (WDO = 3.0 pts, WIN = 50 pts)
    const atrBuffer = ativo === 'WDO' ? 3.0 : 50;

    let score = 0;
    const reasons = [];
    const vetoes = [];
    const breakdown = {};

    if (side === 'BUY') {
      if ((ema9 > 0 && ema21 > 0 && (ema9 >= ema21 || price > ema21)) || (ema9 > 0 && ema21 <= 0 && price >= ema9)) {
        score += 25;
        breakdown.ema = 'OK (+25)';
        reasons.push(`EMA9 (${ema9}) / Preço (${price}) alinhados para compra vs EMA21 (${ema21}).`);
      } else {
        breakdown.ema = 'CONTRA (0)';
        reasons.push(`EMA9 (${ema9}) abaixo de EMA21 (${ema21}) e preço abaixo da EMA21.`);
      }

      if (vwap > 0 && price >= vwap) {
        score += 25;
        breakdown.vwap = 'OK (+25)';
        reasons.push(`Preço (${price}) acima da VWAP (${vwap}).`);
      } else if (vwap > 0) {
        breakdown.vwap = 'ABAIXO (0)';
        reasons.push(`Preço (${price}) abaixo da VWAP (${vwap}).`);
      }

      if (hasPm && pmSell >= 58) {
        vetoes.push(`VETO_AGRESSOR_CONTRA_COMPRA: Medidor Agressor inferior vendedor (${pmBuy}% compra vs ${pmSell}% venda).`);
        breakdown.powerMeter = 'CONTRA (VETO)';
      } else if (delta >= 0 || aggr >= 52 || (hasPm && pmBuy >= 52)) {
        score += 25;
        breakdown.delta = 'OK (+25)';
        reasons.push(`Fluxo/Delta comprador confirmando (Delta=${delta}, Agressor=${hasPm ? `${pmBuy}%/${pmSell}%` : `${aggr.toFixed(1)}%`}).`);
      } else {
        breakdown.delta = 'CONTRA (0)';
        if (delta < 0 && aggr <= 40) {
          vetoes.push(`VETO_DELTA_CONTRA_COMPRA: Candle VERDE rejeitado — fluxo fortemente vendedor (Delta=${delta}, Agressão=${aggr.toFixed(1)}%).`);
        }
      }

      if (atrUpper > 0 && price > atrUpper + atrBuffer) {
        vetoes.push(`VETO_ESTICADO_COMPRA: Preço (${price}) já esticado acima do Frasson ATR superior (${atrUpper}).`);
        breakdown.atrStoch = 'ESTICADO (0)';
      } else if (stochNorm === null || stochNorm <= 0.88) {
        score += 15;
        breakdown.atrStoch = 'OK (+15)';
      } else {
        breakdown.atrStoch = 'SOBRECOMPRADO (0)';
        reasons.push(`IFR Estocástico em extremo superior (${stochNorm.toFixed(2)}).`);
      }

      if (ema200 > 0 && price >= ema200) {
        score += 10;
        breakdown.ema200 = 'OK (+10)';
      } else {
        breakdown.ema200 = 'NEUTRO (0)';
      }
    } else {
      if ((ema9 > 0 && ema21 > 0 && (ema9 <= ema21 || price < ema21)) || (ema9 > 0 && ema21 <= 0 && price <= ema9)) {
        score += 25;
        breakdown.ema = 'OK (+25)';
        reasons.push(`EMA9 (${ema9}) / Preço (${price}) alinhados para venda vs EMA21 (${ema21}).`);
      } else {
        breakdown.ema = 'CONTRA (0)';
        reasons.push(`EMA9 (${ema9}) acima de EMA21 (${ema21}) e preço acima da EMA21.`);
      }

      if (vwap > 0 && price <= vwap) {
        score += 25;
        breakdown.vwap = 'OK (+25)';
        reasons.push(`Preço (${price}) abaixo da VWAP (${vwap}).`);
      } else if (vwap > 0) {
        breakdown.vwap = 'ACIMA (0)';
        reasons.push(`Preço (${price}) acima da VWAP (${vwap}).`);
      }

      if (hasPm && pmBuy >= 58) {
        vetoes.push(`VETO_AGRESSOR_CONTRA_VENDA: Medidor Agressor inferior comprador (${pmBuy}% compra vs ${pmSell}% venda).`);
        breakdown.powerMeter = 'CONTRA (VETO)';
      } else if (delta <= 0 || aggr <= 48 || (hasPm && pmSell >= 52)) {
        score += 25;
        breakdown.delta = 'OK (+25)';
        reasons.push(`Fluxo/Delta vendedor confirmando (Delta=${delta}, Agressor=${hasPm ? `${pmBuy}%/${pmSell}%` : `${aggr.toFixed(1)}%`}).`);
      } else {
        breakdown.delta = 'CONTRA (0)';
        if (delta > 0 && aggr >= 60) {
          vetoes.push(`VETO_DELTA_CONTRA_VENDA: Candle VERMELHO rejeitado — fluxo fortemente comprador (Delta=${delta}, Agressão=${aggr.toFixed(1)}%).`);
        }
      }

      if (atrLower > 0 && price < atrLower - atrBuffer) {
        vetoes.push(`VETO_ESTICADO_VENDA: Preço (${price}) já esticado abaixo do Frasson ATR inferior (${atrLower}).`);
        breakdown.atrStoch = 'ESTICADO (0)';
      } else if (stochNorm === null || stochNorm >= 0.12) {
        score += 15;
        breakdown.atrStoch = 'OK (+15)';
      } else {
        breakdown.atrStoch = 'SOBREVENDIDO (0)';
        reasons.push(`IFR Estocástico em extremo inferior (${stochNorm.toFixed(2)}).`);
      }

      if (ema200 > 0 && price <= ema200) {
        score += 10;
        breakdown.ema200 = 'OK (+10)';
      } else {
        breakdown.ema200 = 'NEUTRO (0)';
      }
    }

    // Cálculo de Probabilidade de Acerto ajustada pelo aprendizado (erros e acertos do padrão)
    const vwapTag = breakdown.vwap && breakdown.vwap.startsWith('OK') ? 'VWAP_OK' : 'VWAP_CONTRA';
    const emaTag = breakdown.ema && breakdown.ema.startsWith('OK') ? 'EMA_OK' : 'EMA_CONTRA';
    const patternKey = `${ativo}_${side}_${vwapTag}_${emaTag}`;
    const hist = this.learning.statsByPattern[patternKey];
    const baseProb = 38 + (score * 0.42); // score 50 -> 59%, score 75 -> 69.5%, score 100 -> 80%
    let learnedAdj = 0;
    if (hist && (hist.wins + hist.losses) >= 3) {
      const empiricalWr = (hist.wins / (hist.wins + hist.losses)) * 100;
      learnedAdj = Math.max(-15, Math.min(12, (empiricalWr - 55) * 0.4));
    }
    const probabilityPct = Number(Math.max(10, Math.min(90, baseProb + learnedAdj)).toFixed(1));
    const confidenceLevel = probabilityPct >= 70 && score >= 75
      ? 'ALTA'
      : (probabilityPct >= this.minProbabilityPct && score >= this.minConfirmScore ? 'MEDIA' : 'BAIXA');

    if (vetoes.length > 0) {
      const res = {
        approved: false,
        side,
        score,
        probabilityPct,
        confidenceLevel: 'BAIXA',
        patternKey,
        bucketKey,
        status: 'CANDLE_COLORIDO_VETADO',
        reasons: [...vetoes, ...reasons],
        breakdown
      };
      this.appendActionLog({ type: 'SIGNAL_VETOED', ativo, price, ...res });
      return res;
    }

    if (score < this.minConfirmScore || probabilityPct < this.minProbabilityPct) {
      const res = {
        approved: false,
        side,
        score,
        probabilityPct,
        confidenceLevel,
        patternKey,
        bucketKey,
        status: 'PROBABILIDADE_OU_CONFIANCA_INSUFICIENTE',
        reasons: [
          `Candle ${color} (${side}) bloqueado: Prob=${probabilityPct}% (mín ${this.minProbabilityPct}%), Score=${score}/100, Confiança=${confidenceLevel}.`,
          ...reasons
        ],
        breakdown
      };
      this.appendActionLog({ type: 'SIGNAL_REJECTED', ativo, price, ...res });
      return res;
    }

    const res = {
      approved: true,
      side,
      score,
      probabilityPct,
      confidenceLevel,
      patternKey,
      bucketKey,
      status: 'APROVADO_CANDLE_COLORIDO',
      reasons: [
        `Candle ${color} (${side}) APROVADO: Prob=${probabilityPct}% | Confiança=${confidenceLevel} | Score=${score}/100 | Padrão=${patternKey}.`,
        ...reasons
      ],
      breakdown
    };
    this.appendActionLog({ type: 'SIGNAL_APPROVED', ativo, price, ...res });
    return res;
  }
}

module.exports = new CandleSignalValidator();
module.exports.CandleSignalValidator = CandleSignalValidator;
