/**
 * multi-agent-decision-orchestrator.js
 * Orquestrador Multiagente Institucional (TradingAgents + FinRobot + Quant Engine):
 * - MarketRegimeAI
 * - InstitutionalFlowAI (Aggression / Absorption / Liquidity)
 * - EntryTimingAI (WAIT como ação de primeira classe)
 * - ExperienceMemory (consulta histórico semelhante no trader_agent_learning.db)
 * - BullResearcher vs BearResearcher (debate estruturado)
 * - AdaptiveRiskExitEngine (Stop estrutural 0.15 ATR + Alvo 2R + Veto absoluto de Risco)
 *
 * REGRA INVIOLÁVEL:
 * - O Risk Manager tem autoridade final de veto.
 * - Registra TODA oportunidade (inclusive WAIT) no banco imutável trader_agent_learning.db.
 */

const { MarketRegimeAI } = require('./market-regime-ai');
const { InstitutionalFlowAI, EntryTimingAI } = require('./order-flow-ai');
const { AdaptiveRiskExitEngine } = require('./adaptive-risk-exit-engine');
const { ExperienceDatabase } = require('./experience-database');
const { PatternLearningAI } = require('./pattern-learning-ai');
const { PriceZonePatternEngine } = require('./price-zone-pattern-engine');
const { MacroIntelligenceEngine } = require('./macro-intelligence-engine');
const { MarketLocationIntelligence } = require('./market-location-intelligence');

class MultiAgentDecisionOrchestrator {
  constructor(experienceDb = null) {
    this.macroAI = new MacroIntelligenceEngine();
    this.regimeAI = new MarketRegimeAI();
    this.flowAI = new InstitutionalFlowAI();
    this.timingAI = new EntryTimingAI();
    this.riskExit = new AdaptiveRiskExitEngine();
    this.db = experienceDb || new ExperienceDatabase();
    this.patternAI = new PatternLearningAI();
    this.zoneEngine = new PriceZonePatternEngine();
    this.locationAI = new MarketLocationIntelligence();
  }

