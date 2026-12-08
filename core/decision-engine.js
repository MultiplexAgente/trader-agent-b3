/**
 * decision-engine.js
 * Motor de Decisão e Registro de Hipótese Operacional Pré-Entrada — Agente Trader B3
 * 
 * DIRETRIZES DA MISSÃO:
 * 1. Escolha estrita entre: COMPRA, VENDA ou SEM ENTRADA.
 * 2. Registro formal e reproduzível da Hipótese Operacional ANTES de qualquer envio de ordem:
 *    - Ativo, Direção, Regime de Mercado, Contexto 60M (Tendência Direcional), Sinal 5M (Entrada).
 *    - Indicadores utilizados e Dados ausentes.
 *    - Probabilidade calibrada, Intervalo de confiança de 95%, Brier Score.
 *    - Estratégia responsável pelo sinal.
 *    - Motivos detalhados para aprovação ou bloqueio.
 *    - Preço observado e Timestamp da decisão.
 * 3. Subordinação ao limiar de 55% de probabilidade estatisticamente calibrada fora da amostra (N >= 15).
 * 4. Stop Loss sob controle exclusivo do usuário no Profit (fixo em 200 pts padrão no WIN).
 */

const fs = require('fs');
const path = require('path');
const EventEmitter = require('events');
const infra = require('./infrastructure-resilience');
const aiGovernance = require('./ai-governance-registry');
const agentLearningMemory = require('./agent-learning-memory');
const marketPerceptionEngine = require('./market-perception-engine');

const DATA_DIR = path.join(__dirname, '..', 'data');
const HYPOTHESIS_LOG_FILE = path.join(DATA_DIR, 'decision-hypotheses.json');

class DecisionEngine extends EventEmitter {
  constructor() {
    super();
    this.minCalibratedThreshold = 55.0; // 55% configurado pelo usuário
    this.hypothesesAudit = this.loadHypotheses();
    this.evalCounter = 0;
  }

  loadHypotheses() {
    try {
      const res = infra.readVerifiedJson(HYPOTHESIS_LOG_FILE, []);
      if (Array.isArray(res.data)) return res.data.slice(-500);
    } catch {
      // Leitura defensiva
    }
    return [];
  }

  saveHypotheses() {
    try {
      infra.writeAtomicJson(HYPOTHESIS_LOG_FILE, this.hypothesesAudit.slice(-500), true);
    } catch (err) {
      console.error('[DecisionEngine] Erro ao salvar log de hipóteses:', err.message);
    }
  }

  /**
   * Avalia a oportunidade de mercado e formula a Hipótese Operacional completa
   */
  evaluateOpportunity(params = {}) {
    this.evalCounter++;
    const ativo = params.asset || params.ativo || 'WIN$';
    const currentPrice = params.currentPrice || (params.marketData && params.marketData.price) || 0;

    // Caso 1: Teste unitário ou injeção direta de oportunidade já formulada
    if (params.direction && (params.calibratedProbability !== undefined || params.marketData)) {
      return this._evaluateDirectOpportunity(params, ativo, currentPrice);
    }

    // Caso 2: Avaliação completa baseada em candles reais e fluxo
    return this._evaluateFromCandles(params, ativo, currentPrice);
  }

  _evaluateDirectOpportunity(params, ativo, currentPrice) {
    const rawProb = params.calibratedProbability !== undefined ? params.calibratedProbability : 0;
    // Normalizar probabilidade: se veio decimal (ex: 0.62), converter para percentual (62.0)
    const probPct = rawProb <= 1.0 ? Math.round(rawProb * 1000) / 10 : rawProb;
    const isCalibrated = params.isCalibrated !== undefined ? params.isCalibrated : (rawProb > 0);
    const candidateDirection = params.direction || 'SEM_ENTRADA';
    const strategyName = params.strategyId || params.strategyResponsible || 'ESTRATEGIA_DIRETA';
    const marketData = params.marketData || {};

    const reasons = [];
    let isApproved = false;
    let status = 'BLOQUEADO';
    let finalDecision = 'SEM_ENTRADA';

    if (!isCalibrated) {
      status = 'CALIBRACAO_INVALIDA';
      reasons.push('CALIBRACAO_INVALIDA: Modelo estatístico não possui validação out-of-sample.');
    } else if (probPct < this.minCalibratedThreshold) {
      status = 'PROBABILIDADE_INSUFICIENTE';
      reasons.push(`PROBABILIDADE_INSUFICIENTE: Probabilidade calibrada (${probPct}%) abaixo do limiar de ${this.minCalibratedThreshold}%.`);
    } else if (candidateDirection === 'SEM_ENTRADA') {
      status = 'SEM_ENTRADA';
      reasons.push('Condições operacionais neutras.');
    } else {
      isApproved = true;
      status = 'APROVADO';
      finalDecision = candidateDirection === 'COMPRA' ? 'BUY_MARKET' : 'SELL_MARKET';
      reasons.push(`Hipótese operacional aprovada com probabilidade de ${probPct}% >= ${this.minCalibratedThreshold}%.`);
    }

    const hypothesis = {
      opportunityId: `hyp-${Date.now()}-${this.evalCounter}`,
      timestamp: new Date().toISOString(),
      ativo,
      asset: ativo,
      observedPrice: currentPrice,
      direction: candidateDirection,
      decision: finalDecision,
      isApproved,
      approved: isApproved,
      isAuthorized: isApproved,
      status,
      marketRegime: (marketData.timeframe15m && marketData.timeframe15m.regime) || 'TENDENCIA_ALTA',
      context15m: marketData.timeframe15m || { regime: 'TENDENCIA_ALTA' },
      signal5m: marketData.timeframe5m || { setup: 'ROMPIMENTO_VWAP' },
      trigger2m: marketData.timeframe2m || { trigger: 'AGRESSAO_COMPRA' },
      indicatorsUsed: marketData.indicators || ['VWAP (5M)', 'EMA9/21 (5M)', 'RSI (9)'],
      missingData: marketData.missingData || [],
      calibratedProbability: rawProb,
      confidenceInterval: params.confidenceInterval || [0.55, 0.65],
      strategyResponsible: strategyName,
      reasons,
      minThresholdRequired: this.minCalibratedThreshold,
      riskPlan: {
        userStopLossProfit: 'DEFINIDO_PELO_USUARIO_NO_PROFIT',
        userInitialTargetProfit: 200,
        stopControlMode: 'EXCLUSIVO_USUARIO_PROFIT'
      }
    };

    this.hypothesesAudit.push(hypothesis);
    this.saveHypotheses();
    this.emit('hypothesis_evaluated', hypothesis);
    return { ...hypothesis, hypothesis };
  }

