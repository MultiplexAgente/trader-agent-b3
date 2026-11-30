/**
 * test-phase1-premium-agent.js
 * 
 * Bateria de testes automatizados da FASE 1 do Agente Trader B3 Premium.
 * Valida:
 * 1. Replay de candles reais sem Math.random()
 * 2. Registro formal de Hipótese Operacional pré-entrada (core/decision-engine.js)
 * 3. Persistência de hipóteses em data/decision-hypotheses.json
 * 4. CapacityScaler: retenção em 1 contrato e bloqueio de escala quando critérios não cumpridos
 * 5. CapacityScaler: modelo de impacto de mercado e degradação de edge até 100 contratos
 * 6. SafetyWatchdog: idempotência de ordens bloqueando duplicatas em janela de 5000ms
 * 7. SafetyWatchdog: reconciliação de posição detectando divergência com Toro Trader
 * 8. SafetyWatchdog: Circuit Breaker por perda máxima diária (-R$ 300) e perdas consecutivas
 * 9. Preservação do Stop Loss sob controle exclusivo do usuário no Profit (200 pts fixo)
 * 10. Limiar estrito de 55.0% de probabilidade calibrada para autorização de trades
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const capacityScaler = require('../core/capacity-scaler');
const decisionEngine = require('../core/decision-engine');
const safetyWatchdog = require('../core/safety-watchdog');
const engine = require('../core/engine');

let passedTests = 0;
let totalTests = 0;

function runTest(name, fn) {
  totalTests++;
  try {
    fn();
    console.log(`  [PASS] Test ${totalTests}: ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`  [FAIL] Test ${totalTests}: ${name}`);
    console.error(`         Error: ${err.message}`);
  }
}

console.log('================================================================');
console.log('INICIANDO AUDITORIA E TESTES - FASE 1: AGENTE PREMIUM B3');
console.log('================================================================\n');

// -------------------------------------------------------------
// TESTE 1: Replay de candles reais sem Math.random() no engine
// -------------------------------------------------------------
runTest('Engine executa sequential real candle playback sem Math.random()', () => {
  const engineSource = fs.readFileSync(path.join(__dirname, '../core/engine.js'), 'utf8');
  assert.strictEqual(engineSource.includes('Math.random()'), false, 'core/engine.js contem chamadas a Math.random()!');
  
  // Testar inicialização do engine
  engine.init({ asset: 'WIN$' });
  const status = engine.getStatus();
  assert.ok(status.realCandlesTotal > 0, 'Replay de candles reais nao carregou o dataset');
  assert.strictEqual(status.simulacao.syntheticDataAllowed, false, 'Dados sinteticos permitidos no status');
});

// -------------------------------------------------------------
// TESTE 2: Hipótese Operacional Pré-Entrada estruturada
// -------------------------------------------------------------
runTest('DecisionEngine gera Hipótese Operacional completa antes da entrada', () => {
  const mockMarketData = {
    price: 128500,
    timeframe15m: { regime: 'TENDENCIA_ALTA', trend: 'ALTA', vwap: 128200 },
    timeframe5m: { setup: 'ROMPIMENTO_VWAP', score: 75, rsi: 58, emaAligned: true },
    timeframe2m: { trigger: 'AGRESSAO_COMPRA', delta: 850, volumeConfirmed: true },
    indicators: {
      vwap: { value: 128200, direction: 'ALTA', participation: 'FAVORAVEL' },
      ema9_21: { value: 'CRUZADA_ALTA', direction: 'ALTA', participation: 'FAVORAVEL' },
      rsi9: { value: 58.4, direction: 'NEUTRO', participation: 'NEUTRA' }
    },
    missingData: []
  };

  const evalResult = decisionEngine.evaluateOpportunity({
    asset: 'WIN$',
    direction: 'COMPRA',
    strategyId: 'VWAP_PULLBACK',
    marketData: mockMarketData,
    calibratedProbability: 0.62,
    confidenceInterval: [0.56, 0.68],
    isCalibrated: true
  });

  assert.ok(evalResult.hypothesis, 'Hipótese não foi gerada');
  const h = evalResult.hypothesis;
  assert.strictEqual(h.asset, 'WIN$');
  assert.strictEqual(h.direction, 'COMPRA');
  assert.strictEqual(h.strategyResponsible, 'VWAP_PULLBACK');
  assert.strictEqual(h.context15m.regime, 'TENDENCIA_ALTA');
  assert.strictEqual(h.signal5m.setup, 'ROMPIMENTO_VWAP');
  assert.strictEqual(h.trigger2m.trigger, 'AGRESSAO_COMPRA');
  assert.strictEqual(h.calibratedProbability, 0.62);
  assert.deepStrictEqual(h.confidenceInterval, [0.56, 0.68]);
  assert.ok(h.timestamp, 'Timestamp ausente na hipótese');
  assert.ok(Array.isArray(h.reasons), 'Reasons deve ser um array');
  assert.strictEqual(evalResult.approved, true);
});

// -------------------------------------------------------------
// TESTE 3: Persistência de Hipóteses Operacionais
// -------------------------------------------------------------
runTest('Hipóteses operacionais são persistidas no disco', () => {
  const filePath = path.join(__dirname, '../data/decision-hypotheses.json');
  assert.ok(fs.existsSync(filePath), 'data/decision-hypotheses.json não foi criado');
  const raw = fs.readFileSync(filePath, 'utf8');
  const parsed = JSON.parse(raw);
  assert.ok(Array.isArray(parsed), 'O arquivo deve conter um array de hipóteses');
  assert.ok(parsed.length > 0, 'O array de hipóteses persistidas está vazio');
});

// -------------------------------------------------------------
// TESTE 4: CapacityScaler retém 1 contrato e bloqueia escala prematura
// -------------------------------------------------------------
runTest('CapacityScaler mantém estritamente 1 contrato e bloqueia expansão sem evidência empírica', () => {
  const alloc = capacityScaler.getAllocation('WIN$');
  assert.strictEqual(alloc.contracts, 1, 'Contratos alocados devem começar em 1');
  assert.strictEqual(alloc.tier, 'TIER_1_SIMULACAO_EXPLORATORIA');

  // Tentar avaliar escala com histórico fraco
  const poorPerformance = {
    sampleSize: 30, // < 100 exigido
    winRate: 0.51,  // < 55% exigido
    profitFactor: 1.10, // < 1.50 exigido
    maxDrawdownPct: 0.18, // > 15% limite
    brierScore: 0.28, // > 0.20 limite
    fillQualityPct: 85 // < 90% exigido
  };

  const scaleCheck = capacityScaler.evaluateScaleOpportunity('WIN$', poorPerformance);
  assert.strictEqual(scaleCheck.canScale, false, 'Não deve permitir escala com métricas insuficientes');
  assert.ok(scaleCheck.rejectionReasons.length >= 5, 'Deve listar motivos objetivos de bloqueio');
});

// -------------------------------------------------------------
// TESTE 5: CapacityScaler modela impacto de mercado e degradação de edge até 100 contratos
// -------------------------------------------------------------
runTest('CapacityScaler calcula impacto não-linear e slippage até 100 contratos no WIN e WDO', () => {
  const impact1 = capacityScaler.estimateMarketImpact('WIN$', 1);
  const impact100 = capacityScaler.estimateMarketImpact('WIN$', 100);
  
  assert.ok(impact100.expectedSlippagePts > impact1.expectedSlippagePts, '100 contratos deve sofrer maior slippage');
  assert.ok(impact100.depthLevelsConsumed > 0, '100 contratos deve consumir níveis de book');
  assert.ok(impact100.squareRootImpactPts > impact1.squareRootImpactPts, 'Impacto da raiz quadrada deve crescer');

  // Degradação de expectativa matemática no WIN (200 pts de gain alvo)
  const deg1 = capacityScaler.evaluateEdgeDegradation('WIN$', 1, 200);
  const deg100 = capacityScaler.evaluateEdgeDegradation('WIN$', 100, 200);

  assert.ok(deg100.netExpectancyPts < deg1.netExpectancyPts, 'Expectativa líquida em 100 contratos deve ser menor que em 1');
  assert.ok(deg100.slippageErosionPct > deg1.slippageErosionPct, 'Erosão por slippage deve ser substancialmente maior');
});

// -------------------------------------------------------------
// TESTE 6: SafetyWatchdog - Idempotência bloqueia ordens duplicadas
// -------------------------------------------------------------
runTest('SafetyWatchdog previne ordens duplicadas na janela de 5000ms (idempotência)', () => {
  safetyWatchdog.resetDailyMetrics();
  
  const check1 = safetyWatchdog.authorizeOrder({
    orderId: 'ORD_TEST_001',
    asset: 'WIN$',
    action: 'BUY',
    quantity: 1
  });
  assert.strictEqual(check1.allowed, true, 'Primeira ordem deve ser permitida');

  // Envio imediato idêntico (duplicação acidental)
  const check2 = safetyWatchdog.authorizeOrder({
    orderId: 'ORD_TEST_001',
    asset: 'WIN$',
    action: 'BUY',
    quantity: 1
  });
  assert.strictEqual(check2.allowed, false, 'Ordem duplicada deve ser bloqueada');
  assert.strictEqual(check2.reason, 'DUPLICATE_ORDER_IDEMPOTENCY_BLOCK');
});

// -------------------------------------------------------------
// TESTE 7: SafetyWatchdog - Reconciliação de Posições
// -------------------------------------------------------------
runTest('SafetyWatchdog detecta divergência entre estado interno e Toro Trader', () => {
  safetyWatchdog.resetDailyMetrics();
  
  // Reconciliação perfeita
  const recOk = safetyWatchdog.reconcilePosition({
    internalQty: 1,
    brokerQty: 1,
    asset: 'WIN$'
  });
  assert.strictEqual(recOk.isSynchronized, true);

  // Divergência crítica (ex: órfão ou desync de plataforma)
  const recFail = safetyWatchdog.reconcilePosition({
    internalQty: 1,
    brokerQty: 0,
    asset: 'WIN$'
  });
  assert.strictEqual(recFail.isSynchronized, false);
  assert.strictEqual(recFail.circuitBreakerTripped, true);
  
  // Sistema deve estar bloqueado pelo watchdog
  const status = safetyWatchdog.getHealthStatus();
  assert.strictEqual(status.circuitBreakerActive, true);
  assert.strictEqual(status.circuitBreakerReason, 'POSITION_RECONCILIATION_DIVERGENCE');
});

// -------------------------------------------------------------
// TESTE 8: SafetyWatchdog - Circuit Breaker por Perda Máxima Diária e Consecutivas
// -------------------------------------------------------------
runTest('SafetyWatchdog desarma motor ao atingir perda máxima diária (-R$ 300) ou 3 perdas consecutivas', () => {
  safetyWatchdog.resetDailyMetrics();
  
  // Simular 3 derrotas consecutivas
  safetyWatchdog.recordTradeResult(-50);
  safetyWatchdog.recordTradeResult(-50);
  const trip3Losses = safetyWatchdog.recordTradeResult(-50);
  
  assert.strictEqual(trip3Losses.circuitBreakerTripped, true, 'Deve disparar circuit breaker com 3 perdas seguidas');
  assert.strictEqual(trip3Losses.reason, 'MAX_CONSECUTIVE_LOSSES_EXCEEDED');

  // Reset e testar limite financeiro de R$ 300
  safetyWatchdog.resetDailyMetrics();
  const tripFinLoss = safetyWatchdog.recordTradeResult(-310);
  assert.strictEqual(tripFinLoss.circuitBreakerTripped, true, 'Deve disparar circuit breaker com perda >= R$ 300');
  assert.strictEqual(tripFinLoss.reason, 'MAX_DAILY_LOSS_EXCEEDED');
});

// -------------------------------------------------------------
// TESTE 9: Preservação do Stop Loss sob controle do usuário
// -------------------------------------------------------------
runTest('Stop Loss mantido sob controle exclusivo do usuário no Profit (200 pts fixo no WIN)', () => {
  const engineSource = fs.readFileSync(path.join(__dirname, '../core/engine.js'), 'utf8');
  assert.ok(engineSource.includes("stopControlMode: 'EXCLUSIVO_USUARIO_PROFIT'"), 'Modo de controle de stop incorreto');
  assert.ok(engineSource.includes("defaultLossPts: 200"), 'Stop loss padrão do WIN deve ser 200 pts');
  
  // Verificar se o agente nunca tenta mover ou criar stop loss no profit
  const watchdogSource = fs.readFileSync(path.join(__dirname, '../core/safety-watchdog.js'), 'utf8');
  assert.ok(watchdogSource.includes("STOP_LOSS_MODIFICATION_BLOCKED"), 'Watchdog deve bloquear alteração de stop pelo agente');
});

// -------------------------------------------------------------
// TESTE 10: Limiar estrito de 55.0% de probabilidade calibrada
// -------------------------------------------------------------
runTest('Bloqueio estrito de operações quando probabilidade calibrada < 55.0% ou sem calibração', () => {
  // Caso 1: Probabilidade abaixo de 55%
  const lowProb = decisionEngine.evaluateOpportunity({
    asset: 'WIN$',
    direction: 'COMPRA',
    strategyId: 'MOMENTUM',
    marketData: {
      timeframe15m: { regime: 'TENDENCIA_ALTA' },
      timeframe5m: { setup: 'ROMPIMENTO' },
      timeframe2m: { trigger: 'AGRESSAO' },
      indicators: {},
      missingData: []
    },
    calibratedProbability: 0.54, // < 0.55
    confidenceInterval: [0.48, 0.60],
    isCalibrated: true
  });
  assert.strictEqual(lowProb.approved, false, 'Deve bloquear probabilidade < 55%');
  assert.strictEqual(lowProb.status, 'PROBABILIDADE_INSUFICIENTE');

  // Caso 2: Sem calibração estatística out-of-sample
  const uncalibrated = decisionEngine.evaluateOpportunity({
    asset: 'WIN$',
    direction: 'VENDA',
    strategyId: 'REVERSAO',
    marketData: {
      timeframe15m: { regime: 'TENDENCIA_BAIXA' },
      timeframe5m: { setup: 'TOPO_DUPLO' },
      timeframe2m: { trigger: 'AGRESSAO' },
      indicators: {},
      missingData: []
    },
    calibratedProbability: 0.65,
    isCalibrated: false
  });
  assert.strictEqual(uncalibrated.approved, false, 'Deve bloquear setup não calibrado');
  assert.strictEqual(uncalibrated.status, 'CALIBRACAO_INVALIDA');
});

console.log('\n================================================================');
console.log(`RESULTADO DA AUDITORIA: ${passedTests}/${totalTests} TESTES APROVADOS (${((passedTests/totalTests)*100).toFixed(1)}%)`);
console.log('================================================================');

if (passedTests !== totalTests) {
  process.exit(1);
}