  _runBullBearDebate({ macroDiag = null, regimeRes, flowRes, indicators, memoryRes, candleColor = 'NEUTRAL', macroBias = 0, bookMapFlow = null, patternRes = null, patternEdge = null, zoneReport = null, mlPrediction = null, peerPowerMeter = null, multitimeframe = null, ativo = 'WDO' }) {
    const bullArgs = [];
    const bearArgs = [];
    let bullScore = 0;
    let bearScore = 0;
    let bullTrendPts = 0;
    let bearTrendPts = 0;

    // PILAR 1 (MÉTODO MACRO — Diagnóstico de Direção Global): DXY + S&P/Nasdaq + Brent + US10Y + USD/BRL + IBOV
    if (macroDiag && macroDiag.available && macroDiag.preferredSide !== 'NEUTRAL') {
      const mPts = macroDiag.confidence >= 70 ? 24 : (macroDiag.confidence >= 55 ? 16 : 10);
      if (macroDiag.preferredSide === 'BUY') {
        bullScore += mPts;
        bullArgs.push(`Macro ${macroDiag.macroRegime} favorável a BUY (${macroDiag.confidence}%, Driver: ${macroDiag.dominantDriverLabel}).`);
      } else if (macroDiag.preferredSide === 'SELL') {
        bearScore += mPts;
        bearArgs.push(`Macro ${macroDiag.macroRegime} favorável a SELL (${macroDiag.confidence}%, Driver: ${macroDiag.dominantDriverLabel}).`);
      }
    }

    // Correlação Inversa Institucional B3 (WIN x WDO): quando WIN tem Agressor vendedor (<= 45%), reforça COMPRA no WDO (e vice-versa!)
    if (peerPowerMeter && peerPowerMeter.available && Number(peerPowerMeter.aggrBuyPct) > 0) {
      const peerAggr = Number(peerPowerMeter.aggrBuyPct);
      const peerOffers = Number(peerPowerMeter.offersBuyPct || 50);
      if (peerAggr <= 45) {
        const pts = (peerAggr <= 42 || peerOffers <= 45) ? 20 : 14;
        bullScore += pts;
        bullArgs.push(`Correlação inversa (${ativo === 'WDO' ? 'WIN' : 'WDO'} Agressor=${peerAggr}% Compra / ${100 - peerAggr}% Venda) confirma ALTA.`);
      } else if (peerAggr >= 55) {
        const pts = (peerAggr >= 58 || peerOffers >= 55) ? 20 : 14;
        bearScore += pts;
        bearArgs.push(`Correlação inversa (${ativo === 'WDO' ? 'WIN' : 'WDO'} Agressor=${peerAggr}% Compra) confirma QUEDA.`);
      }
    }

    if (mlPrediction && mlPrediction.available) {
      if (mlPrediction.recommendedSide === 'BUY') {
        bullScore += 28;
        bullArgs.push(`ML Ensemble (LGB+XGB+CAT) aprovou BUY (${mlPrediction.buyProb}% vs ${mlPrediction.sellProb}%).`);
      } else if (mlPrediction.recommendedSide === 'SELL') {
        bearScore += 28;
        bearArgs.push(`ML Ensemble (LGB+XGB+CAT) aprovou SELL (${mlPrediction.sellProb}% vs ${mlPrediction.buyProb}%).`);
      } else if (mlPrediction.edge >= 8) {
        bullScore += 12;
        bullArgs.push(`ML Ensemble viés BUY (edge +${mlPrediction.edge}%).`);
      } else if (mlPrediction.edge <= -8) {
        bearScore += 12;
        bearArgs.push(`ML Ensemble viés SELL (edge ${mlPrediction.edge}%).`);
      }
    }
    if (zoneReport && zoneReport.available) {
      if (zoneReport.zoneScoreBull > 0) {
        bullScore += zoneReport.zoneScoreBull;
        bullArgs.push(`Região Crítica (+${zoneReport.zoneScoreBull}): ${zoneReport.reason}`);
      }
      if (zoneReport.zoneScoreBear > 0) {
        bearScore += zoneReport.zoneScoreBear;
        bearArgs.push(`Região Crítica (+${zoneReport.zoneScoreBear}): ${zoneReport.reason}`);
      }
    }

    if (patternRes && patternRes.pattern !== 'NONE') {
      const adjStrength = Math.max(0, Number(patternRes.strength || 0) + Number((patternEdge && patternEdge.weightDelta) || 0));
      if (patternRes.side === 'BUY' && adjStrength > 0) {
        bullScore += adjStrength;
        bullArgs.push(`Padrão ${patternRes.pattern} (+${adjStrength}): ${patternRes.reason}`);
      } else if (patternRes.side === 'SELL' && adjStrength > 0) {
        bearScore += adjStrength;
        bearArgs.push(`Padrão ${patternRes.pattern} (+${adjStrength}): ${patternRes.reason}`);
      }
    }

    if (candleColor === 'GREEN') { bullScore += 25; bullArgs.push('Sinal de candle VERDE (gatilho comprador).'); }
    if (candleColor === 'RED') { bearScore += 25; bearArgs.push('Sinal de candle VERMELHO (gatilho vendedor).'); }
    if (bookMapFlow && bookMapFlow.available) {
      if (bookMapFlow.direction === 'BULLISH') {
        const pts = Math.abs(bookMapFlow.directionalScore || 0) >= 22 ? 30 : 22;
        bullScore += pts;
        bullArgs.push(`Mapa de Fluxo BULLISH (score=${bookMapFlow.directionalScore}, Bolas=${bookMapFlow.bubbleBuyPct}%, Ofertas=${bookMapFlow.liquidityImbalancePct}%).`);
      } else if (bookMapFlow.direction === 'BEARISH') {
        const pts = Math.abs(bookMapFlow.directionalScore || 0) >= 22 ? 30 : 22;
        bearScore += pts;
        bearArgs.push(`Mapa de Fluxo BEARISH (score=${bookMapFlow.directionalScore}, Bolas=${bookMapFlow.bubbleBuyPct}%, Ofertas=${bookMapFlow.liquidityImbalancePct}%).`);
      }
    }
    if (indicators.diPlus > 0 && indicators.diMinus > 0) {
      if (indicators.diPlus > indicators.diMinus + 2) { bullTrendPts += 12; bullArgs.push(`DI+ (${indicators.diPlus}) > DI- (${indicators.diMinus}).`); }
      else if (indicators.diMinus > indicators.diPlus + 2) { bearTrendPts += 12; bearArgs.push(`DI- (${indicators.diMinus}) > DI+ (${indicators.diPlus}).`); }
    }
    if (regimeRes.regime === 'TENDENCIA_ALTA') { bullTrendPts += 20; bullArgs.push('Regime em TENDENCIA_ALTA confirmada.'); }
    if (regimeRes.regime === 'TENDENCIA_BAIXA') { bearTrendPts += 20; bearArgs.push('Regime em TENDENCIA_BAIXA confirmada.'); }
    if (indicators.price > indicators.vwap && indicators.ema9 >= indicators.ema21) { bullTrendPts += 16; bullArgs.push('Preço acima da VWAP com EMA9 >= EMA21.'); }
    else if (indicators.ema9 > 0 && indicators.ema21 > 0 && indicators.ema9 > indicators.ema21 && indicators.price >= indicators.ema9) { bullTrendPts += 12; bullArgs.push('EMA9 > EMA21 com preço acima da EMA9.'); }
    if (indicators.price < indicators.vwap && indicators.ema9 <= indicators.ema21) { bearTrendPts += 16; bearArgs.push('Preço abaixo da VWAP com EMA9 <= EMA21.'); }
    else if (indicators.ema9 > 0 && indicators.ema21 > 0 && indicators.ema9 < indicators.ema21 && indicators.price <= indicators.ema9) { bearTrendPts += 12; bearArgs.push('EMA9 < EMA21 com preço abaixo da EMA9.'); }

    // Contexto Multitemporal 15M e 60M (alinhamento estrutural sem dupla contagem excessiva)
    if (multitimeframe) {
      const m15 = multitimeframe.m15;
      const h60 = multitimeframe.h60;
      if (m15 && m15.available) {
        if (m15.trend === 'ALTA') { bullTrendPts += 10; bullArgs.push('Contexto 15M em ALTA.'); }
        else if (m15.trend === 'BAIXA') { bearTrendPts += 10; bearArgs.push('Contexto 15M em BAIXA.'); }
      }
      if (h60 && h60.available) {
        if (h60.trend === 'ALTA') { bullTrendPts += 10; bullArgs.push('Contexto estrutural 60M em ALTA.'); }
        else if (h60.trend === 'BAIXA') { bearTrendPts += 10; bearArgs.push('Contexto estrutural 60M em BAIXA.'); }
      }
    }
    // Teto anti-dupla-contagem de tendência/médias/DI/MTF: máximo +38 pts por lado
    bullScore += Math.min(38, bullTrendPts);
    bearScore += Math.min(38, bearTrendPts);

    // Retorno à VWAP (Mean Reversion) quando rompe claramente ambas as médias
    if (indicators.vwap > 0 && indicators.ema9 > 0 && indicators.ema21 > 0) {
      if (indicators.price < indicators.ema9 && indicators.price < indicators.ema21 && (indicators.price - indicators.vwap) >= 3) {
        bearScore += 14; bearArgs.push('Perda de EMA9/EMA21 com espaço de retorno até a VWAP.');
      }
      if (indicators.price > indicators.ema9 && indicators.price > indicators.ema21 && (indicators.vwap - indicators.price) >= 3) {
        bullScore += 14; bullArgs.push('Retomada de EMA9/EMA21 com espaço de retorno até a VWAP.');
      }
    }
    if (flowRes.flowVerdict === 'BULLISH_INSTITUTIONAL') { bullScore += 25; bullArgs.push('Fluxo institucional comprador alinhado.'); }
    if (flowRes.flowVerdict === 'BEARISH_INSTITUTIONAL') { bearScore += 25; bearArgs.push('Fluxo institucional vendedor alinhado.'); }
    if (macroBias >= 10) { bullScore += 8; bullArgs.push(`Viés macro favorável (+${macroBias}).`); }
    if (macroBias <= -10) { bearScore += 8; bearArgs.push(`Viés macro vendedor (${macroBias}).`); }
    if (flowRes.liquidity.nearAskWall) { bearScore += 12; bearArgs.push('Muralha vendedora próxima no SuperDOM contesta compra.'); }
    if (flowRes.liquidity.nearBidWall) { bullScore += 12; bullArgs.push('Muralha compradora próxima no SuperDOM contesta venda.'); }
    if (memoryRes && memoryRes.sampleSize >= 5) {
      if (memoryRes.historicalWinRatePct >= 55) { bullScore += 10; bullArgs.push(`Memória histórica favorável (${memoryRes.historicalWinRatePct}% WR).`); }
      else if (memoryRes.historicalWinRatePct < 40) { bearScore += 10; bearArgs.push(`Memória histórica desfavorável (${memoryRes.historicalWinRatePct}% WR).`); }
    }

    const diff = bullScore - bearScore;
    const candidateSide = diff >= 20 ? 'BUY' : (diff <= -20 ? 'SELL' : 'WAIT');
    const dominance = Math.abs(diff);

    // Confiança calibrada ortogonal (nunca 92% por dupla contagem!):
    // Combina: 35% dominância direcional (cap 80 pts) + 25% força de tendência/regime + 25% confirmação de fluxo + 15% padrão/ML
    const dirNorm = Math.min(1, dominance / 80);
    const trendNorm = (regimeRes.regime === 'TENDENCIA_ALTA' || regimeRes.regime === 'TENDENCIA_BAIXA') ? 0.85
      : (regimeRes.regime === 'EXPANSAO' || regimeRes.regime === 'REVERSAO' ? 0.60 : 0.25);
    const flowNorm = ((candidateSide === 'BUY' && flowRes.flowVerdict === 'BULLISH_INSTITUTIONAL') || (candidateSide === 'SELL' && flowRes.flowVerdict === 'BEARISH_INSTITUTIONAL'))
      ? 0.90
      : (flowRes.flowVerdict === 'NEUTRAL' ? 0.45 : 0.15);
    const patNorm = (patternRes && patternRes.pattern !== 'NONE' && patternRes.side === candidateSide) ? 0.80 : 0.40;
    const rawCalibrated = 42 + (dirNorm * 20) + (trendNorm * 12) + (flowNorm * 12) + (patNorm * 6);
    const probabilityPct = Math.min(88, Math.max(40, Math.round(rawCalibrated)));

    return {
      bullScore,
      bearScore,
      bullArgs,
      bearArgs,
      candidateSide,
      probabilityPct,
      confidenceComponents: {
        directionalScore: diff,
        trendStrength: Math.round(trendNorm * 100),
        flowConfirmation: Math.round(flowNorm * 100),
        patternConfirmation: Math.round(patNorm * 100),
        calibratedConfidencePct: probabilityPct
      }
    };
  }

