/**
 * optimal-entry-point-finder.js
 * Motor Cirúrgico de Pontos Ótimos de Entrada (Sniper 2 Fases — Trader Agent B3)
 *
 * REGRA CENTRAL (solicitada pelo usuário):
 *  - NUNCA entra no exato segundo em que o sinal aparece!
 *  - Assim que o sinal (BUY ou SELL) chega, analisa TODOS os níveis estruturais
 *    (EMA9, VWAP, EMA21, StopATR, Suporte/Resistência, TR - Pontos de Decisão)
 *    e escolhe o MELHOR PONTO DE ENTRADA (sempre >= 1.5 pt melhor que o preço do sinal no WDO / >= 60 pts no WIN):
 *      * BUY:  espera recuo para comprar MAIS BARATO (mínimo -1.5 a -2.0 pts abaixo do sinal, ou no suporte/EMA9/VWAP).
 *      * SELL: espera repique para vender MAIS CARO (mínimo +1.5 a +2.0 pts acima do sinal, ou na resistência/EMA9/VWAP).
 *  - FASE 1 (REACHED_ZONE): aguarda tick a tick o preço tocar o Ponto Ótimo (até 4 minutos).
 *  - FASE 2 (REJECTION_CONFIRM): após tocar o Ponto Ótimo, aguarda confirmação de virada de 0.5 pt (WDO) / 20 pts (WIN)
 *    a favor da direção — disparando exatamente na rejeição do topo/fundo do pullback!
 */

class OptimalEntryPointFinder {
  constructor() {
    this.pendingByAsset = {};
  }

  _roundTick(price, tickSize) {
    return Number((Math.round(price / tickSize) * tickSize).toFixed(2));
  }

  /**
   * Analisa o melhor ponto de entrada quando o sinal chega — SEMPRE retorna ARM_SNIPER (nunca entra no susto).
   */
  findOptimalEntry({
    ativo = 'WDO',
    side = 'BUY',
    currentPrice = 0,
    indicators = {},
    zoneReport = null,
    decisionPoints = null,
    stopAtrLevel = 0
  }) {
    if ((side !== 'BUY' && side !== 'SELL') || !(currentPrice > 0)) {
      return { action: 'ENTER_NOW', optimalPrice: currentPrice, triggerPrice: currentPrice, distPts: 0, anchorLabel: 'PRECO_ATUAL', reason: 'Preço inválido.' };
    }

    const isWdo = ativo === 'WDO';
    const isBuy = side === 'BUY';
    const tick = isWdo ? 0.5 : 5.0;
    const minBetterDist = isWdo ? 1.5 : 60;   // Exige pelo menos 1.5 pt melhor que o preço do sinal!
    const defaultBetterDist = isWdo ? 2.0 : 80; // Recuo/repique técnico padrão se não houver apoio entre 1.5 e 5.5 pts
    const maxPullbackDist = isWdo ? 6.0 : 240;  // Máximo de recuo realista para não perder o movimento
    const invalidationExtra = isWdo ? 3.0 : 120;

    const candidates = [];
    const addCand = (label, lvl, weight = 1) => {
      const lv = Number(lvl || 0);
      if (!(lv > 0)) return;
      // Para BUY: melhor ponto é ABAIXO do preço atual (dist > 0)
      // Para SELL: melhor ponto é ACIMA do preço atual (dist > 0)
      const betterDist = isBuy ? (currentPrice - lv) : (lv - currentPrice);
      if (betterDist >= minBetterDist && betterDist <= maxPullbackDist) {
        candidates.push({
          label,
          level: this._roundTick(lv, tick),
          distPts: Number(betterDist.toFixed(2)),
          weight
        });
      }
    };

    addCand('EMA9', indicators.ema9, 3);
    addCand('VWAP', indicators.vwapDaily || indicators.vwap, 3);
    addCand('EMA21', indicators.ema21, 2);
    addCand('StopATR', stopAtrLevel, 2);

    if (zoneReport && zoneReport.available) {
      if (isBuy && zoneReport.nearestSupport) addCand('Suporte', zoneReport.nearestSupport.level, 3);
      if (!isBuy && zoneReport.nearestResistance) addCand('Resistencia', zoneReport.nearestResistance.level, 3);
    }

    if (decisionPoints && decisionPoints.available) {
      addCand('Max_Ant', decisionPoints.priorHigh, 2);
      addCand('Min_Ant', decisionPoints.priorLow, 2);
      addCand('Ajuste_Ant', decisionPoints.priorSettlement, 2);
      addCand('Abertura_Ant', decisionPoints.priorOpen, 1);
    }

    let chosenLevel;
    let chosenLabel;
    let chosenDist;

    if (candidates.length > 0) {
      // Escolhe o nível mais próximo que garanta pelo menos 1.5 pt de melhoria real (priorizando peso em empate)
      candidates.sort((a, b) => (a.distPts - b.distPts) || (b.weight - a.weight));
      const best = candidates[0];
      chosenLevel = best.level;
      chosenLabel = best.label;
      chosenDist = best.distPts;
    } else {
      // Nenhum apoio estrutural entre 1.5 e 6.0 pts: aguarda recuo/repique técnico cirúrgico de 2.0 pts!
      chosenLevel = isBuy
        ? this._roundTick(currentPrice - defaultBetterDist, tick)
        : this._roundTick(currentPrice + defaultBetterDist, tick);
      chosenLabel = isBuy ? 'RECUO_OTIMO' : 'REPIQUE_OTIMO';
      chosenDist = defaultBetterDist;
    }

    const triggerPrice = chosenLevel;
    const invalidationPrice = isBuy
      ? this._roundTick(chosenLevel - invalidationExtra, tick)
      : this._roundTick(chosenLevel + invalidationExtra, tick);

    return {
      action: 'ARM_SNIPER',
      optimalPrice: chosenLevel,
      triggerPrice,
      invalidationPrice,
      distPts: chosenDist,
      anchorLabel: chosenLabel,
      reason: `SNIPER_CIRURGICO: sinal ${side} em ${currentPrice} NÃO executado no susto — aguardando melhor ponto em ${triggerPrice} (${chosenLabel}, ${chosenDist} pts melhor) + virada de confirmação!`
    };
  }

