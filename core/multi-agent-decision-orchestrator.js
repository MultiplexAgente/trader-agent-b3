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
  }

  _runBullBearDebate({ macroDiag = null, regimeRes, flowRes, indicators, memoryRes, candleColor = 'NEUTRAL', macroBias = 0, bookMapFlow = null, patternRes = null, patternEdge = null, zoneReport = null, mlPrediction = null, peerPowerMeter = null, ativo = 'WDO' }) {
    const bullArgs = [];
    const bearArgs = [];
    let bullScore = 0;
    let bearScore = 0;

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
      if (indicators.diPlus > indicators.diMinus + 2) { bullScore += 15; bullArgs.push(`DI+ (${indicators.diPlus}) > DI- (${indicators.diMinus}).`); }
      else if (indicators.diMinus > indicators.diPlus + 2) { bearScore += 15; bearArgs.push(`DI- (${indicators.diMinus}) > DI+ (${indicators.diPlus}).`); }
    }
    if (regimeRes.regime === 'TENDENCIA_ALTA') { bullScore += 25; bullArgs.push('Regime em TENDENCIA_ALTA confirmada.'); }
    if (regimeRes.regime === 'TENDENCIA_BAIXA') { bearScore += 25; bearArgs.push('Regime em TENDENCIA_BAIXA confirmada.'); }
    if (indicators.price > indicators.vwap && indicators.ema9 >= indicators.ema21) { bullScore += 20; bullArgs.push('Preço acima da VWAP com EMA9 >= EMA21.'); }
    else if (indicators.ema9 > 0 && indicators.ema21 > 0 && indicators.ema9 > indicators.ema21 && indicators.price >= indicators.ema9) { bullScore += 15; bullArgs.push('EMA9 > EMA21 com preço acima da EMA9.'); }
    if (indicators.price < indicators.vwap && indicators.ema9 <= indicators.ema21) { bearScore += 20; bearArgs.push('Preço abaixo da VWAP com EMA9 <= EMA21.'); }
    else if (indicators.ema9 > 0 && indicators.ema21 > 0 && indicators.ema9 < indicators.ema21 && indicators.price <= indicators.ema9) { bearScore += 15; bearArgs.push('EMA9 < EMA21 com preço abaixo da EMA9.'); }
    // Retorno à VWAP (Mean Reversion) quando rompe claramente ambas as médias
    if (indicators.vwap > 0 && indicators.ema9 > 0 && indicators.ema21 > 0) {
      if (indicators.price < indicators.ema9 && indicators.price < indicators.ema21 && (indicators.price - indicators.vwap) >= 3) {
        bearScore += 18; bearArgs.push('Perda de EMA9/EMA21 com espaço de retorno até a VWAP.');
      }
      if (indicators.price > indicators.ema9 && indicators.price > indicators.ema21 && (indicators.vwap - indicators.price) >= 3) {
        bullScore += 18; bullArgs.push('Retomada de EMA9/EMA21 com espaço de retorno até a VWAP.');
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
    const probabilityPct = Math.min(92, Math.max(45, Math.round(50 + dominance * 0.55)));
    return { bullScore, bearScore, bullArgs, bearArgs, candidateSide, probabilityPct };
  }

  evaluate({
    ativo = 'WDO',
    contract = null,
    price = 0,
    indicators = {},
    orderflow = {},
    book = null,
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

    // 4. Debate Bull vs Bear (Macro + Regime + Fluxo + Mapa de Fluxo + Padrões + Regiões Críticas + ML Ensemble + Correlação Inversa WIN/WDO)
    const debate = this._runBullBearDebate({ macroDiag, regimeRes, flowRes, indicators, memoryRes, candleColor, macroBias, bookMapFlow, patternRes, patternEdge, zoneReport, mlPrediction, peerPowerMeter, ativo });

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
      const minRoomPts = ativo === 'WDO' ? 2.5 : 100;
      const zoneSig = (zoneReport && zoneReport.signal) || 'NONE';
      if (timingRes.action === 'BUY' && zoneReport && zoneReport.nearestResistance && zoneSig !== 'ROMPIMENTO_FORCA_BUY') {
        const roomUp = Number((zoneReport.nearestResistance.level - price).toFixed(2));
        if (roomUp > 0 && roomUp < minRoomPts) {
          timingRes = {
            action: 'WAIT',
            timingClass: 'SEM_ESPACO_ATE_RESISTENCIA',
            setupType: timingRes.setupType || 'NONE',
            reason: `Compra bloqueada sem espaço livre: resistência em ${zoneReport.nearestResistance.level} a apenas ${roomUp.toFixed(2)} pts (mínimo ${minRoomPts} pts).`
          };
        }
      } else if (timingRes.action === 'SELL' && zoneReport && zoneReport.nearestSupport && zoneSig !== 'ROMPIMENTO_FORCA_SELL') {
        const roomDown = Number((price - zoneReport.nearestSupport.level).toFixed(2));
        if (roomDown > 0 && roomDown < minRoomPts) {
          timingRes = {
            action: 'WAIT',
            timingClass: 'SEM_ESPACO_ATE_SUPORTE',
            setupType: timingRes.setupType || 'NONE',
            reason: `Venda bloqueada sem espaço livre: suporte em ${zoneReport.nearestSupport.level} a apenas ${roomDown.toFixed(2)} pts (mínimo ${minRoomPts} pts).`
          };
        }
      }
    }

    if ((timingRes.action === 'BUY' || timingRes.action === 'SELL') && orderflow && Number.isFinite(Number(orderflow.aggressionBuyPct)) && Number(orderflow.aggressionBuyPct) !== 50) {
      const aggrNow = Number(orderflow.aggressionBuyPct);
      if (timingRes.action === 'BUY' && aggrNow < 50) {
        timingRes = {
          action: 'WAIT',
          timingClass: 'POWERMETER_CONTRA_BUY',
          setupType: timingRes.setupType || 'NONE',
          reason: `Compra bloqueada: PowerMeter Agressor WDO está vendedor (${aggrNow}% < 50%).`
        };
      } else if (timingRes.action === 'SELL' && aggrNow > 50) {
        timingRes = {
          action: 'WAIT',
          timingClass: 'POWERMETER_CONTRA_SELL',
          setupType: timingRes.setupType || 'NONE',
          reason: `Venda bloqueada: PowerMeter Agressor WDO está comprador (${aggrNow}% > 50%).`
        };
      }
    }

    // VETO DE AUTORIDADE DO MACHINE LEARNING (LightGBM + XGBoost + CatBoost):
    // Em tendências limpas com fluxo institucional alinhado e sem oposição do Mapa de Fluxo, o ML não veta continuação de tendência por mean-reversion;
    // em todos os demais casos (lateralidade, reversão, contra-tendência), o veto do ML continua absoluto!
    const strongTrendAligned = (
      (timingRes.action === 'BUY' && regimeRes.regime === 'TENDENCIA_ALTA' && flowRes.flowVerdict === 'BULLISH_INSTITUTIONAL' && (debate.bullScore - debate.bearScore) >= 40) ||
      (timingRes.action === 'SELL' && regimeRes.regime === 'TENDENCIA_BAIXA' && flowRes.flowVerdict === 'BEARISH_INSTITUTIONAL' && (debate.bearScore - debate.bullScore) >= 40)
    );
    if (!strongTrendAligned && mlPrediction && mlPrediction.available && (timingRes.action === 'BUY' || timingRes.action === 'SELL')) {
      const bP = Number(mlPrediction.buyProb || 50);
      const sP = Number(mlPrediction.sellProb || 50);
      if (timingRes.action === 'BUY' && (mlPrediction.recommendedSide === 'SELL' || bP < 32 || (sP - bP) >= 12)) {
        timingRes = {
          action: 'WAIT',
          timingClass: 'ML_VETO_CONTRA_PROBABILIDADE',
          setupType: timingRes.setupType || 'NONE',
          reason: `ML Ensemble vetou BUY: probabilidade de compra baixa (${bP}% vs SELL ${sP}%).`
        };
      } else if (timingRes.action === 'SELL' && (mlPrediction.recommendedSide === 'BUY' || sP < 32 || (bP - sP) >= 12)) {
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
}

module.exports = { MultiAgentDecisionOrchestrator };