  evaluate({
    ativo = 'WDO',
    contract = null,
    price = 0,
    indicators = {},
    orderflow = {},
    book = null,
    domStructure = null,
    stopAtrLevel = 0,
    structuralLow = null,
    structuralHigh = null,
    barriers = {},
    hourBrt = 10,
    candleColor = 'NEUTRAL',
    macroBias = 0,
    bookMapFlow = null,
    candles = [],
    mlPrediction = null,
    peerPowerMeter = null,
    decisionPoints = null,
    multitimeframe = null,
    macroReport = null,
    isReplay = false,
    persist = true
  }) {
    const oppId = `opp-${ativo}-${Date.now()}-${Math.floor(Math.random() * 10000)}`;

    // 0. Macro Intelligence Engine (Pilar 1: Diagnóstico de Direção Global — antes da decisão direcional)
    const macroDiag = this.macroAI.analyze({ ativo, macroReport, isReplay });

    // 1. Market Regime AI
    const regimeRes = this.regimeAI.classify({
      ativo,
      price,
      vwap: indicators.vwap || 0,
      ema9: indicators.ema9 || 0,
      ema21: indicators.ema21 || 0,
      ema200: indicators.ema200 || 0,
      atr: indicators.atr || 0,
      avgAtr: indicators.avgAtr || indicators.atr || 0,
      adx: indicators.adx ?? 20,
      diPlus: indicators.diPlus ?? null,
      diMinus: indicators.diMinus ?? null,
      rsi: indicators.rsi ?? 50,
      cumDeltaSlope: orderflow.recentDeltaChange ?? 0,
      volume: indicators.volume ?? 0
    });

    // 2. Order Flow AI
    const flowRes = this.flowAI.analyze({
      candleDelta: orderflow.candleDelta ?? 0,
      recentDeltaChange: orderflow.recentDeltaChange ?? 0,
      aggressionBuyPct: orderflow.aggressionBuyPct ?? 50,
      priceChangePts: orderflow.priceChangePts ?? 0,
      upperWickPts: orderflow.upperWickPts ?? 0,
      lowerWickPts: orderflow.lowerWickPts ?? 0,
      book
    });

    // 3. Experience Memory
    const memoryRes = this.db.querySimilarExperiences({
      ativo,
      regime: regimeRes.regime,
      hourBrt,
      vwapDistPts: indicators.vwap ? (price - indicators.vwap) : 0,
      rsi: indicators.rsi ?? 50,
      adx: indicators.adx ?? 20,
      aggressionBuyPct: orderflow.aggressionBuyPct ?? 50,
      bookImbalancePct: flowRes.liquidity.imbalancePct
    }, 8);

    // 3.5 Reconhecimento de Padrões Price Action + Regiões Críticas Históricas + Aprendizado por Padrão/Regime
    const patternRes = this.patternAI.detect({
      ativo,
      candles,
      currentPrice: price,
      vwap: indicators.vwap || 0,
      ema9: indicators.ema9 || 0,
      ema21: indicators.ema21 || 0,
      atr: indicators.atr || (ativo === 'WDO' ? 4 : 120)
    });
    const patternEdge = this.patternAI.getLearnedEdge(ativo, patternRes.pattern, regimeRes.regime);
    const zoneReport = this.zoneEngine.analyzeZones({
      ativo,
      candles,
      currentPrice: price,
      atr: indicators.atr || (ativo === 'WDO' ? 4 : 120)
    });

    // Combina barreiras de ATR com regiões críticas históricas de alta rejeição
    const mergedBarriers = { ...(barriers || {}) };
    if (zoneReport.nearestResistance && zoneReport.nearestResistance.rejectionRatePct >= 55) {
      if (!mergedBarriers.nearestResistance || zoneReport.nearestResistance.level < mergedBarriers.nearestResistance) {
        mergedBarriers.nearestResistance = zoneReport.nearestResistance.level;
      }
    }
    if (zoneReport.nearestSupport && zoneReport.nearestSupport.rejectionRatePct >= 55) {
      if (!mergedBarriers.nearestSupport || zoneReport.nearestSupport.level > mergedBarriers.nearestSupport) {
        mergedBarriers.nearestSupport = zoneReport.nearestSupport.level;
      }
    }

    // 3.6 TR - Pontos de Decisão (Máxima/Mínima/Abertura/Fechamento/Ajuste do dia anterior)
    const dpEval = this._analyzeDecisionPoints({ ativo, price, candles, decisionPoints, flowRes });

    // 4. Debate Bull vs Bear (Macro + Regime + Fluxo + Mapa de Fluxo + Padrões + Regiões Críticas + Pontos de Decisão + ML Ensemble + Correlação Inversa WIN/WDO)
    const debate = this._runBullBearDebate({ macroDiag, regimeRes, flowRes, indicators, memoryRes, candleColor, macroBias, bookMapFlow, patternRes, patternEdge, zoneReport, mlPrediction, peerPowerMeter, multitimeframe, ativo });
    if (dpEval.available) {
      if (dpEval.bullBonus > 0) {
        debate.bullScore += dpEval.bullBonus;
        debate.bullArgs.push(dpEval.summary);
      }
      if (dpEval.bearBonus > 0) {
        debate.bearScore += dpEval.bearBonus;
        debate.bearArgs.push(dpEval.summary);
      }
      const totalDp = Math.max(1, debate.bullScore + debate.bearScore);
      debate.probabilityPct = Math.min(92, Math.max(50, Math.round((Math.max(debate.bullScore, debate.bearScore) / totalDp) * 100)));
      if (debate.bullScore >= debate.bearScore + 15) debate.candidateSide = 'BUY';
      else if (debate.bearScore >= debate.bullScore + 15) debate.candidateSide = 'SELL';
    }

    // 4.1 SuperDOM L1-L10 (Desequilíbrio de book + paredes de liquidez) + Stop ATR A
    if (domStructure && Number(domStructure.weightedImbalancePct) > 0) {
      const imb = Number(domStructure.weightedImbalancePct);
      if (imb >= 58) {
        debate.bullScore += 14;
        debate.bullArgs.push(`SuperDOM L1-L10 comprador (${imb}% | Bid L1-L3=${domStructure.bidL1L3Total} vs Ask=${domStructure.askL1L3Total})`);
      } else if (imb <= 42) {
        debate.bearScore += 14;
        debate.bearArgs.push(`SuperDOM L1-L10 vendedor (${imb}% | Ask L1-L3=${domStructure.askL1L3Total} vs Bid=${domStructure.bidL1L3Total})`);
      }
    }
    if (Number(stopAtrLevel) > 0 && price > 0) {
      if (price > Number(stopAtrLevel)) {
        debate.bullScore += 10;
        debate.bullArgs.push(`Preço acima do Stop ATR (${stopAtrLevel}) — estrutura compradora ativa`);
      } else if (price < Number(stopAtrLevel)) {
        debate.bearScore += 10;
        debate.bearArgs.push(`Preço abaixo do Stop ATR (${stopAtrLevel}) — estrutura vendedora ativa`);
      }
    }
    if ((domStructure && Number(domStructure.weightedImbalancePct) > 0) || Number(stopAtrLevel) > 0) {
      const totalDom = Math.max(1, debate.bullScore + debate.bearScore);
      debate.probabilityPct = Math.min(92, Math.max(50, Math.round((Math.max(debate.bullScore, debate.bearScore) / totalDom) * 100)));
      if (debate.bullScore >= debate.bearScore + 15) debate.candidateSide = 'BUY';
      else if (debate.bearScore >= debate.bullScore + 15) debate.candidateSide = 'SELL';
    }

    // 5. Entry Timing AI (WAIT como ação de primeira classe)
    let timingRes = this.timingAI.evaluate({
      ativo,
      candidateSide: debate.candidateSide,
      price,
      ema9: indicators.ema9 || 0,
      ema21: indicators.ema21 || 0,
      vwap: indicators.vwap || 0,
      atr: indicators.atr || (ativo === 'WDO' ? 4 : 120),
      regime: regimeRes.regime,
      flowReport: flowRes,
      volume: indicators.volume || 0,
      candleColor,
      bookMapFlow,
      debate,
      barriers: mergedBarriers,
      zoneReport,
      mlPrediction,
      patternRes
    });

    if (macroDiag && macroDiag.available && (timingRes.action === 'BUY' || timingRes.action === 'SELL')) {
      const bmScoreNow = Number((bookMapFlow && bookMapFlow.available && bookMapFlow.directionalScore) || 0);
      const strongReversalOverride = Boolean(
        mlPrediction && mlPrediction.available && (
          (timingRes.action === 'SELL' && Number(mlPrediction.sellProb || 0) >= 68 && bmScoreNow <= -20) ||
          (timingRes.action === 'BUY' && Number(mlPrediction.buyProb || 0) >= 68 && bmScoreNow >= 20)
        )
      );
      if (macroDiag.macroRegime === 'EVENTO_RISCO') {
        timingRes = {
          action: 'WAIT',
          timingClass: 'EVENTO_MACRO_LOCKOUT',
          setupType: timingRes.setupType || 'NONE',
          reason: `Evento macroeconômico de alto impacto ativo — entrada bloqueada.`
        };
      } else if (!strongReversalOverride && macroDiag.preferredSide !== 'NEUTRAL' && macroDiag.preferredSide !== timingRes.action && macroDiag.confidence >= 72) {
        timingRes = {
          action: 'WAIT',
          timingClass: 'MACRO_DIRECIONAL_CONTRARIO',
          setupType: timingRes.setupType || 'NONE',
          reason: `Cenário Macro (${macroDiag.macroRegime}, ${macroDiag.confidence}%, Driver: ${macroDiag.dominantDriverLabel}) favorece ${macroDiag.preferredSide} — bloqueada entrada contrária ${timingRes.action}.`
        };
      }
    }

    if (patternEdge && patternEdge.paused && patternRes.side === timingRes.action) {
      timingRes = {
        action: 'WAIT',
        timingClass: 'PADRAO_PAUSADO_POR_APRENDIZADO',
        setupType: patternRes.pattern,
        reason: `Padrão ${patternRes.pattern} pausado automaticamente após aprendizado (WR=${patternEdge.winRatePct}% em N=${patternEdge.sampleSize} trades).`
      };
    }

    // VETO DE ESPAÇO LIVRE (ROOM TO RUN) E POWERMETER CONTRA:
    // Impede entradas coladas a < 2.5 pts (WDO) / < 100 pts (WIN) de uma resistência/suporte contrária
    // (causa direta dos 3 losses de 29/12) e bloqueia entrada contra o PowerMeter Agressor ao vivo.
    if (timingRes.action === 'BUY' || timingRes.action === 'SELL') {
      if (timingRes.action === 'BUY' && dpEval.available && dpEval.blockBuyReason) {
        timingRes = {
          action: 'WAIT',
          timingClass: 'TR_PONTOS_DECISAO_BLOQUEIO_BUY',
          setupType: timingRes.setupType || 'NONE',
          reason: dpEval.blockBuyReason
        };
      } else if (timingRes.action === 'SELL' && dpEval.available && dpEval.blockSellReason) {
        timingRes = {
          action: 'WAIT',
          timingClass: 'TR_PONTOS_DECISAO_BLOQUEIO_SELL',
          setupType: timingRes.setupType || 'NONE',
          reason: dpEval.blockSellReason
        };
      }

      const wallMinQty = ativo === 'WDO' ? 1200 : 3000;
      if (timingRes.action === 'BUY' && domStructure && domStructure.strongestAskLevel && Number(domStructure.strongestAskLevel.qty) >= wallMinQty && Number(domStructure.strongestAskLevel.distPts) > 0 && Number(domStructure.strongestAskLevel.distPts) < (ativo === 'WDO' ? 1.5 : 60)) {
        timingRes = {
          action: 'WAIT',
          timingClass: 'SUPERDOM_PAREDE_VENDA_PROXIMA',
          setupType: timingRes.setupType || 'NONE',
          reason: `SuperDOM L1-L10: compra bloqueada diante de parede vendedora (${domStructure.strongestAskLevel.qty} lotes em ${domStructure.strongestAskLevel.price}, a ${domStructure.strongestAskLevel.distPts} pts).`
        };
      } else if (timingRes.action === 'SELL' && domStructure && domStructure.strongestBidLevel && Number(domStructure.strongestBidLevel.qty) >= wallMinQty && Number(domStructure.strongestBidLevel.distPts) > 0 && Number(domStructure.strongestBidLevel.distPts) < (ativo === 'WDO' ? 1.5 : 60)) {
        timingRes = {
          action: 'WAIT',
          timingClass: 'SUPERDOM_PAREDE_COMPRA_PROXIMA',
          setupType: timingRes.setupType || 'NONE',
          reason: `SuperDOM L1-L10: venda bloqueada diante de parede compradora (${domStructure.strongestBidLevel.qty} lotes em ${domStructure.strongestBidLevel.price}, a ${domStructure.strongestBidLevel.distPts} pts).`
        };
      }

      // Espaço livre até barreiras (S/R, TR-PD, VAH/VAL, SuperDOM) é arbitrado de forma unificada
      // pelo MarketLocationIntelligence logo abaixo (mínimo 2.0 pts WDO / 80 pts WIN, sem duplicação).
    }

    // VETO MULTITEMPORAL (15M + 60M) & CALIBRAÇÃO INDEPENDENTE DE BUY (anti-faca caindo):
    if ((timingRes.action === 'BUY' || timingRes.action === 'SELL') && multitimeframe) {
      const m15 = multitimeframe.m15;
      const h60 = multitimeframe.h60;
      const bothBearish = m15 && m15.available && h60 && h60.available && m15.trend === 'BAIXA' && h60.trend === 'BAIXA';
      const bothBullish = m15 && m15.available && h60 && h60.available && m15.trend === 'ALTA' && h60.trend === 'ALTA';
      const bmDirNow = Number((bookMapFlow && bookMapFlow.available && bookMapFlow.directionalScore) || 0);
      if (timingRes.action === 'BUY' && bothBearish && !(flowRes.flowVerdict === 'BULLISH_INSTITUTIONAL' && bmDirNow >= 15)) {
        timingRes = {
          action: 'WAIT',
          timingClass: 'MTF_CONTRA_BUY',
          setupType: timingRes.setupType || 'NONE',
          reason: `Compra bloqueada: 15M e 60M estão ambos em BAIXA sem reversão institucional forte.`
        };
      } else if (timingRes.action === 'SELL' && bothBullish && !(flowRes.flowVerdict === 'BEARISH_INSTITUTIONAL' && bmDirNow <= -15)) {
        timingRes = {
          action: 'WAIT',
          timingClass: 'MTF_CONTRA_SELL',
          setupType: timingRes.setupType || 'NONE',
          reason: `Venda bloqueada: 15M e 60M estão ambos em ALTA sem reversão institucional forte.`
        };
      }
    }
    if (timingRes.action === 'BUY' && indicators.ema9 > 0 && indicators.ema21 > 0 && indicators.vwap > 0) {
      const belowAllMAs = price < indicators.vwap && indicators.ema9 < indicators.ema21;
      const bmDirNow = Number((bookMapFlow && bookMapFlow.available && bookMapFlow.directionalScore) || 0);
      if (belowAllMAs && !(flowRes.flowVerdict === 'BULLISH_INSTITUTIONAL' && bmDirNow >= 10)) {
        timingRes = {
          action: 'WAIT',
          timingClass: 'BUY_ABAIXO_MEDIAS_VWAP',
          setupType: timingRes.setupType || 'NONE',
          reason: `Compra bloqueada (calibração BUY): preço abaixo da VWAP (${indicators.vwap}) com EMA9 (${indicators.ema9}) < EMA21 (${indicators.ema21}) sem fluxo comprador forte.`
        };
      }
    }

    // VETO DE SUPERDOM L1-L10 CONTRA E MAPA DE FLUXO NEGATIVO (causa direta dos 3 losses no topo duplo 5767/5772/5773):
    // Exige profundidade mínima no L1-L10 (200 lotes WDO / 120 lotes WIN) para evitar ruído de book fino (ex: Bid 9 vs Ask 8).
    const domBidL10 = domStructure ? Number(domStructure.bidL1L10Total || 0) : 0;
    const domAskL10 = domStructure ? Number(domStructure.askL1L10Total || 0) : 0;
    const domTotalL10 = domBidL10 + domAskL10;
    const domTotalL1L3 = domStructure ? (Number(domStructure.bidL1L3Total || 0) + Number(domStructure.askL1L3Total || 0)) : 0;
    const domBothSidesRead = domBidL10 > 0 && domAskL10 > 0;
    const minDomDepthForVeto = ativo === 'WDO' ? 200 : 120;
    const minDomL1L3ForVeto = ativo === 'WDO' ? 30 : 25;
    if ((timingRes.action === 'BUY' || timingRes.action === 'SELL') && domStructure && domBothSidesRead && Number(domStructure.weightedImbalancePct) > 0 && domTotalL10 >= minDomDepthForVeto && domTotalL1L3 >= minDomL1L3ForVeto) {
      const domImbNow = Number(domStructure.weightedImbalancePct);
      const flowAlignedBuy = flowReport && flowReport.flowVerdict === 'BULLISH_INSTITUTIONAL';
      const flowAlignedSell = flowReport && flowReport.flowVerdict === 'BEARISH_INSTITUTIONAL';
      const buyVetoFloor = flowAlignedBuy ? 30 : 45;
      const sellVetoCeil = flowAlignedSell ? 70 : 55;
      if (timingRes.action === 'BUY' && domImbNow <= buyVetoFloor) {
        timingRes = {
          action: 'WAIT',
          timingClass: 'SUPERDOM_CONTRA_BUY',
          setupType: timingRes.setupType || 'NONE',
          reason: `Compra bloqueada: SuperDOM L1-L10 está vendedor (${domImbNow}% <= ${buyVetoFloor}% | Ask ${domStructure.askL1L3Total} > Bid ${domStructure.bidL1L3Total}).`
        };
      } else if (timingRes.action === 'SELL' && domImbNow >= sellVetoCeil) {
        timingRes = {
          action: 'WAIT',
          timingClass: 'SUPERDOM_CONTRA_SELL',
          setupType: timingRes.setupType || 'NONE',
          reason: `Venda bloqueada: SuperDOM L1-L10 está comprador (${domImbNow}% >= ${sellVetoCeil}% | Bid ${domStructure.bidL1L3Total} > Ask ${domStructure.askL1L3Total}).`
        };
      }
    }
    if ((timingRes.action === 'BUY' || timingRes.action === 'SELL') && bookMapFlow && bookMapFlow.available) {
      const bmDirScore = Number(bookMapFlow.directionalScore || 0);
      if (timingRes.action === 'BUY' && bmDirScore <= -10) {
        timingRes = {
          action: 'WAIT',
          timingClass: 'BOOKMAP_NEGATIVO_BUY',
          setupType: timingRes.setupType || 'NONE',
          reason: `Compra bloqueada: Mapa de Fluxo negativo (${bmDirScore}) — exige fluxo neutro/positivo para comprar.`
        };
      } else if (timingRes.action === 'SELL' && bmDirScore >= 10) {
        timingRes = {
          action: 'WAIT',
          timingClass: 'BOOKMAP_POSITIVO_SELL',
          setupType: timingRes.setupType || 'NONE',
          reason: `Venda bloqueada: Mapa de Fluxo positivo (+${bmDirScore}) — exige fluxo neutro/negativo para vender.`
        };
      }
    }

    if ((timingRes.action === 'BUY' || timingRes.action === 'SELL') && orderflow && Number.isFinite(Number(orderflow.aggressionBuyPct)) && Number(orderflow.aggressionBuyPct) !== 50) {
      const aggrNow = Number(orderflow.aggressionBuyPct);
      // Só veta PowerMeter se estiver FORTEMENTE contrário (< 42% na compra / > 58% na venda) e sem MapaFluxo confirmando
      const bmScorePm = Number((bookMapFlow && bookMapFlow.available && bookMapFlow.directionalScore) || 0);
      if (timingRes.action === 'BUY' && aggrNow < 42 && bmScorePm < 20) {
        timingRes = {
          action: 'WAIT',
          timingClass: 'POWERMETER_CONTRA_BUY',
          setupType: timingRes.setupType || 'NONE',
          reason: `Compra bloqueada: PowerMeter Agressor WDO fortemente vendedor (${aggrNow}% < 42%).`
        };
      } else if (timingRes.action === 'SELL' && aggrNow > 58 && bmScorePm > -20) {
        timingRes = {
          action: 'WAIT',
          timingClass: 'POWERMETER_CONTRA_SELL',
          setupType: timingRes.setupType || 'NONE',
          reason: `Venda bloqueada: PowerMeter Agressor WDO fortemente comprador (${aggrNow}% > 58%).`
        };
      }
    }

    // 5.5 MarketLocationIntelligence (Classificação: EXCELENTE / FAVORAVEL / NEUTRA / DESFAVORAVEL / BLOQUEADA)
    const locationEval = this.locationAI.evaluate({
      ativo,
      side: (timingRes.action === 'BUY' || timingRes.action === 'SELL') ? timingRes.action : debate.candidateSide,
      price,
      atr: indicators.atr || (ativo === 'WDO' ? 4 : 120),
      vwap: indicators.vwap || 0,
      poc: indicators.poc || 0,
      vah: indicators.vah || 0,
      val: indicators.val || 0,
      decisionPoints: dpEval,
      zoneReport,
      domStructure,
      flowRes,
      candles
    });
    if (locationEval.available && (timingRes.action === 'BUY' || timingRes.action === 'SELL')) {
      if (locationEval.classification === 'BLOQUEADA') {
        timingRes = {
          action: 'WAIT',
          timingClass: 'MARKET_LOCATION_BLOQUEADA',
          setupType: timingRes.setupType || 'NONE',
          reason: locationEval.blockReason || 'MarketLocationIntelligence classificou localização como BLOQUEADA.'
        };
      } else if (locationEval.classification === 'DESFAVORAVEL') {
        if (timingRes.action === 'BUY') debate.bullScore = Math.max(0, debate.bullScore - 18);
        else debate.bearScore = Math.max(0, debate.bearScore - 18);
        if (debate.probabilityPct < 80) {
          timingRes = {
            action: 'WAIT',
            timingClass: 'MARKET_LOCATION_DESFAVORAVEL',
            setupType: timingRes.setupType || 'NONE',
            reason: `MarketLocationIntelligence: localização DESFAVORAVEL (score=${locationEval.score}, ${locationEval.reasons.slice(0, 2).join(' | ')}).`
          };
        }
      } else if (locationEval.classification === 'EXCELENTE') {
        if (timingRes.action === 'BUY') debate.bullScore += 16;
        else debate.bearScore += 16;
      } else if (locationEval.classification === 'FAVORAVEL') {
        if (timingRes.action === 'BUY') debate.bullScore += 8;
        else debate.bearScore += 8;
      }
    }

    // VETO DE AUTORIDADE DO MACHINE LEARNING (LightGBM + XGBoost + CatBoost):
    // Em tendências limpas com fluxo institucional alinhado e sem oposição do Mapa de Fluxo, o ML não veta continuação de tendência por mean-reversion;
    // em todos os demais casos (lateralidade, reversão, contra-tendência), o veto do ML continua absoluto!
    const strongTrendAligned = (
      (timingRes.action === 'BUY' && regimeRes.regime === 'TENDENCIA_ALTA' && (
        (flowRes.flowVerdict === 'BULLISH_INSTITUTIONAL' && (debate.bullScore - debate.bearScore) >= 40) ||
        (flowRes.flowVerdict !== 'BEARISH_INSTITUTIONAL' && (debate.bullScore - debate.bearScore) >= 60)
      )) ||
      (timingRes.action === 'SELL' && regimeRes.regime === 'TENDENCIA_BAIXA' && (
        (flowRes.flowVerdict === 'BEARISH_INSTITUTIONAL' && (debate.bearScore - debate.bullScore) >= 40) ||
        (flowRes.flowVerdict !== 'BULLISH_INSTITUTIONAL' && (debate.bearScore - debate.bullScore) >= 60)
      ))
    );
    if (mlPrediction && mlPrediction.available && (timingRes.action === 'BUY' || timingRes.action === 'SELL')) {
      const bP = Number(mlPrediction.buyProb || 50);
      const sP = Number(mlPrediction.sellProb || 50);
      const isWinSellLowAuc = ativo === 'WIN' && timingRes.action === 'SELL';
      const mlStronglyOpposes = (timingRes.action === 'BUY' && (sP - bP) >= 30)
        || (timingRes.action === 'SELL' && (bP - sP) >= (isWinSellLowAuc ? 38 : 30));
      if ((!strongTrendAligned || mlStronglyOpposes) && timingRes.action === 'BUY' && (mlPrediction.recommendedSide === 'SELL' || bP < 32 || (sP - bP) >= 12)) {
        timingRes = {
          action: 'WAIT',
          timingClass: 'ML_VETO_CONTRA_PROBABILIDADE',
          setupType: timingRes.setupType || 'NONE',
          reason: `ML Ensemble vetou BUY: probabilidade de compra baixa (${bP}% vs SELL ${sP}%).`
        };
      } else if (
        (!strongTrendAligned || mlStronglyOpposes)
        && timingRes.action === 'SELL'
        && (isWinSellLowAuc
          ? (mlPrediction.recommendedSide === 'BUY' && (bP - sP) >= 35)
          : (mlPrediction.recommendedSide === 'BUY' || sP < 32 || (bP - sP) >= 12))
      ) {
        timingRes = {
          action: 'WAIT',
          timingClass: 'ML_VETO_CONTRA_PROBABILIDADE',
          setupType: timingRes.setupType || 'NONE',
          reason: `ML Ensemble vetou SELL: probabilidade de venda baixa (${sP}% vs BUY ${bP}%).`
        };
      }
    }

    // 6. Risk Manager / Adaptive Risk & Exit Engine (AUTORIDADE FINAL DE VETO)
    let finalAction = timingRes.action;
    let riskPlan = null;
    let riskApproved = true;
    let riskVetoReason = null;

    if (finalAction === 'BUY' || finalAction === 'SELL') {
      riskPlan = this.riskExit.planEntryRisk({
        ativo,
        side: finalAction,
        entryPrice: price,
        structuralLow,
        structuralHigh,
        atr: indicators.atr || (ativo === 'WDO' ? 4 : 120),
        contracts: 1,
        barriers
      });
      if (!riskPlan.approved) {
        finalAction = 'WAIT';
        riskApproved = false;
        riskVetoReason = riskPlan.reason;
      }
    }

    const result = {
      opportunityId: oppId,
      ativo,
      contract,
      finalAction,
      macro: macroDiag,
      regime: regimeRes,
      orderFlow: flowRes,
      pattern: patternRes,
      patternEdge,
      zones: zoneReport,
      decisionPoints: dpEval,
      location: locationEval,
      multitimeframe,
      confidenceComponents: debate.confidenceComponents || null,
      mlPrediction,
      memory: memoryRes,
      debate,
      timing: timingRes,
      riskPlan,
      riskApproved,
      riskVetoReason
    };

    if (persist) {
      this.db.recordOpportunity({
        opportunityId: oppId,
        ativo,
        contract,
        setup: timingRes.setupType || 'NONE',
        regime: regimeRes.regime,
        decision: finalAction,
        plannedEntry: price,
        plannedStop: riskPlan ? riskPlan.stopLoss : null,
        plannedTarget: riskPlan ? riskPlan.takeProfit : null,
        modelName: 'MULTI_AGENT_ORCHESTRATOR',
        modelVersion: '1.0.0',
        indicators,
        orderflow,
        book
      });
      this.db.recordDecision({
        decisionId: `dec-${oppId}`,
        opportunityId: oppId,
        ativo,
        action: finalAction,
        confidence: regimeRes.confidence,
        riskApproved,
        riskVetoReason,
        agents: { bullScore: debate.bullScore, bearScore: debate.bearScore, timing: timingRes.timingClass, flow: flowRes.flowVerdict },
        reasoning: riskVetoReason || timingRes.reason
      });
      if (!riskApproved) {
        this.db.recordRiskEvent({
          ativo,
          eventType: 'ADAPTIVE_RISK_VETO',
          severity: 'WARNING',
          blocked: true,
          reason: riskVetoReason,
          payload: riskPlan
        });
      }
    }

    return result;
  }