  armSniper({ ativo, side, optimalPlan, signalPayload, ttlMs = 240000, nowMs = Date.now() }) {
    this.pendingByAsset[ativo] = {
      ativo,
      side,
      optimalPrice: optimalPlan.optimalPrice,
      triggerPrice: optimalPlan.triggerPrice,
      invalidationPrice: optimalPlan.invalidationPrice,
      anchorLabel: optimalPlan.anchorLabel,
      armedAt: nowMs,
      expiresAt: nowMs + ttlMs,
      zoneTouched: false,
      extremeInZone: null,
      signalPayload
    };
    return this.pendingByAsset[ativo];
  }

  clearSniper(ativo) {
    delete this.pendingByAsset[ativo];
  }

  getPending(ativo) {
    return this.pendingByAsset[ativo] || null;
  }

  /**
   * Monitora tick a tick as 2 fases do Sniper Cirúrgico:
   *  - Fase 1: aguarda o preço tocar o Ponto Ótimo (triggerPrice).
   *  - Fase 2: após tocar, acompanha o extremo no pullback e dispara assim que vira 0.5 pt (WDO) / 20 pts (WIN) a favor!
   */
  checkPendingTick({ ativo, currentPrice, bookMapFlow = null, nowMs = Date.now() }) {
    const p = this.pendingByAsset[ativo];
    if (!p || !(currentPrice > 0)) return { status: 'NONE' };

    if (nowMs > p.expiresAt) {
      delete this.pendingByAsset[ativo];
      return { status: 'EXPIRED', reason: `Sniper ${p.side} @ ${p.triggerPrice} (${p.anchorLabel}) expirou (4 min) sem atingir o ponto ótimo.` };
    }

    const isWdo = ativo === 'WDO';
    const isBuy = p.side === 'BUY';
    const turnConfirmPts = isWdo ? 0.5 : 20;

    // 1. Invalidação estrutural (rompeu demais contra o ponto ótimo -> cancela sem entrar em faca caindo!)
    if ((isBuy && currentPrice <= p.invalidationPrice) || (!isBuy && currentPrice >= p.invalidationPrice)) {
      delete this.pendingByAsset[ativo];
      return {
        status: 'INVALIDATED',
        reason: `Sniper ${p.side} cancelado: preço (${currentPrice}) rompeu invalidação ${p.invalidationPrice} (${p.anchorLabel} ${p.optimalPrice}).`
      };
    }

    // 2. Mapa de Fluxo virou fortemente contra (>= 35 contra) -> cancela
    const bmScore = Number((bookMapFlow && bookMapFlow.available && bookMapFlow.directionalScore) || 0);
    if ((isBuy && bmScore <= -35) || (!isBuy && bmScore >= 35)) {
      delete this.pendingByAsset[ativo];
      return {
        status: 'INVALIDATED',
        reason: `Sniper ${p.side} cancelado: Mapa de Fluxo virou forte contra (${bmScore}).`
      };
    }

    // 3. FASE 1 — Verifica se o preço tocou o Ponto Ótimo
    if (!p.zoneTouched) {
      if ((isBuy && currentPrice <= p.triggerPrice) || (!isBuy && currentPrice >= p.triggerPrice)) {
        p.zoneTouched = true;
        p.extremeInZone = currentPrice;
        return {
          status: 'WAITING',
          pending: p,
          distRemaining: 0,
          remSec: Math.max(0, Math.ceil((p.expiresAt - nowMs) / 1000)),
          reason: `PONTO ÓTIMO TOCADO (${p.side} @ ${currentPrice} em ${p.anchorLabel} ${p.optimalPrice}) — aguardando virada de +${turnConfirmPts} pt a favor para disparo cirúrgico!`
        };
      }
      const distRemaining = Number(Math.abs(currentPrice - p.triggerPrice).toFixed(2));
      const remSec = Math.max(0, Math.ceil((p.expiresAt - nowMs) / 1000));
      return {
        status: 'WAITING',
        pending: p,
        distRemaining,
        remSec,
        reason: `Aguardando melhor ponto ${p.side} @ ${p.triggerPrice} (${p.anchorLabel}) | Atual: ${currentPrice} (faltam ${distRemaining} pts | ${remSec}s).`
      };
    }

    // 4. FASE 2 — Já tocou o Ponto Ótimo! Atualiza o extremo e dispara na virada de 0.5 pt a favor!
    if (isBuy) {
      if (currentPrice < p.extremeInZone) {
        p.extremeInZone = currentPrice;
        return {
          status: 'WAITING',
          pending: p,
          distRemaining: 0,
          remSec: Math.max(0, Math.ceil((p.expiresAt - nowMs) / 1000)),
          reason: `BUY no ponto ótimo buscando melhor fundo (${currentPrice}) — aguardando virada +${turnConfirmPts} pt para entrar no fundo exato!`
        };
      }
      if ((currentPrice - p.extremeInZone) >= turnConfirmPts) {
        const triggered = { ...p };
        delete this.pendingByAsset[ativo];
        return {
          status: 'TRIGGER_NOW',
          pending: triggered,
          reason: `SNIPER_CIRURGICO_DISPARADO: BUY em ${currentPrice} após rejeição confirmada no fundo ${triggered.extremeInZone} (${triggered.anchorLabel} ${triggered.optimalPrice})!`
        };
      }
    } else {
      if (currentPrice > p.extremeInZone) {
        p.extremeInZone = currentPrice;
        return {
          status: 'WAITING',
          pending: p,
          distRemaining: 0,
          remSec: Math.max(0, Math.ceil((p.expiresAt - nowMs) / 1000)),
          reason: `SELL no ponto ótimo buscando melhor topo (${currentPrice}) — aguardando virada -${turnConfirmPts} pt para entrar no topo exato!`
        };
      }
      if ((p.extremeInZone - currentPrice) >= turnConfirmPts) {
        const triggered = { ...p };
        delete this.pendingByAsset[ativo];
        return {
          status: 'TRIGGER_NOW',
          pending: triggered,
          reason: `SNIPER_CIRURGICO_DISPARADO: SELL em ${currentPrice} após rejeição confirmada no topo ${triggered.extremeInZone} (${triggered.anchorLabel} ${triggered.optimalPrice})!`
        };
      }
    }

    return {
      status: 'WAITING',
      pending: p,
      distRemaining: 0,
      remSec: Math.max(0, Math.ceil((p.expiresAt - nowMs) / 1000)),
      reason: `Na zona ótima ${p.side} (extremo ${p.extremeInZone}) — aguardando virada de ${turnConfirmPts} pt a favor.`
    };
  }
}

module.exports = { OptimalEntryPointFinder };