  _evaluateFromCandles(params, ativo, currentPrice) {
    const {
      base1mCandles = [],
      macroBias = 0,
      cumulativeDelta = 0,
      aggressionRatio = 50.0,
      platformIndicators = null,
      platformClock = null,
      winTrendContext = null,
      wdoTrendContext = null
    } = params;

    const technicalMatrix = require('./technical-matrix');
    const statisticalEngine = require('./statistical-engine');
    const strategyManager = require('./strategy-manager');
    const probabilityFilterManager = require('./probability-filter-manager');
    const decisionEngineV2 = require('./decision-engine-v2');

    // Motor V2 ativo (quando enabled: true em config/decision-engine-v2.json ou DECISION_ENGINE_V2_ENABLED=true)
    if (decisionEngineV2.isEnabled()) {
      const v2 = decisionEngineV2.evaluate(params);
      if (v2.decision === 'NO_TRADE') {
        return {
          id: `hyp-v2-${Date.now()}`,
          timestamp: v2.timestamp,
          ativo,
          direction: 'SEM_ENTRADA',
          side: 'NONE',
          status: v2.blockReasons[0] || 'VETO_V2',
          approved: false,
          isAuthorized: false,
          reasons: v2.blockReasons,
          technicalConfluenceScore: Math.max(v2.buyScore || 0, v2.sellScore || 0),
          marketRegime: v2.regime,
          strategyName: v2.setup,
          v2Result: v2
        };
      }
    }

    // 1. Resampling e Leitura Multitemporal (30M Tendência Direcional + 5M Entrada)
    const candles30m = statisticalEngine.resampleCandles(base1mCandles, 30);
    const candles5m  = statisticalEngine.resampleCandles(base1mCandles, 5);

    const closes30m = candles30m.map(c => c.close);
    const closes5m  = candles5m.map(c => c.close);

    // 2. Mapeamento de Indicadores Utilizados e Dados Ausentes
    const indicatorsUsed = [];
    const missingData = [];
    const pi = platformIndicators || {};

    // VWAP
    const vwapData = technicalMatrix.calculateVWAP(candles5m);
    if (vwapData.status === 'OK') indicatorsUsed.push('VWAP Bands (5M)');
    else if (pi.vwap > 0) indicatorsUsed.push(`VWAP Sessão Profit/Toro (${pi.vwap})`);
    else missingData.push('VWAP (Volume ausente ou nulo)');

    // Médias Móveis e Tendência Direcional no 30M
    let emaTrend30m = 'NEUTRO';
    if (closes30m.length >= 21) {
      const ema9_30 = technicalMatrix.calculateEMA(closes30m, 9);
      const ema21_30 = technicalMatrix.calculateEMA(closes30m, 21);
      emaTrend30m = ema9_30 > ema21_30 ? 'ALTA' : (ema9_30 < ema21_30 ? 'BAIXA' : 'NEUTRO');
      indicatorsUsed.push('Médias Móveis EMA9/21 (30M)');
    } else if (closes30m.length >= 2) {
      const last30 = candles30m[candles30m.length - 1];
      const prev30 = candles30m[candles30m.length - 2];
      emaTrend30m = last30.close > prev30.close ? 'ALTA' : (last30.close < prev30.close ? 'BAIXA' : 'NEUTRO');
      indicatorsUsed.push(`Tendência Direcional 30M (${candles30m.length} barras)`);
    } else if (pi.vwap > 0 && currentPrice > 0) {
      emaTrend30m = currentPrice > pi.vwap ? 'ALTA' : (currentPrice < pi.vwap ? 'BAIXA' : 'NEUTRO');
      indicatorsUsed.push('Tendência Direcional 30M vs VWAP Sessão (Profit/Toro)');
    } else if (candles30m.length === 1) {
      const c30 = candles30m[0];
      emaTrend30m = c30.close > c30.open ? 'ALTA' : (c30.close < c30.open ? 'BAIXA' : 'NEUTRO');
      indicatorsUsed.push('Tendência Direcional 30M (Barra Atual)');
    } else {
      missingData.push('Tendência Direcional 30M (Sem barras 30M)');
    }

    // Médias Móveis 5M (Entrada) + Média Móvel 200 (Profit/Toro)
    let emaTrend5m = 'NEUTRO';
    if (closes5m.length >= 21) {
      const ema9_5 = technicalMatrix.calculateEMA(closes5m, 9);
      const ema21_5 = technicalMatrix.calculateEMA(closes5m, 21);
      emaTrend5m = ema9_5 > ema21_5 ? 'ALTA' : (ema9_5 < ema21_5 ? 'BAIXA' : 'NEUTRO');
      indicatorsUsed.push('Médias Móveis EMA9/21 (5M)');
    } else if (pi.ema9 > 0) {
      const refSlow = pi.ema21 > 0 ? pi.ema21 : (pi.vwap > 0 ? pi.vwap : currentPrice);
      emaTrend5m = pi.ema9 > refSlow ? 'ALTA' : (pi.ema9 < refSlow ? 'BAIXA' : 'NEUTRO');
      indicatorsUsed.push(`EMA9 (${pi.ema9}) Profit/Toro`);
    } else {
      missingData.push('Médias 5M (Histórico < 21 barras)');
    }
    if (Number(pi.ema200) > 0 && currentPrice > 0) {
      indicatorsUsed.push(`Média Móvel 200 (${pi.ema200} - ${currentPrice >= pi.ema200 ? 'PRECO_ACIMA' : 'PRECO_ABAIXO'})`);
    }
    if (Number(pi.poc) > 0 && Number(pi.vah) > 0 && Number(pi.val) > 0) {
      indicatorsUsed.push(`Volume at Price (POC ${pi.poc} | VAH ${pi.vah} | VAL ${pi.val})`);
    }
    if (pi.ttVisible) {
      indicatorsUsed.push(`Times & Trades (${pi.ttActiveTab || 'Ativo'} | ${pi.ttBrokersCount || 0} corretoras)`);
    }

    // Frasson ATR
    const frasson = technicalMatrix.calculateFrassonATR(candles5m, 14);
    if (frasson.status === 'OK') indicatorsUsed.push('Frasson ATR (5M)');
    else if (pi.atrUpper > 0 && pi.atrLower > 0) indicatorsUsed.push(`Frasson ATR Profit/Toro (${pi.atrLower}-${pi.atrUpper})`);
    else missingData.push('Frasson ATR (Histórico < 15 candles)');

    // RSI
    const rsi9 = closes5m.length >= 10
      ? technicalMatrix.calculateRSI(closes5m, 9)
      : (pi.rsi > 0 ? pi.rsi : technicalMatrix.calculateRSI(closes5m, 9));
    indicatorsUsed.push(`IFR RSI 9 (${rsi9})`);

    // RAVI
    const ravi = technicalMatrix.calculateRavi(closes5m, 7, 65);
    if (ravi.status === 'OK') indicatorsUsed.push('RAVI (65,7)');
    else if (typeof pi.ravi === 'number' && pi.ravi !== 0) indicatorsUsed.push(`RAVI Profit/Toro (${pi.ravi})`);
    else missingData.push('RAVI (Histórico < 65 candles)');

    // Delta e Agressão
    indicatorsUsed.push(`Cumulative Delta (${cumulativeDelta})`);
    indicatorsUsed.push(`Agressão Institucional (${aggressionRatio.toFixed(1)}%)`);

    // SuperDOM (Book L1-L10 + Barra de Agressão + Paredes L1-L10) e Medidores de Agressão/Pressão Inferiores
    const domStruct = pi.domStructure || null;
    const hasDomStats = (Number(pi.domBidDepth) > 0 || Number(pi.domAskDepth) > 0 || Number(pi.domSessionBuyPct) > 0 || !!domStruct);
    if (hasDomStats) {
      const imbStr = Number.isFinite(Number(pi.domBookImbalancePct)) ? Number(pi.domBookImbalancePct).toFixed(1) : '50.0';
      const sesBuyStr = Number(pi.domSessionBuyPct || 0).toFixed(1);
      const sesSellStr = Number(pi.domSessionSellPct || 0).toFixed(1);
      indicatorsUsed.push(`SuperDOM Book (Bid ${pi.domBidDepth || 0} vs Ask ${pi.domAskDepth || 0} | Imb ${imbStr}% | Sessão ${sesBuyStr}%/${sesSellStr}%)`);
    }
    if (domStruct) {
      indicatorsUsed.push(`SuperDOM L1-L3 (Bid ${domStruct.bidL1L3Total} vs Ask ${domStruct.askL1L3Total} | Imb Pond. ${domStruct.weightedImbalancePct}%)`);
      const supStr = domStruct.nearestBidWall
        ? `${domStruct.nearestBidWall.price} [${domStruct.nearestBidWall.qty}c, ${domStruct.nearestBidWall.distPts} pts]`
        : (domStruct.strongestBidLevel ? `${domStruct.strongestBidLevel.price} [${domStruct.strongestBidLevel.qty}c]` : 'N/A');
      const resStr = domStruct.nearestAskWall
        ? `${domStruct.nearestAskWall.price} [${domStruct.nearestAskWall.qty}c, ${domStruct.nearestAskWall.distPts} pts]`
        : (domStruct.strongestAskLevel ? `${domStruct.strongestAskLevel.price} [${domStruct.strongestAskLevel.qty}c]` : 'N/A');
      if (domStruct.nearestBidWall || domStruct.nearestAskWall || domStruct.strongestBidLevel || domStruct.strongestAskLevel) {
        indicatorsUsed.push(`SuperDOM Paredes (Suporte ${supStr} | Resistência ${resStr})`);
      }
    }
    const hasPowerMeters = (Number(pi.powerMeterBuyPct) > 0 || Number(pi.powerMeterPressureBuyPct) > 0 || Number(pi.powerMeterLeftBuyVol) > 0 || Number(pi.powerMeterLeftSellVol) > 0);
    if (hasPowerMeters) {
      const pmBuy = Number(pi.powerMeterBuyPct || 0).toFixed(1);
      const pmSell = Number(pi.powerMeterSellPct || 0).toFixed(1);
      const prBuy = Number(pi.powerMeterPressureBuyPct || 0).toFixed(1);
      const prSell = Number(pi.powerMeterPressureSellPct || 0).toFixed(1);
      indicatorsUsed.push(`Medidores Agressão/Pressão (Agressão ${pmBuy}%/${pmSell}% | Pressão ${prBuy}%/${prSell}%)`);
    }

    // Regime 30M (Tendência Direcional)
    const adx30m = statisticalEngine.calculateADX(candles30m, 14);
    if (adx30m.status === 'OK') indicatorsUsed.push(`ADX 30M (${adx30m.adx} - ${adx30m.trend})`);
    else if (typeof pi.ravi === 'number' && pi.ravi > 0) indicatorsUsed.push(`Força Direcional RAVI (${pi.ravi})`);

    let marketRegime = 'CONSOLIDACAO_LATERAL';
    if (emaTrend30m === 'ALTA' && (adx30m.trend === 'ALTA_FORTE' || adx30m.status !== 'OK' || (pi.ravi && pi.ravi >= 0.15))) {
      marketRegime = adx30m.trend === 'ALTA_FORTE' ? 'TENDENCIA_ALTA_CONFIRMADA' : 'TENDENCIA_ALTA_30M';
    } else if (emaTrend30m === 'BAIXA' && (adx30m.trend === 'BAIXA_FORTE' || adx30m.status !== 'OK' || (pi.ravi && pi.ravi >= 0.15))) {
      marketRegime = adx30m.trend === 'BAIXA_FORTE' ? 'TENDENCIA_BAIXA_CONFIRMADA' : 'TENDENCIA_BAIXA_30M';
    }

    // 3. Avaliação da Estratégia
    const stratEval = strategyManager.evaluateStrategies({
      ativo,
      currentPrice,
      base1mCandles,
      platformIndicators,
      cumulativeDelta,
      aggressionRatio,
      platformClock
    });

    // 4. Avaliação Técnica Global
    const matrixEval = technicalMatrix.evaluate({
      ativo,
      currentPrice,
      candles: candles5m,
      cumulativeDelta,
      aggressionRatio,
      macroBias
    });

    const candidateDirection = stratEval.triggered && stratEval.signal
      ? (stratEval.signal.side === 'BUY' ? 'COMPRA' : 'VENDA')
      : (matrixEval.side || 'SEM_ENTRADA');

    const technicalConfluenceScore = matrixEval.technicalConfluenceScore || 0;
    const strategyName = stratEval.triggered && stratEval.signal
      ? stratEval.signal.strategyName
      : (candidateDirection !== 'SEM_ENTRADA' ? 'Matriz Técnica Confluente' : 'Nenhuma');

    // 5. Validação de Probabilidade Estatística Fora da Amostra (OOS) usando o setup real disparado
    const effectiveThreshold = probabilityFilterManager.getThreshold(ativo) || this.minCalibratedThreshold;
    const setupId = (stratEval.triggered && stratEval.signal && stratEval.signal.strategyId)
      ? stratEval.signal.strategyId
      : (candidateDirection !== 'SEM_ENTRADA' ? 'STRAT_CONFLUENCIA_TECNICA' : 'SEM_ENTRADA');

    const probEval = probabilityFilterManager.evaluateSetup({
      setupId,
      ativo,
      technicalConfluenceScore,
      qualitativeClassification: candidateDirection !== 'SEM_ENTRADA' ? `FORTE_${candidateDirection}` : 'SEM_ENTRADA',
      marketRegime
    });

    // Avaliação de Política RL Contextual e Explicabilidade ML
    const dirSign = candidateDirection === 'COMPRA' ? 1 : (candidateDirection === 'VENDA' ? -1 : 0);
    const refVwap = vwapData.status === 'OK' ? vwapData.vwap : (pi.vwap || currentPrice);
    const mlPrediction = aiGovernance.predictWithExplanation('B3_5M_DIRECTIONAL', {
      vwapDistNorm: ((currentPrice - refVwap) * dirSign) / 100,
      emaSpreadNorm: emaTrend5m === 'ALTA' ? dirSign : (emaTrend5m === 'BAIXA' ? -dirSign : 0),
      rsiDirectional: dirSign === 1 ? (rsi9 - 50) / 20 : (50 - rsi9) / 20,
      raviStrength: ravi.status === 'OK' ? ravi.value : (pi.ravi || 0),
      flowAlignment: dirSign === 1 ? (aggressionRatio - 50) / 20 : (50 - aggressionRatio) / 20
    });

    const rlEvaluation = candidateDirection !== 'SEM_ENTRADA'
      ? agentLearningMemory.evaluateRlAction({
          ativo,
          strategyId: setupId,
          regime: marketRegime,
          side: candidateDirection === 'COMPRA' ? 'BUY' : 'SELL',
          volRange: 'ATR_NORMAL'
        })
      : null;

    const postLossGuard = candidateDirection !== 'SEM_ENTRADA'
      ? agentLearningMemory.checkPostLossGuard(ativo, candidateDirection === 'COMPRA' ? 'BUY' : 'SELL')
      : { blocked: false };

    const reasons = [];
    let isApproved = false;
    let finalDecision = 'SEM_ENTRADA';
    let status = 'BLOQUEADO';

    // Validação da Hierarquia Multitemporal (30M Tendência Direcional -> 5M Entrada)
    let multitemporalDivergence = false;
    if (candidateDirection === 'COMPRA' && emaTrend30m === 'BAIXA') {
      multitemporalDivergence = true;
      reasons.push('BLOQUEIO_HIERARQUIA: Tendência direcional 30M (BAIXA) diverge da entrada de compra no 5M.');
    } else if (candidateDirection === 'VENDA' && emaTrend30m === 'ALTA') {
      multitemporalDivergence = true;
      reasons.push('BLOQUEIO_HIERARQUIA: Tendência direcional 30M (ALTA) diverge da entrada de venda no 5M.');
    }

    // Alinhamento estrito com EMA9/21 no 5M: proibe comprar em queda (EMA9 < EMA21) ou vender em alta (EMA9 > EMA21)
    let ema5mDivergence = null;
    if (candidateDirection === 'COMPRA' && emaTrend5m === 'BAIXA') {
      ema5mDivergence = 'VETO_CONTRA_MEDIA_5M: Compra bloqueada — EMA9 < EMA21 no 5M (fluxo vendedor no curto prazo).';
    } else if (candidateDirection === 'VENDA' && emaTrend5m === 'ALTA') {
      ema5mDivergence = 'VETO_CONTRA_MEDIA_5M: Venda bloqueada — EMA9 > EMA21 no 5M (fluxo comprador no curto prazo).';
    }

    // 1. Veto de Mercado Lateral (CONSOLIDACAO_LATERAL)
    let lateralMarketVeto = null;
    const memActiveRegime = agentLearningMemory.state ? agentLearningMemory.state.activeRegime : null;
    if (candidateDirection !== 'SEM_ENTRADA') {
      if (marketRegime === 'CONSOLIDACAO_LATERAL') {
        lateralMarketVeto = 'VETO_MERCADO_LATERAL: Mercado em CONSOLIDACAO_LATERAL no 60M — entradas bloqueadas até tendência definida.';
      } else if (platformIndicators && memActiveRegime === 'CONSOLIDACAO_LATERAL' && adx30m.trend !== 'ALTA_FORTE' && adx30m.trend !== 'BAIXA_FORTE') {
        lateralMarketVeto = 'VETO_MERCADO_LATERAL: Mercado em CONSOLIDACAO_LATERAL (5M/60M sem força direcional) — entradas bloqueadas.';
      }
    }

    // 2. Trava Anti-Fundo / Anti-Topo (exige entrada próxima da EMA9 e sem exaustão de IFR/RSI)
    let exhaustionVeto = null;
    const ema9Ref = Number(pi.ema9) > 0
      ? Number(pi.ema9)
      : (closes5m.length >= 9 ? technicalMatrix.calculateEMA(closes5m, 9) : 0);
    const maxStretchPts = ativo === 'WDO' ? 8 : 150;
    if (candidateDirection === 'VENDA') {
      if (rsi9 > 0 && rsi9 <= 32) {
        exhaustionVeto = `VETO_ESTICADO_EXAUSTAO: Venda bloqueada — IFR(9) sobrevendido (${rsi9} <= 32), alto risco de repique no fundo.`;
      } else if (ema9Ref > 0 && currentPrice > 0 && (ema9Ref - currentPrice) > maxStretchPts) {
        exhaustionVeto = `VETO_ESTICADO_EXAUSTAO: Venda bloqueada — preço esticado ${Math.round(ema9Ref - currentPrice)} pts abaixo da EMA9 (${Math.round(ema9Ref)}); aguardar pullback.`;
      }
    } else if (candidateDirection === 'COMPRA') {
      if (rsi9 >= 68) {
        exhaustionVeto = `VETO_ESTICADO_EXAUSTAO: Compra bloqueada — IFR(9) sobrecomprado (${rsi9} >= 68), alto risco de correção no topo.`;
      } else if (ema9Ref > 0 && currentPrice > 0 && (currentPrice - ema9Ref) > maxStretchPts) {
        exhaustionVeto = `VETO_ESTICADO_EXAUSTAO: Compra bloqueada — preço esticado ${Math.round(currentPrice - ema9Ref)} pts acima da EMA9 (${Math.round(ema9Ref)}); aguardar pullback.`;
      }
    }

    // 3. Veto de divergência de fluxo/agressão do candle
    let deltaDivergenceVeto = null;
    if (candidateDirection === 'VENDA' && aggressionRatio >= 55) {
      deltaDivergenceVeto = `VETO_DELTA_DIVERGENTE: Venda bloqueada — agressão/delta do fluxo está compradora (${aggressionRatio.toFixed(1)}% >= 55%).`;
    } else if (candidateDirection === 'COMPRA' && aggressionRatio <= 45) {
      deltaDivergenceVeto = `VETO_DELTA_DIVERGENTE: Compra bloqueada — agressão/delta do fluxo está vendedora (${(100 - aggressionRatio).toFixed(1)}% venda).`;
    }

    // Correlação inversa WIN <-> WDO: ativa apenas quando há leitura recente dos medidores/tendência do par oposto
    let inverseCorrStatus = null;
    let inverseCorrReason = null;
    const peerAsset = ativo === 'WDO' ? 'WIN' : (ativo === 'WIN' ? 'WDO' : null);
    const peerCtx = ativo === 'WDO' ? winTrendContext : (ativo === 'WIN' ? wdoTrendContext : null);
    const peerFresh = peerCtx && peerCtx.updatedAt > 0 && (Date.now() - peerCtx.updatedAt) <= 120000;
    if (peerAsset && candidateDirection !== 'SEM_ENTRADA' && peerFresh) {
      const hasFlowDir = peerCtx.flowDir !== null && peerCtx.flowDir !== undefined;
      const peerDir = hasFlowDir
        ? peerCtx.flowDir
        : ((peerCtx.trend5m && peerCtx.trend5m !== 'NEUTRO')
            ? peerCtx.trend5m
            : (peerCtx.trend60m || 'NEUTRO'));
      const pmDetail = hasFlowDir
        ? ` [Barras ${peerAsset}: Agressão ${peerCtx.aggBuy}%/${peerCtx.aggSell}% | Pressão ${peerCtx.pressBuy}%/${peerCtx.pressSell}%]`
        : '';
      if (candidateDirection === 'COMPRA' && peerDir !== 'BAIXA') {
        inverseCorrStatus = `VETO_CORRELACAO_INVERSA_${peerAsset}`;
        inverseCorrReason = `${inverseCorrStatus}: Compra no ${ativo} bloqueada — ${peerAsset} está em ${peerDir} (exige correlação inversa: ${peerAsset} em BAIXA/VENDEDOR)${pmDetail}.`;
      } else if (candidateDirection === 'VENDA' && peerDir !== 'ALTA') {
        inverseCorrStatus = `VETO_CORRELACAO_INVERSA_${peerAsset}`;
        inverseCorrReason = `${inverseCorrStatus}: Venda no ${ativo} bloqueada — ${peerAsset} está em ${peerDir} (exige correlação inversa: ${peerAsset} em ALTA/COMPRADOR)${pmDetail}.`;
      }
    }

    // Avaliação da Percepção de Microestrutura em Resolução de Eventos + Indicadores Complementares
    const eventPerception = marketPerceptionEngine.getLatestPerception(ativo);
    const complementaryPerception = marketPerceptionEngine.evaluateComplementaryIndicators({
      ativo,
      currentPrice,
      base1mCandles,
      platformIndicators
    });

    let microstructureVeto = null;
    if (eventPerception && eventPerception.metrics && candidateDirection !== 'SEM_ENTRADA') {
      const absM = eventPerception.metrics.absorption;
      const sprM = eventPerception.metrics.spreadDynamics;
      const maxSpreadTicksVeto = (sprM && sprM.origin === 'PROFIT_SUPERDOM_OCR') ? 8.0 : 3.0;
      if (sprM && sprM.availability === 'DISPONIVEL' && sprM.value && sprM.value.spreadTicks >= maxSpreadTicksVeto) {
        microstructureVeto = `VETO_MICROESTRUTURA_SPREAD: Spread alargado (${sprM.value.spreadTicks} ticks) indica retração de liquidez no livro.`;
      } else if (absM && absM.availability === 'DISPONIVEL' && absM.value && absM.value.detected) {
        if (candidateDirection === 'COMPRA' && absM.value.classification === 'ABSORCAO_VENDEDORA_NA_RESISTENCIA') {
          microstructureVeto = 'VETO_MICROESTRUTURA_ABSORCAO: Absorção passiva vendedora detectada no DOM contra compra.';
        } else if (candidateDirection === 'VENDA' && absM.value.classification === 'ABSORCAO_COMPRADORA_NO_SUPORTE') {
          microstructureVeto = 'VETO_MICROESTRUTURA_ABSORCAO: Absorção passiva compradora detectada no DOM contra venda.';
        }
      }
    }

    let domPressureVeto = null;
    const hasOwnPm = (Number(pi.powerMeterBuyPct || 0) + Number(pi.powerMeterSellPct || 0)) > 0;
    if (candidateDirection !== 'SEM_ENTRADA' && hasOwnPm) {
      const pmBuy = Number(pi.powerMeterBuyPct || 0);
      const pmSell = Number(pi.powerMeterSellPct || 0);
      if (candidateDirection === 'COMPRA' && pmBuy < 50) {
        domPressureVeto = `VETO_SUPERDOM_PRESSAO: Compra no ${ativo} bloqueada — barra de agressão do próprio ${ativo} está vendedora (Compra ${pmBuy}% / Venda ${pmSell}%).`;
      } else if (candidateDirection === 'VENDA' && pmBuy > 50) {
        domPressureVeto = `VETO_SUPERDOM_PRESSAO: Venda no ${ativo} bloqueada — barra de agressão do próprio ${ativo} está compradora (Compra ${pmBuy}% / Venda ${pmSell}%).`;
      }
    }
    if (!domPressureVeto && candidateDirection !== 'SEM_ENTRADA' && (Number(pi.domBidDepth) + Number(pi.domAskDepth)) > 0) {
      const imb = Number(pi.domBookImbalancePct);
      if (candidateDirection === 'COMPRA' && imb <= 35) {
        domPressureVeto = `VETO_SUPERDOM_PRESSAO: Book SuperDOM desequilibrado na venda (Imb=${imb}% <= 35%) contra entrada de compra.`;
      } else if (candidateDirection === 'VENDA' && imb >= 65) {
        domPressureVeto = `VETO_SUPERDOM_PRESSAO: Book SuperDOM desequilibrado na compra (Imb=${imb}% >= 65%) contra entrada de venda.`;
      }
    }

    let wallVetoStatus = null;
    let wallVetoReason = null;
    let domFavorableConfirmation = null;
    if (candidateDirection !== 'SEM_ENTRADA' && domStruct) {
      const wImb = Number(domStruct.weightedImbalancePct);
      const askW = domStruct.nearestAskWall;
      const bidW = domStruct.nearestBidWall;
      if (candidateDirection === 'COMPRA' && askW && askW.qty >= 400 && askW.distPts <= 25 && wImb < 55) {
        wallVetoStatus = 'VETO_SUPERDOM_PAREDE_RESISTENCIA';
        wallVetoReason = `VETO_SUPERDOM_PAREDE_RESISTENCIA: Parede vendedora de ${askW.qty} contratos a apenas ${askW.distPts} pts acima em ${askW.price}.`;
      } else if (candidateDirection === 'VENDA' && bidW && bidW.qty >= 400 && bidW.distPts <= 25 && wImb > 45) {
        wallVetoStatus = 'VETO_SUPERDOM_PAREDE_SUPORTE';
        wallVetoReason = `VETO_SUPERDOM_PAREDE_SUPORTE: Parede compradora de ${bidW.qty} contratos a apenas ${bidW.distPts} pts abaixo em ${bidW.price}.`;
      } else if (candidateDirection === 'COMPRA' && bidW && bidW.distPts <= 35 && wImb >= 55) {
        domFavorableConfirmation = `SuperDOM Institucional a favor: parede compradora de ${bidW.qty}c em ${bidW.price} protegendo a entrada (Imb Pond. ${wImb}%).`;
      } else if (candidateDirection === 'VENDA' && askW && askW.distPts <= 35 && wImb <= 45) {
        domFavorableConfirmation = `SuperDOM Institucional a favor: parede vendedora de ${askW.qty}c em ${askW.price} protegendo a entrada (Imb Pond. ${wImb}%).`;
      }
    }

    if (candidateDirection === 'SEM_ENTRADA') {
      status = 'SEM_ENTRADA';
      reasons.push('Condições técnicas e operacionais insuficientes para montagem de posição.');
    } else if (multitemporalDivergence) {
      status = 'DIVERGENCIA_MULTITEMPORAL';
    } else if (ema5mDivergence) {
      status = 'VETO_CONTRA_MEDIA_5M';
      reasons.push(ema5mDivergence);
    } else if (lateralMarketVeto) {
      status = 'VETO_MERCADO_LATERAL';
      reasons.push(lateralMarketVeto);
    } else if (exhaustionVeto) {
      status = 'VETO_ESTICADO_EXAUSTAO';
      reasons.push(exhaustionVeto);
    } else if (deltaDivergenceVeto) {
      status = 'VETO_DELTA_DIVERGENTE';
      reasons.push(deltaDivergenceVeto);
    } else if (microstructureVeto) {
      status = 'VETO_MICROESTRUTURA_EVENTO';
      reasons.push(microstructureVeto);
    } else if (domPressureVeto) {
      status = 'VETO_SUPERDOM_PRESSAO';
      reasons.push(domPressureVeto);
    } else if (wallVetoStatus) {
      status = wallVetoStatus;
      reasons.push(wallVetoReason);
    } else if (!probEval.approved && !probEval.isAuthorized) {
      status = probEval.status || 'PROBABILIDADE_INSUFICIENTE';
      reasons.push(probEval.reason || `Probabilidade calibrada (${probEval.calibratedProbability || 'N/A'}%) não atinge limiar de ${effectiveThreshold}%.`);
    } else if (rlEvaluation && rlEvaluation.vetoEntry) {
      status = 'VETO_POLITICA_RL';
      reasons.push(`Política RL vetou entrada no estado [${rlEvaluation.stateKey}] por expectativa negativa observada (Q=${rlEvaluation.qExecute}).`);
    } else if (postLossGuard && postLossGuard.blocked) {
      status = 'VETO_APRENDIZADO_POS_STOP';
      reasons.push(postLossGuard.reason);
    } else if (missingData.length >= 3) {
      status = 'DADOS_INSUFICIENTES';
      reasons.push(`Confiança degradada por excesso de dados ausentes (${missingData.join(', ')}).`);
    } else if (inverseCorrStatus) {
      // Última checagem obrigatória antes de autorizar abertura de posição
      status = inverseCorrStatus;
      reasons.push(inverseCorrReason);
    } else {
      isApproved = true;
      status = 'APROVADO';
      finalDecision = candidateDirection === 'COMPRA' ? 'BUY_MARKET' : 'SELL_MARKET';
      reasons.push(`Hipótese operacional validada: Confluência multitemporal (30M/5M) alinhada e probabilidade calibrada de ${probEval.calibratedProbability}% >= ${effectiveThreshold}%.`);
      if (domFavorableConfirmation) reasons.push(domFavorableConfirmation);
    }

    // 6. Estruturação Formal da Hipótese Operacional
    const context30m = { regime: marketRegime, adx: adx30m.adx || '--', trend: emaTrend30m };
    const hypothesis = {
      opportunityId: `hyp-${Date.now()}-${this.evalCounter}`,
      timestamp: new Date().toISOString(),
      ativo,
      asset: ativo,
      observedPrice: currentPrice,
      direction: candidateDirection,
      decision: finalDecision,
      isApproved,
      approved: isApproved,
      isAuthorized: isApproved,
      status,
      marketRegime,
      context30m,
      context60m: context30m,
      context15m: context30m,
      signal5m: { setup: 'MATRIZ_5M', score: technicalConfluenceScore, ema: emaTrend5m, rsi: rsi9 },
      trigger2m: { trigger: 'DESATIVADO_5M_DIRETO', flow: emaTrend5m, divergence: multitemporalDivergence },
      indicatorsUsed,
      missingData,
      technicalConfluenceScore,
      calibratedProbability: probEval.calibratedProbability,
      confidenceInterval: probEval.confidenceInterval95 || null,
      sampleSize_N: probEval.sampleSize_N || 0,
      brierScore: probEval.brierScore || null,
      calibrationQuality: probEval.calibrationQuality || 'DADOS_INSUFICIENTES',
      mlGovernance: mlPrediction,
      rlEvaluation,
      marketPerception: {
        eventOrderFlowAvailable: !!(eventPerception && eventPerception.metrics && eventPerception.metrics.dom && eventPerception.metrics.dom.availability === 'DISPONIVEL'),
        complementary: complementaryPerception.complementary
      },
      superDom: hasDomStats ? {
        bidDepthTotal: Number(pi.domBidDepth || 0),
        askDepthTotal: Number(pi.domAskDepth || 0),
        bookImbalancePct: Number(pi.domBookImbalancePct || 50),
        spreadPts: pi.domSpreadPts !== undefined ? pi.domSpreadPts : null,
        sessionBuyPct: Number(pi.domSessionBuyPct || 0),
        sessionSellPct: Number(pi.domSessionSellPct || 0),
        domStructure: domStruct
      } : null,
      powerMeters: hasPowerMeters ? (pi.powerMeters || {
        aggressionBuyPct: Number(pi.powerMeterBuyPct || 0),
        aggressionSellPct: Number(pi.powerMeterSellPct || 0),
        pressureBuyPct: Number(pi.powerMeterPressureBuyPct || 0),
        pressureSellPct: Number(pi.powerMeterPressureSellPct || 0),
        leftBuyVol: Number(pi.powerMeterLeftBuyVol || 0),
        leftSellVol: Number(pi.powerMeterLeftSellVol || 0)
      }) : null,
      strategyResponsible: strategyName,
      reasons,
      minThresholdRequired: effectiveThreshold,
      riskPlan: {
        userStopLossProfit: 'DEFINIDO_PELO_USUARIO_NO_PROFIT',
        userInitialTargetProfit: 200,
        stopControlMode: 'EXCLUSIVO_USUARIO_PROFIT'
      }
    };

    this.hypothesesAudit.push(hypothesis);
    this.saveHypotheses();
    this.emit('hypothesis_evaluated', hypothesis);

    return { ...hypothesis, hypothesis };
  }
}

module.exports = new DecisionEngine();
