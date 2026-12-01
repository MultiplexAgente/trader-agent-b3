/**
 * decision-engine.js
 * Motor de Decisão e Registro de Hipótese Operacional Pré-Entrada — Agente Trader B3
 * 
 * DIRETRIZES DA MISSÃO:
 * 1. Escolha estrita entre: COMPRA, VENDA ou SEM ENTRADA.
 * 2. Registro formal e reproduzível da Hipótese Operacional ANTES de qualquer envio de ordem:
 *    - Ativo, Direção, Regime de Mercado, Contexto 15M, Sinal 5M, Confirmação 2M.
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
      platformClock = null
    } = params;

    const technicalMatrix = require('./technical-matrix');
    const statisticalEngine = require('./statistical-engine');
    const strategyManager = require('./strategy-manager');
    const probabilityFilterManager = require('./probability-filter-manager');

    // 1. Resampling e Leitura Multitemporal
    const candles15m = statisticalEngine.resampleCandles(base1mCandles, 15);
    const candles5m  = statisticalEngine.resampleCandles(base1mCandles, 5);
    const candles2m  = statisticalEngine.resampleCandles(base1mCandles, 2);

    const closes15m = candles15m.map(c => c.close);
    const closes5m  = candles5m.map(c => c.close);
    const closes2m  = candles2m.map(c => c.close);

    // 2. Mapeamento de Indicadores Utilizados e Dados Ausentes
    const indicatorsUsed = [];
    const missingData = [];
    const pi = platformIndicators || {};

    // VWAP
    const vwapData = technicalMatrix.calculateVWAP(candles5m);
    if (vwapData.status === 'OK') indicatorsUsed.push('VWAP Bands (5M)');
    else if (pi.vwap > 0) indicatorsUsed.push(`VWAP Sessão Profit/Toro (${pi.vwap})`);
    else missingData.push('VWAP (Volume ausente ou nulo)');

    // Médias Móveis
    let emaTrend15m = 'NEUTRO';
    if (closes15m.length >= 21) {
      const ema9_15 = technicalMatrix.calculateEMA(closes15m, 9);
      const ema21_15 = technicalMatrix.calculateEMA(closes15m, 21);
      emaTrend15m = ema9_15 > ema21_15 ? 'ALTA' : (ema9_15 < ema21_15 ? 'BAIXA' : 'NEUTRO');
      indicatorsUsed.push('Médias Móveis EMA9/21 (15M)');
    } else if (pi.vwap > 0 && currentPrice > 0) {
      emaTrend15m = currentPrice > pi.vwap ? 'ALTA' : (currentPrice < pi.vwap ? 'BAIXA' : 'NEUTRO');
      indicatorsUsed.push('Estrutura Direcional vs VWAP Sessão (Profit/Toro)');
    } else {
      missingData.push('Médias 15M (Histórico < 21 barras)');
    }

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

    let emaTrend2m = 'NEUTRO';
    if (closes2m.length >= 9) {
      const ema9_2 = technicalMatrix.calculateEMA(closes2m, 9);
      const ema21_2 = technicalMatrix.calculateEMA(closes2m, 21);
      emaTrend2m = ema9_2 > ema21_2 ? 'ALTA' : (ema9_2 < ema21_2 ? 'BAIXA' : 'NEUTRO');
      indicatorsUsed.push('Médias Móveis EMA9/21 (2M)');
    } else if (pi.ema9 > 0 && currentPrice > 0) {
      emaTrend2m = currentPrice >= pi.ema9 ? 'ALTA' : 'BAIXA';
      indicatorsUsed.push('Gatilho Curto Preço vs EMA9 (Profit/Toro)');
    } else {
      missingData.push('Médias 2M (Histórico < 9 barras)');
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

    // Regime 15M
    const adx15m = statisticalEngine.calculateADX(candles15m, 14);
    if (adx15m.status === 'OK') indicatorsUsed.push(`ADX 15M (${adx15m.adx} - ${adx15m.trend})`);
    else if (typeof pi.ravi === 'number' && pi.ravi > 0) indicatorsUsed.push(`Força de Tendência RAVI (${pi.ravi})`);
    else missingData.push('ADX 15M (Histórico < 28 candles)');

    let marketRegime = 'CONSOLIDACAO_LATERAL';
    if (emaTrend15m === 'ALTA' && (adx15m.trend === 'ALTA_FORTE' || (pi.ravi && pi.ravi >= 0.15))) marketRegime = 'TENDENCIA_ALTA_CONFIRMADA';
    else if (emaTrend15m === 'BAIXA' && (adx15m.trend === 'BAIXA_FORTE' || (pi.ravi && pi.ravi >= 0.15))) marketRegime = 'TENDENCIA_BAIXA_CONFIRMADA';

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

    const reasons = [];
    let isApproved = false;
    let finalDecision = 'SEM_ENTRADA';
    let status = 'BLOQUEADO';

    // Validação da Hierarquia Multitemporal
    let multitemporalDivergence = false;
    if (candidateDirection === 'COMPRA' && emaTrend2m === 'BAIXA') {
      multitemporalDivergence = true;
      reasons.push('BLOQUEIO_HIERARQUIA: 2M em fluxo vendedor divergindo da estrutura de compra do 5M.');
    } else if (candidateDirection === 'VENDA' && emaTrend2m === 'ALTA') {
      multitemporalDivergence = true;
      reasons.push('BLOQUEIO_HIERARQUIA: 2M em fluxo comprador divergindo da estrutura de venda do 5M.');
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

    if (candidateDirection === 'SEM_ENTRADA') {
      status = 'SEM_ENTRADA';
      reasons.push('Condições técnicas e operacionais insuficientes para montagem de posição.');
    } else if (multitemporalDivergence) {
      status = 'DIVERGENCIA_MULTITEMPORAL';
    } else if (microstructureVeto) {
      status = 'VETO_MICROESTRUTURA_EVENTO';
      reasons.push(microstructureVeto);
    } else if (!probEval.approved && !probEval.isAuthorized) {
      status = probEval.status || 'PROBABILIDADE_INSUFICIENTE';
      reasons.push(probEval.reason || `Probabilidade calibrada (${probEval.calibratedProbability || 'N/A'}%) não atinge limiar de ${effectiveThreshold}%.`);
    } else if (rlEvaluation && rlEvaluation.vetoEntry) {
      status = 'VETO_POLITICA_RL';
      reasons.push(`Política RL vetou entrada no estado [${rlEvaluation.stateKey}] por expectativa negativa observada (Q=${rlEvaluation.qExecute}).`);
    } else if (missingData.length >= 3) {
      status = 'DADOS_INSUFICIENTES';
      reasons.push(`Confiança degradada por excesso de dados ausentes (${missingData.join(', ')}).`);
    } else {
      isApproved = true;
      status = 'APROVADO';
      finalDecision = candidateDirection === 'COMPRA' ? 'BUY_MARKET' : 'SELL_MARKET';
      reasons.push(`Hipótese operacional validada: Confluência multitemporal (15M/5M/2M) alinhada e probabilidade calibrada de ${probEval.calibratedProbability}% >= ${effectiveThreshold}%.`);
    }

    // 6. Estruturação Formal da Hipótese Operacional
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
      context15m: { regime: marketRegime, adx: adx15m.adx || '--', trend: emaTrend15m },
      signal5m: { setup: 'MATRIZ_5M', score: technicalConfluenceScore, ema: emaTrend5m, rsi: rsi9 },
      trigger2m: { trigger: 'FLUXO_2M', flow: emaTrend2m, divergence: multitemporalDivergence },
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
