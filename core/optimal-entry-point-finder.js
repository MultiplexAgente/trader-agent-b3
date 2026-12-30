/**
 * optimal-entry-point-finder.js
 * Motor de Pontos Ótimos de Entrada (Sniper de Pullback — Trader Agent B3)
 *
 * Resolve o erro clássico de entrar "caro" na direção certa e tomar stop no recuo antes do mercado andar:
 *  1. Calcula o Ponto Ótimo Estrutural de Compra (abaixo do preço: EMA9, VWAP, Suporte, StopATR, TR-PD)
 *     ou de Venda (acima do preço: EMA9, VWAP, Resistência, StopATR, TR-PD).
 *  2. Se o preço atual JÁ está dentro da Zona Ótima (<= 1.5 pt WDO / <= 60 pts WIN do apoio):
 *     -> ENTER_NOW (executa imediatamente no ponto ótimo!).
 *  3. Se o preço está esticado (> 1.5 pt do apoio):
 *     -> ARM_SNIPER (arma espera tick-a-tick de até 3 min pelo recuo até o ponto ótimo!).
 *  4. Tick a tick (a cada 3-5s), assim que o preço toca o Ponto Ótimo sem romper/invalidar o nível:
 *     -> TRIGGER_NOW (dispara a entrada exatamente no ponto ótimo!).
 */

class OptimalEntryPointFinder {
  constructor() {
    this.pendingByAsset = {}; // { WDO: { side, optimalPrice, triggerPrice, invalidationPrice, armedAt, expiresAt, signal, context } }
  }

  _roundTick(price, tickSize) {
    return Number((Math.round(price / tickSize) * tickSize).toFixed(2));
  }

