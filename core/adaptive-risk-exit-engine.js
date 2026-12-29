/**
 * adaptive-risk-exit-engine.js
 * Adaptive Risk & Exit Engine + 3-Phase Intelligent Trailing Stop + OrderFlowTrailingController + ExitIntelligenceAI
 *
 * Regras invioláveis:
 * - Funciona de forma independente dos agentes de análise.
 * - O stop NUNCA pode ser ampliado para aumentar o prejuízo potencial.
 * - Rejeita entradas cujo stop estrutural exceda o limite de risco do ativo.
 * - Máquina de estados em 3 fases:
 *     FASE 1 (0R..1R): PROTECAO_INICIAL (preserva stop estrutural)
 *     FASE 2 (>=1.0R..<1.5R): PROTECAO_CAPITAL (break-even + custos/slippage)
 *     FASE 3 (>=1.5R): PROTECAO_LUCRO (trailing adaptativo HWM - k*ATR / LWM + k*ATR + Order Flow)
 */

const fs = require('fs');
const path = require('path');

const CONFIG_PATH = path.join(__dirname, '..', 'config', 'adaptive-risk-config.json');

function loadRiskConfig() {
  return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
}

function roundToTick(price, tickSize) {
  return Number((Math.round(price / tickSize) * tickSize).toFixed(2));
}

/**
 * Controlador de Trailing por Order Flow
 */
class OrderFlowTrailingController {
  evaluate({ side, orderflow = {}, structure = {}, cfg }) {
    const kMin = cfg.trailingKMin || 1.0;
    const kDef = cfg.trailingKDefault || 1.25;
    const kMax = cfg.trailingKMax || 1.5;

    const delta = Number(orderflow.recentDeltaChange ?? orderflow.candleDelta ?? 0);
    const aggBuy = Number(orderflow.aggressionBuyPct ?? 50);
    const imb = Number(orderflow.bookImbalancePct ?? 50);
    const absorption = String(orderflow.absorptionSide || 'NONE').toUpperCase();
    const liquidityReplenished = Boolean(orderflow.liquidityReplenished);
    const structureBroken = Boolean(structure.supportOrResistanceBroken);

    const reasons = [];
    let k = kDef;
    let action = 'MAINTAIN';

    if (structureBroken) {
      reasons.push('Perda da estrutura de suporte/resistência detectada.');
      return { recommendedK: kMin, action: 'RECOMMEND_CLOSE', reasons };
    }

    const favorableFlow = side === 'BUY'
      ? (delta > 0 && aggBuy >= 54 && imb >= 52)
      : (delta < 0 && aggBuy <= 46 && imb <= 48);

    const adverseAbsorption = (side === 'BUY' && absorption === 'SELL') || (side === 'SELL' && absorption === 'BUY');
    const adverseFlow = side === 'BUY'
      ? (delta < 0 && aggBuy <= 44)
      : (delta > 0 && aggBuy >= 56);

    if (favorableFlow && !adverseAbsorption) {
      k = Math.min(kMax, kDef + (liquidityReplenished ? 0.25 : 0.15));
      action = 'PRESERVE_DISTANCE';
      reasons.push('Fluxo e book consistentes a favor da posição — preservando maior distância no trailing.');
    } else if (adverseAbsorption || adverseFlow) {
      k = kMin;
      action = 'TIGHTEN';
      if (adverseAbsorption) reasons.push(`Absorção contrária detectada (${absorption}) — apertando proteção.`);
      if (adverseFlow) reasons.push('Fluxo/agressão virou contra a posição — apertando proteção.');
    } else {
      reasons.push('Fluxo equilibrado — mantendo multiplicador padrão k.');
    }

    return { recommendedK: Number(k.toFixed(2)), action, reasons };
  }
}

/**
 * Exit Intelligence AI — avalia continuamente as 9 perguntas institucionais de gestão da posição
 */