  /**
   * Analisa TR - Pontos de Decisão (Máxima, Mínima, Abertura, Fechamento e Ajuste do pregão anterior)
   * e classifica comportamento: ROMPIMENTO, REJEICAO ou FALSA_RUPTURA.
   */
  _analyzeDecisionPoints({ ativo, price, candles = [], decisionPoints = null, flowRes = null }) {
    const dp = decisionPoints || {};
    const pHigh = Number(dp.priorHigh || 0);
    const pLow = Number(dp.priorLow || 0);
    const pOpen = Number(dp.priorOpen || 0);
    const pClose = Number(dp.priorClose || 0);
    const pAdj = Number(dp.priorSettlement || 0);

    if (!dp.available || !(pHigh > 0) || !(pLow > 0) || !(price > 0)) {
      return { available: false, behavior: 'NONE', bullBonus: 0, bearBonus: 0, blockBuyReason: null, blockSellReason: null, summary: '' };
    }

    const nearDist = ativo === 'WDO' ? 2.5 : 100;
    const recent = Array.isArray(candles) ? candles.slice(-3) : [];
    const maxRecentHigh = recent.length > 0 ? Math.max(...recent.map(c => Number(c.high || c.close || 0))) : price;
    const minRecentLow = recent.length > 0 ? Math.min(...recent.map(c => Number(c.low || c.close || Infinity))) : price;
    const flowVerdict = (flowRes && flowRes.flowVerdict) || 'NEUTRAL';

    let behavior = 'NEUTRO';
    let bullBonus = 0;
    let bearBonus = 0;
    let blockBuyReason = null;
    let blockSellReason = null;
    let summary = `TR_PD(Max=${pHigh}|Min=${pLow}${pAdj > 0 ? `|Aj=${pAdj}` : ''})`;

    // 1. Falsa Ruptura da Máxima Anterior (furou acima de priorHigh e fechou abaixo -> armadilha compradora!)
    if (maxRecentHigh > pHigh && price < pHigh && (pHigh - price) <= nearDist * 2) {
      behavior = 'FALSA_RUPTURA_MAXIMA_ANTERIOR';
      bearBonus = 22;
      blockBuyReason = `TR Pontos de Decisão: FALSA RUPTURA da Máxima Anterior (${pHigh}) — compra bloqueada em ${price}.`;
      summary = `TR_PD: FALSA_RUPTURA_MAXIMA_ANTERIOR (${pHigh})`;
    }
    // 2. Falsa Ruptura da Mínima Anterior (furou abaixo de priorLow e fechou acima -> armadilha vendedora!)
    else if (minRecentLow < pLow && price > pLow && (price - pLow) <= nearDist * 2) {
      behavior = 'FALSA_RUPTURA_MINIMA_ANTERIOR';
      bullBonus = 22;
      blockSellReason = `TR Pontos de Decisão: FALSA RUPTURA da Mínima Anterior (${pLow}) — venda bloqueada em ${price}.`;
      summary = `TR_PD: FALSA_RUPTURA_MINIMA_ANTERIOR (${pLow})`;
    }
    // 3. Rompimento confirmado acima da Máxima Anterior
    else if (price > pHigh && (price - pHigh) <= nearDist * 3 && flowVerdict === 'BULLISH_INSTITUTIONAL') {
      behavior = 'ROMPIMENTO_MAXIMA_ANTERIOR';
      bullBonus = 18;
      summary = `TR_PD: ROMPIMENTO_MAXIMA_ANTERIOR (${pHigh}) com fluxo comprador`;
    }
    // 4. Rompimento confirmado abaixo da Mínima Anterior
    else if (price < pLow && (pLow - price) <= nearDist * 3 && flowVerdict === 'BEARISH_INSTITUTIONAL') {
      behavior = 'ROMPIMENTO_MINIMA_ANTERIOR';
      bearBonus = 18;
      summary = `TR_PD: ROMPIMENTO_MINIMA_ANTERIOR (${pLow}) com fluxo vendedor`;
    }

    // 5. Proximidade crítica de barreira institucional (Máxima Anterior, Mínima Anterior, Ajuste Anterior)
    if (!blockBuyReason && price < pHigh && (pHigh - price) < nearDist) {
      if (behavior === 'NEUTRO') behavior = 'PROXIMO_MAXIMA_ANTERIOR';
      blockBuyReason = `TR Pontos de Decisão: compra em ${price} bloqueada a ${(pHigh - price).toFixed(2)} pts abaixo da Máxima Anterior (${pHigh}).`;
    }
    if (!blockBuyReason && pAdj > 0 && price < pAdj && (pAdj - price) < nearDist) {
      if (behavior === 'NEUTRO') behavior = 'PROXIMO_AJUSTE_ANTERIOR';
      blockBuyReason = `TR Pontos de Decisão: compra em ${price} bloqueada a ${(pAdj - price).toFixed(2)} pts abaixo do Ajuste Anterior (${pAdj}).`;
    }
    if (!blockSellReason && price > pLow && (price - pLow) < nearDist) {
      if (behavior === 'NEUTRO') behavior = 'PROXIMO_MINIMA_ANTERIOR';
      blockSellReason = `TR Pontos de Decisão: venda em ${price} bloqueada a ${(price - pLow).toFixed(2)} pts acima da Mínima Anterior (${pLow}).`;
    }
    if (!blockSellReason && pAdj > 0 && price > pAdj && (price - pAdj) < nearDist) {
      if (behavior === 'NEUTRO') behavior = 'PROXIMO_AJUSTE_ANTERIOR';
      blockSellReason = `TR Pontos de Decisão: venda em ${price} bloqueada a ${(price - pAdj).toFixed(2)} pts acima do Ajuste Anterior (${pAdj}).`;
    }

    return {
      available: true,
      priorOpen: pOpen,
      priorHigh: pHigh,
      priorLow: pLow,
      priorClose: pClose,
      priorSettlement: pAdj,
      behavior,
      bullBonus,
      bearBonus,
      blockBuyReason,
      blockSellReason,
      summary
    };
  }
}

module.exports = { MultiAgentDecisionOrchestrator };