  /**
   * Calcula o ponto ótimo estrutural de entrada para BUY ou SELL.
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
      return { action: 'ENTER_NOW', optimalPrice: currentPrice, distPts: 0, anchorLabel: 'PRECO_ATUAL', reason: 'Preço atual.' };
    }

    const isWdo = ativo === 'WDO';
    const isBuy = side === 'BUY';
    const tick = isWdo ? 0.5 : 5.0;
    const immediateTol = isWdo ? 1.5 : 60; // Entra na hora se já está colado (<= 1.5 pt) no apoio (evita perder entrada por 0.01 pt!)
    const maxPullbackDist = isWdo ? 10.0 : 400; // Considera apoios estruturais até 10 pts atrás
    const frontRunBuffer = isWdo ? 0.5 : 20; // Entra 0.5 pt antes do nível exato para não perder por 1 tick!

    const candidates = [];
    const addCand = (label, lvl, weight = 1) => {
      const lv = Number(lvl || 0);
      if (!(lv > 0)) return;
      const dist = isBuy ? (currentPrice - lv) : (lv - currentPrice);
      // Apoio válido: atrás do preço (dist >= -0.5 pt) e dentro do pullback realista (<= 5.5 pts)
      if (dist >= -tick && dist <= maxPullbackDist) {
        candidates.push({ label, level: this._roundTick(lv, tick), distPts: Number(Math.max(0, dist).toFixed(2)), weight });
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

    if (candidates.length === 0) {
      // NUNCA persegue o topo do candle em FLUXO_DIRETO! Arma Sniper num recuo técnico mínimo de 2.0 pts (WDO) / 80 pts (WIN).
      const pullbackStep = isWdo ? 2.0 : 80;
      const invStep = isWdo ? 4.5 : 180;
      const optFallback = isBuy
        ? this._roundTick(currentPrice - pullbackStep, tick)
        : this._roundTick(currentPrice + pullbackStep, tick);
      const invFallback = isBuy
        ? this._roundTick(currentPrice - invStep, tick)
        : this._roundTick(currentPrice + invStep, tick);
      return {
        action: 'ARM_SNIPER',
        optimalPrice: optFallback,
        triggerPrice: optFallback,
        invalidationPrice: invFallback,
        distPts: pullbackStep,
        anchorLabel: 'RECUO_TECNICO',
        reason: `SNIPER_RECUO_TECNICO: preço esticado em ${currentPrice} sem apoio colado — aguardando recuo de ${pullbackStep} pts até ${optFallback} antes de entrar!`
      };
    }

    // Escolhe o apoio mais próximo e forte (priorizando níveis dentro de 0.5 a 3.5 pts)
    candidates.sort((a, b) => (a.distPts - b.distPts) || (b.weight - a.weight));
    const best = candidates[0];

    // Se já estamos em cima do ponto ótimo (<= 1.5 pt WDO / <= 60 pts WIN), executa IMEDIATAMENTE!
    if (best.distPts <= immediateTol) {
      return {
        action: 'ENTER_NOW',
        optimalPrice: best.level,
        triggerPrice: currentPrice,
        distPts: best.distPts,
        anchorLabel: best.label,
        reason: `PONTO_OTIMO_ATINGIDO: preço (${currentPrice}) já está a ${best.distPts} pts de ${best.label} (${best.level}) — executando agora!`
      };
    }

    // Caso contrário, preço está adiantado (> 1.5 pt do apoio): ARMA SNIPER para pegar o recuo no ponto ótimo!
    const triggerPrice = isBuy
      ? this._roundTick(best.level + frontRunBuffer, tick)
      : this._roundTick(best.level - frontRunBuffer, tick);
    const invalidationDist = isWdo ? 2.5 : 100;
    const invalidationPrice = isBuy
      ? this._roundTick(best.level - invalidationDist, tick)
      : this._roundTick(best.level + invalidationDist, tick);

    return {
      action: 'ARM_SNIPER',
      optimalPrice: best.level,
      triggerPrice,
      invalidationPrice,
      distPts: best.distPts,
      anchorLabel: best.label,
      reason: `SNIPER_PONTO_OTIMO: ${side} adiantada em ${currentPrice} (${best.distPts} pts de ${best.label} ${best.level}) — aguardando recuo até ${triggerPrice} (invalidação ${invalidationPrice})!`
    };
  }

  armSniper({ ativo, side, optimalPlan, signalPayload, ttlMs = 180000, nowMs = Date.now() }) {
    this.pendingByAsset[ativo] = {
      ativo,
      side,
      optimalPrice: optimalPlan.optimalPrice,
      triggerPrice: optimalPlan.triggerPrice,
      invalidationPrice: optimalPlan.invalidationPrice,
      anchorLabel: optimalPlan.anchorLabel,
      armedAt: nowMs,
      expiresAt: nowMs + ttlMs,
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
   * Avalia tick a tick se o preço tocou o Ponto Ótimo armado.
   */
  checkPendingTick({ ativo, currentPrice, bookMapFlow = null, nowMs = Date.now() }) {
    const p = this.pendingByAsset[ativo];
    if (!p || !(currentPrice > 0)) return { status: 'NONE' };

    if (nowMs > p.expiresAt) {
      delete this.pendingByAsset[ativo];
      return { status: 'EXPIRED', reason: `Sniper ${p.side} @ ${p.triggerPrice} (${p.anchorLabel}) expirou sem recuar até o ponto ótimo.` };
    }

    const isBuy = p.side === 'BUY';

    // Se rompeu com força além da invalidação (estrutura perdida), cancela o sniper!
    if ((isBuy && currentPrice <= p.invalidationPrice) || (!isBuy && currentPrice >= p.invalidationPrice)) {
      delete this.pendingByAsset[ativo];
      return {
        status: 'INVALIDATED',
        reason: `Sniper ${p.side} cancelado: preço (${currentPrice}) perdeu invalidação ${p.invalidationPrice} (${p.anchorLabel} ${p.optimalPrice}).`
      };
    }

    // Se Mapa de Fluxo virou fortemente contra (>= 35 contra), cancela o sniper!
    const bmScore = Number((bookMapFlow && bookMapFlow.available && bookMapFlow.directionalScore) || 0);
    if ((isBuy && bmScore <= -35) || (!isBuy && bmScore >= 35)) {
      delete this.pendingByAsset[ativo];
      return {
        status: 'INVALIDATED',
        reason: `Sniper ${p.side} cancelado: Mapa de Fluxo virou forte contra (${bmScore}).`
      };
    }

    // GATILHO DO PONTO ÓTIMO ATINGIDO!
    if ((isBuy && currentPrice <= p.triggerPrice) || (!isBuy && currentPrice >= p.triggerPrice)) {
      const triggered = { ...p };
      delete this.pendingByAsset[ativo];
      return {
        status: 'TRIGGER_NOW',
        pending: triggered,
        reason: `PONTO_OTIMO_DISPARADO: ${triggered.side} em ${currentPrice} (alvo ótimo ${triggered.triggerPrice} em ${triggered.anchorLabel} ${triggered.optimalPrice}) — executando no ponto exato!`
      };
    }

    const distRemaining = Number(Math.abs(currentPrice - p.triggerPrice).toFixed(2));
    const remSec = Math.max(0, Math.ceil((p.expiresAt - nowMs) / 1000));
    return {
      status: 'WAITING',
      pending: p,
      distRemaining,
      remSec,
      reason: `Aguardando ponto ótimo ${p.side} @ ${p.triggerPrice} (${p.anchorLabel} ${p.optimalPrice}) | Atual: ${currentPrice} (faltam ${distRemaining} pts | ${remSec}s).`
    };
  }
}

module.exports = { OptimalEntryPointFinder };