class ExitIntelligenceAI {
  evaluate({ position, currentPrice, indicators = {}, orderflow = {}, ofDecision }) {
    const isBuy = position.side === 'BUY';
    const rMult = position.initialRiskPts > 0
      ? (isBuy ? (currentPrice - position.entryPrice) : (position.entryPrice - currentPrice)) / position.initialRiskPts
      : 0;

    const ema9 = Number(indicators.ema9 || 0);
    const vwap = Number(indicators.vwapDaily || indicators.vwap || 0);
    const structureValid = isBuy
      ? (ema9 <= 0 || currentPrice >= ema9 - (position.atr || 2))
      : (ema9 <= 0 || currentPrice <= ema9 + (position.atr || 2));

    const aggressionFading = ofDecision && ofDecision.action === 'TIGHTEN';
    const contraryAbsorption = (isBuy && orderflow.absorptionSide === 'SELL') || (!isBuy && orderflow.absorptionSide === 'BUY');
    const targetValid = isBuy ? (position.takeProfit > currentPrice) : (position.takeProfit < currentPrice);

    const recommendation = (ofDecision && ofDecision.action === 'RECOMMEND_CLOSE' && rMult > 0.3)
      ? 'CLOSE'
      : 'HOLD';

    return {
      rMultiple: Number(rMult.toFixed(2)),
      answers: {
        structureStillValid: structureValid,
        stopCorrectlyPositioned: true,
        safeToProtectCapital: rMult >= 1.0,
        trailingTooTight: false,
        aggressionFading: Boolean(aggressionFading),
        contraryAbsorption: Boolean(contraryAbsorption),
        hasContinuationPotential: structureValid && !contraryAbsorption,
        targetStillValid: targetValid,
        holdOrClose: recommendation
      },
      recommendation
    };
  }
}

class AdaptiveRiskExitEngine {
  constructor(customConfig = null) {
    this.config = customConfig || loadRiskConfig();
    this.ofController = new OrderFlowTrailingController();
    this.exitAI = new ExitIntelligenceAI();
    this.lastEventKeyByPos = new Map();
  }

  getAssetConfig(ativo) {
    const key = String(ativo || 'WDO').toUpperCase();
    return this.config.assets[key] || this.config.assets.WDO;
  }

  /**
   * 9.1 Stop Loss Estrutural Adaptativo + 9.5 Take Profit Adaptativo
   */
  planEntryRisk({
    ativo = 'WDO',
    side,
    entryPrice,
    structuralLow,
    structuralHigh,
    atr,
    contracts = 1,
    barriers = {},
    targetR = null
  }) {
    const cfg = this.getAssetConfig(ativo);
    const isBuy = side === 'BUY';
    const safeAtr = Math.max(cfg.tickSize * 2, Number(atr || (ativo === 'WDO' ? 4.0 : 120)));
    const margin = cfg.structuralAtrMargin * safeAtr;

    let rawStop;
    if (isBuy) {
      const sLow = (structuralLow != null && Number.isFinite(Number(structuralLow)) && Number(structuralLow) > 0)
        ? Number(structuralLow)
        : null;
      const refLow = (sLow !== null && sLow < entryPrice)
        ? sLow
        : (entryPrice - safeAtr);
      rawStop = roundToTick(refLow - margin, cfg.tickSize);
    } else {
      const sHigh = (structuralHigh != null && Number.isFinite(Number(structuralHigh)) && Number(structuralHigh) > 0)
        ? Number(structuralHigh)
        : null;
      const refHigh = (sHigh !== null && sHigh > entryPrice)
        ? sHigh
        : (entryPrice + safeAtr);
      rawStop = roundToTick(refHigh + margin, cfg.tickSize);
    }

    const stopDistPts = isBuy ? (entryPrice - rawStop) : (rawStop - entryPrice);
    if (stopDistPts < cfg.minStopPts) {
      rawStop = isBuy
        ? roundToTick(entryPrice - cfg.minStopPts, cfg.tickSize)
        : roundToTick(entryPrice + cfg.minStopPts, cfg.tickSize);
    }

    const finalStopDist = Number(Math.abs(entryPrice - rawStop).toFixed(2));
    const maxRiskBRL = finalStopDist * cfg.pointValueBRL * contracts + cfg.estimatedCostRoundTripBRL * contracts;

    if (finalStopDist > cfg.maxStopPts || maxRiskBRL > cfg.maxRiskPerTradeBRL) {
      return {
        approved: false,
        code: 'RISK_LIMIT_EXCEEDED',
        reason: `Stop estrutural (${finalStopDist} pts / R$ ${maxRiskBRL.toFixed(2)}) excede o limite de risco (${cfg.maxStopPts} pts / R$ ${cfg.maxRiskPerTradeBRL.toFixed(2)}).`,
        stopLoss: rawStop,
        stopDistPts: finalStopDist,
        riskBRL: Number(maxRiskBRL.toFixed(2))
      };
    }

    // Alvo adaptativo (padrão 2R experimental, ajustado se houver barreira relevante muito próxima)
    const desiredR = Number(targetR || cfg.defaultTargetR || 2.0);
    let targetDist = finalStopDist * desiredR;
    let takeProfit = isBuy
      ? roundToTick(entryPrice + targetDist, cfg.tickSize)
      : roundToTick(entryPrice - targetDist, cfg.tickSize);

    // Respeita barreira relevante (resistência/suporte/VWAP Band/VAH/VAL) se estiver entre 1.2R e desiredR
    const barrierLevels = [barriers.resistance, barriers.support, barriers.vwapBand, barriers.vah, barriers.val, barriers.poc]
      .map(Number)
      .filter(v => Number.isFinite(v) && v > 0);

    for (const lvl of barrierLevels) {
      const distToLvl = isBuy ? (lvl - entryPrice) : (entryPrice - lvl);
      if (distToLvl >= finalStopDist * 1.2 && distToLvl < targetDist) {
        targetDist = distToLvl - cfg.tickSize;
        takeProfit = isBuy
          ? roundToTick(entryPrice + targetDist, cfg.tickSize)
          : roundToTick(entryPrice - targetDist, cfg.tickSize);
      }
    }

    // Valida ausência de conflito entre stop e alvo
    if ((isBuy && (rawStop >= entryPrice || takeProfit <= entryPrice)) || (!isBuy && (rawStop <= entryPrice || takeProfit >= entryPrice))) {
      return { approved: false, code: 'STOP_TARGET_CONFLICT', reason: 'Conflito geométrico entre entrada, stop e alvo.' };
    }

    return {
      approved: true,
      ativo,
      side,
      entryPrice,
      stopLoss: rawStop,
      initialStopLoss: rawStop,
      takeProfit,
      initialRiskPts: finalStopDist,
      targetR: Number((targetDist / finalStopDist).toFixed(2)),
      riskBRL: Number(maxRiskBRL.toFixed(2)),
      atr: safeAtr,
      phase: 'FASE_1_PROTECAO_INICIAL',
      hwm: entryPrice,
      lwm: entryPrice,
      partialAllowed: Boolean(cfg.allowPartialScaling && contracts >= 2)
    };
  }

  /**
   * 9.2 + 9.3 + 9.4 + 9.6 Atualização da Máquina de Estados do Trailing Stop em 3 Fases
   */
  updatePosition(position, { currentPrice, barHigh = null, barLow = null, atr = null, indicators = {}, orderflow = {}, structure = {} }) {
    const cfg = this.getAssetConfig(position.ativo);
    const isBuy = position.side === 'BUY';
    const high = barHigh != null ? Number(barHigh) : currentPrice;
    const low = barLow != null ? Number(barLow) : currentPrice;

    // 1. Verifica colisão Stop e Alvo no mesmo candle (regra conservadora: assume STOP atingido primeiro se ambos tocados!)
    const hitStop = isBuy ? (low <= position.stopLoss) : (high >= position.stopLoss);
    const hitTarget = isBuy ? (high >= position.takeProfit) : (low <= position.takeProfit);
    if (hitStop && hitTarget) {
      return {
        position,
        exitTriggered: true,
        exitPrice: position.stopLoss,
        exitReason: 'STOP_AND_TARGET_SAME_CANDLE_CONSERVATIVE_STOP',
        stopMoved: false
      };
    }
    if (hitStop) {
      return {
        position,
        exitTriggered: true,
        exitPrice: position.stopLoss,
        exitReason: position.phase === 'FASE_3_PROTECAO_LUCRO'
          ? 'TRAILING_STOP_HIT'
          : (position.phase === 'FASE_2_PROTECAO_CAPITAL' ? 'BREAKEVEN_STOP_HIT' : 'INITIAL_STOP_HIT'),
        stopMoved: false
      };
    }
    if (hitTarget) {
      return {
        position,
        exitTriggered: true,
        exitPrice: position.takeProfit,
        exitReason: 'TAKE_PROFIT_HIT',
        stopMoved: false
      };
    }

    // 2. Atualiza HWM / LWM e calcula múltiplo R
    position.hwm = Math.max(Number(position.hwm || position.entryPrice), high, currentPrice);
    position.lwm = Math.min(Number(position.lwm || position.entryPrice), low, currentPrice);
    const curAtr = Math.max(cfg.tickSize * 2, Number(atr || position.atr || (position.ativo === 'WDO' ? 4.0 : 120)));
    position.atr = curAtr;

    const rNow = position.initialRiskPts > 0
      ? (isBuy ? (currentPrice - position.entryPrice) : (position.entryPrice - currentPrice)) / position.initialRiskPts
      : 0;
    const rMax = position.initialRiskPts > 0
      ? (isBuy ? (position.hwm - position.entryPrice) : (position.entryPrice - position.lwm)) / position.initialRiskPts
      : 0;

    const ofDecision = this.ofController.evaluate({ side: position.side, orderflow, structure, cfg });
    const exitEval = this.exitAI.evaluate({ position, currentPrice, indicators, orderflow, ofDecision });

    const oldStop = position.stopLoss;
    let candidateStop = oldStop;
    let moveReason = null;

    // FASE 1 (0R .. <1R): preserva stop estrutural
    if (rMax < cfg.phase2TriggerR) {
      position.phase = 'FASE_1_PROTECAO_INICIAL';
    }
    // FASE 2 (>= 1.0R .. < 1.5R): proteção do capital (entrada + custos/slippage)
    else if (rMax < cfg.phase3TriggerR) {
      position.phase = 'FASE_2_PROTECAO_CAPITAL';
      const costInPts = (cfg.estimatedCostRoundTripBRL / cfg.pointValueBRL) + cfg.estimatedSlippagePts;
      const bePrice = isBuy
        ? roundToTick(position.entryPrice + costInPts, cfg.tickSize)
        : roundToTick(position.entryPrice - costInPts, cfg.tickSize);
      // Garante ponto tecnicamente válido (não acima do preço atual na compra / não abaixo na venda)
      const validTech = isBuy ? (bePrice < currentPrice) : (bePrice > currentPrice);
      if (validTech) {
        candidateStop = isBuy ? Math.max(oldStop, bePrice) : Math.min(oldStop, bePrice);
        if (candidateStop !== oldStop) {
          moveReason = `FASE_2_BREAKEVEN_COM_CUSTOS (R=${rMax.toFixed(2)})`;
        }
      }
    }
    // FASE 3 (>= 1.5R): trailing adaptativo HWM - k*ATR (compra) / LWM + k*ATR (venda)
    else {
      position.phase = 'FASE_3_PROTECAO_LUCRO';
      const k = ofDecision.recommendedK;
      const formulaStop = isBuy
        ? roundToTick(position.hwm - (k * curAtr), cfg.tickSize)
        : roundToTick(position.lwm + (k * curAtr), cfg.tickSize);
      // Nunca recua o stop (monotônico) e nunca ultrapassa o preço atual ou alvo
      const safeFormula = isBuy
        ? Math.min(formulaStop, roundToTick(currentPrice - cfg.tickSize, cfg.tickSize))
        : Math.max(formulaStop, roundToTick(currentPrice + cfg.tickSize, cfg.tickSize));

      candidateStop = isBuy ? Math.max(oldStop, safeFormula) : Math.min(oldStop, safeFormula);
      if (candidateStop !== oldStop) {
        moveReason = `FASE_3_TRAILING_ADAPTATIVO (k=${k}, ATR=${curAtr.toFixed(2)}, OF=${ofDecision.action})`;
      }
    }

    // Invariante inviolável: stop NUNCA pode retroceder para aumentar perda potencial
    const monotonicOk = isBuy ? (candidateStop >= oldStop) : (candidateStop <= oldStop);
    const noTargetConflict = isBuy ? (candidateStop < position.takeProfit) : (candidateStop > position.takeProfit);
    let stopMoved = false;
    let event = null;

    if (monotonicOk && noTargetConflict && candidateStop !== oldStop) {
      const evKey = `${position.id || position.ativo}_${candidateStop}`;
      if (this.lastEventKeyByPos.get(position.id || position.ativo) !== evKey) {
        position.stopLoss = candidateStop;
        stopMoved = true;
        this.lastEventKeyByPos.set(position.id || position.ativo, evKey);
        event = {
          timestamp: new Date().toISOString(),
          ativo: position.ativo,
          side: position.side,
          phase: position.phase,
          oldStop,
          newStop: candidateStop,
          currentPrice,
          rMultiple: Number(rNow.toFixed(2)),
          reason: moveReason,
          orderFlowAction: ofDecision.action
        };
      }
    }

    return {
      position,
      exitTriggered: exitEval.recommendation === 'CLOSE',
      exitPrice: exitEval.recommendation === 'CLOSE' ? currentPrice : null,
      exitReason: exitEval.recommendation === 'CLOSE' ? 'EXIT_INTELLIGENCE_STRUCTURE_BROKEN' : null,
      stopMoved,
      event,
      rMultiple: Number(rNow.toFixed(2)),
      ofDecision,
      exitIntelligence: exitEval
    };
  }
}

module.exports = {
  AdaptiveRiskExitEngine,
  OrderFlowTrailingController,
  ExitIntelligenceAI,
  loadRiskConfig
};
