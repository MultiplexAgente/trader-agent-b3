/**
 * test-institutional-grade-suite.js
 * Suíte Institucional Completa: Testes Unitários, de Integração e de Injeção de Falhas (Chaos/DR)
 *
 * Cobre os pilares A a H:
 * 1. OMS: Máquina de estados, execuções parciais (avgPx ponderado), TCA (Implementation Shortfall) e rejeição de transições ilegais.
 * 2. Vigilância Pré-Trade & Anomalias: Fat-finger, túnel de oscilação B3, rate-limit anti-runaway, flip-flop e idempotência.
 * 3. EMS: Fatiamento adaptativo (MARKET_IMMEDIATE, TWAP, VWAP, POV, IMPLEMENTATION_SHORTFALL) de 1 a 100 contratos.
 * 4. Governança de IA: Treino OOS sem vazamento, Brier/ECE, Explicabilidade aditiva, Model Drift, Concept Drift (PSI) e Rollback.
 * 5. Reinforcement Learning Contextual & Barramento de Memória Compartilhada.
 * 6. Infraestrutura & Disaster Recovery: Injeção de corrupção em disco, detecção SHA-256 e auto-restauração de backup.
 * 7. Pesquisa Quantitativa: Monte Carlo reprodutível (1.000 iterações), Degradação por Regime e Stress Test Não-Linear 1->100c.
 * 8. Inteligência Intermercados: Estudo empírico WIN×WDO provando correlação variável e detecção de quebra de regime.
 * 9. Conformidade de Escopo: Conta real bloqueada em dev, regras operacionais preservadas e zero alterações em public/*.
 */

const assert = require('assert');
const path = require('path');
const { execSync } = require('child_process');

const { InstitutionalOmsEms } = require('../core/institutional-oms-ems');
const { AiGovernanceRegistry } = require('../core/ai-governance-registry');
const { InfrastructureResilience } = require('../core/infrastructure-resilience');
const quantLab = require('../core/quant-research-lab');
const intermarket = require('../core/intermarket-intelligence');
const agentLearningMemory = require('../core/agent-learning-memory');
const environmentManager = require('../core/environment-manager');
const engine = require('../core/engine');

let passed = 0;
let total = 0;

async function test(name, fn) {
  total++;
  try {
    await fn();
    console.log(`  [PASS] Teste ${total}: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  [FAIL] Teste ${total}: ${name}`);
    console.error(`         Erro: ${err.message}`);
  }
}

(async () => {
  console.log('======================================================================');
  console.log(' SUÍTE DE AUDITORIA E FALHAS — TRADER AGENT B3 INSTITUTIONAL GRADE');
  console.log('======================================================================\n');

  // 1. OMS: Ciclo completo, execuções parciais e TCA Implementation Shortfall
  await test('OMS gerencia execuções parciais, preço médio ponderado, TCA e bloqueia transições ilegais', () => {
    let clock = 1796100000000;
    const oms = new InstitutionalOmsEms({ disablePersistence: true, now: () => clock });

    const ord = oms.createOrder({
      ativo: 'WIN',
      side: 'BUY',
      quantity: 10,
      decisionPrice: 178500,
      arrivalPrice: 178505,
      strategyId: 'STRAT_WIN_BREAKOUT_VAH_VAL',
      maxApprovedContracts: 10,
      marketVolume1m: 12000
    });
    assert.strictEqual(ord.status, 'PRE_TRADE_APPROVED');
    oms.markRouted(ord.clOrdId);
    assert.strictEqual(ord.status, 'ROUTED');

    // 1º fill parcial: 3 contratos @ 178505
    clock += 400;
    oms.recordFill(ord.clOrdId, { fillQty: 3, fillPrice: 178505, latencyMs: 400 });
    assert.strictEqual(ord.status, 'PARTIALLY_FILLED');
    assert.strictEqual(ord.cumQty, 3);
    assert.strictEqual(ord.leavesQty, 7);

    // 2º fill completando lote: 7 contratos @ 178520 -> avgPx = (3*178505 + 7*178520)/10 = 178515.5
    clock += 600;
    oms.recordFill(ord.clOrdId, { fillQty: 7, fillPrice: 178520, latencyMs: 600 });
    assert.strictEqual(ord.status, 'FILLED');
    assert.strictEqual(ord.cumQty, 10);
    assert.strictEqual(ord.leavesQty, 0);
    assert.strictEqual(ord.avgFillPrice, 178515.5);
    assert.ok(ord.tca, 'Relatório TCA deve ser gerado no FILLED');
    assert.strictEqual(ord.tca.implementationShortfallPts, 15.5); // 178515.5 - 178500
    assert.strictEqual(ord.tca.b3FeesBRL, 5.0); // 10 * R$ 0.50

    oms.markClosed(ord.clOrdId, 178700, 'TAKE_PROFIT');
    assert.strictEqual(ord.status, 'CLOSED');

    // Injeção de falha: transição ilegal CLOSED -> ROUTED deve lançar erro
    assert.throws(() => oms.transition(ord.clOrdId, 'ROUTED'), /Transição OMS inválida/);
  });

  // 2. Vigilância Pré-Negociação e Injeção de Anomalias
  await test('Vigilância Pré-Trade bloqueia Fat-Finger, Túnel de Preço B3, Flip-Flop, Idempotência e Runaway Rate-Limit', () => {
    let clock = 1796105000000;
    const oms = new InstitutionalOmsEms({ disablePersistence: true, now: () => clock, maxOrdersPerMinute: 2 });

    // Fat-finger (> 100 contratos)
    const fat = oms.createOrder({ ativo: 'WIN', side: 'BUY', quantity: 150, decisionPrice: 178000, arrivalPrice: 178000, maxApprovedContracts: 150 });
    assert.strictEqual(fat.status, 'REJECTED');
    assert.ok(fat.preTradeCheck.violations.some(v => v.includes('FAT_FINGER_LOTE')));

    // Lote acima do aprovado pelo operador
    const unauth = oms.createOrder({ ativo: 'WIN', side: 'BUY', quantity: 5, decisionPrice: 178000, arrivalPrice: 178000, maxApprovedContracts: 1 });
    assert.strictEqual(unauth.status, 'REJECTED');
    assert.ok(unauth.preTradeCheck.violations.some(v => v.includes('LOTE_ACIMA_AUTORIZADO')));

    // Túnel de oscilação de preço (> 3.0% de desvio súbito)
    const tunnel = oms.createOrder({ ativo: 'WIN', side: 'BUY', quantity: 1, decisionPrice: 178000, arrivalPrice: 185000, maxApprovedContracts: 1 });
    assert.strictEqual(tunnel.status, 'REJECTED');
    assert.ok(tunnel.preTradeCheck.violations.some(v => v.includes('TUNEL_PRECO_B3')));

    // Ordem 1 legítima -> FILLED
    const o1 = oms.createOrder({ ativo: 'WIN', side: 'BUY', quantity: 1, decisionPrice: 178000, arrivalPrice: 178000, strategyId: 'S1', maxApprovedContracts: 1, idempotencyKey: 'KEY_A' });
    assert.strictEqual(o1.status, 'PRE_TRADE_APPROVED');
    oms.recordFill(o1.clOrdId, { fillQty: 1, fillPrice: 178000 });

    // Duplicata por chave determinística
    clock += 1000;
    const dup = oms.createOrder({ ativo: 'WIN', side: 'BUY', quantity: 1, decisionPrice: 178000, arrivalPrice: 178000, strategyId: 'S1', maxApprovedContracts: 1, idempotencyKey: 'KEY_A' });
    assert.strictEqual(dup.status, 'REJECTED');
    assert.ok(dup.preTradeCheck.violations.some(v => v.includes('IDEMPOTENCIA_OMS')));

    // Flip-flop anormal (reversão BUY -> SELL em 5 segundos < 120s)
    clock += 4000;
    const flip = oms.createOrder({ ativo: 'WIN', side: 'SELL', quantity: 1, decisionPrice: 177950, arrivalPrice: 177950, strategyId: 'S2', maxApprovedContracts: 1, idempotencyKey: 'KEY_B' });
    assert.strictEqual(flip.status, 'REJECTED');
    assert.ok(flip.preTradeCheck.violations.some(v => v.includes('ANOMALIA_FLIP_FLOP')));

    // Ordem 2 legítima (mesmo lado) -> atinge limite de 2 ordens/minuto -> 3ª ordem bloqueada por Runaway Rate-Limit
    const o2 = oms.createOrder({ ativo: 'WIN', side: 'BUY', quantity: 1, decisionPrice: 178050, arrivalPrice: 178050, strategyId: 'S2', maxApprovedContracts: 1, idempotencyKey: 'KEY_C' });
    assert.strictEqual(o2.status, 'PRE_TRADE_APPROVED');
    clock += 2000;
    const runaway = oms.createOrder({ ativo: 'WIN', side: 'BUY', quantity: 1, decisionPrice: 178100, arrivalPrice: 178100, strategyId: 'S3', maxApprovedContracts: 1, idempotencyKey: 'KEY_D' });
    assert.strictEqual(runaway.status, 'REJECTED');
    assert.ok(runaway.preTradeCheck.violations.some(v => v.includes('TAXA_ORDENS_MINUTO_EXCEDIDA')));
  });

  // 3. EMS: Algoritmos institucionais de fatiamento 1 a 100 contratos
  await test('EMS agenda MARKET_IMMEDIATE, TWAP, VWAP, POV e IMPLEMENTATION_SHORTFALL preservando soma exata do lote', () => {
    const oms = new InstitutionalOmsEms({ disablePersistence: true });
    const p1 = oms.buildExecutionSchedule({ ativo: 'WIN', side: 'BUY', quantity: 1, marketVolume1m: 10000 });
    assert.strictEqual(p1.algorithm, 'MARKET_IMMEDIATE');
    assert.strictEqual(p1.slices.length, 1);

    const pTwap = oms.buildExecutionSchedule({ ativo: 'WIN', side: 'BUY', quantity: 15, marketVolume1m: 12000, volatilityRegime: 'NORMAL' });
    assert.strictEqual(pTwap.algorithm, 'TWAP');
    assert.strictEqual(pTwap.slices.reduce((s, x) => s + x.qty, 0), 15);

    const pVwap = oms.buildExecutionSchedule({ ativo: 'WIN', side: 'BUY', quantity: 40, marketVolume1m: 15000, volatilityRegime: 'NORMAL' });
    assert.strictEqual(pVwap.algorithm, 'VWAP');
    assert.strictEqual(pVwap.slices.reduce((s, x) => s + x.qty, 0), 40);

    const pPov = oms.buildExecutionSchedule({ ativo: 'WIN', side: 'BUY', quantity: 60, marketVolume1m: 2000, volatilityRegime: 'NORMAL' });
    assert.strictEqual(pPov.algorithm, 'POV');
    assert.strictEqual(pPov.slices.reduce((s, x) => s + x.qty, 0), 60);

    const pIs = oms.buildExecutionSchedule({ ativo: 'WIN', side: 'SELL', quantity: 100, marketVolume1m: 10000, volatilityRegime: 'ALTA_VOLATILIDADE' });
    assert.strictEqual(pIs.algorithm, 'IMPLEMENTATION_SHORTFALL');
    assert.strictEqual(pIs.slices.reduce((s, x) => s + x.qty, 0), 100);
    assert.ok(pIs.slices[0].qty > pIs.slices[pIs.slices.length - 1].qty, 'IS deve ser front-loaded para mitigar risco de deriva');
  });

  // 4. Governança de IA: Treino OOS, Explicabilidade, Model Drift, Concept Drift e Rollback
  await test('Governança de IA valida Brier/ECE OOS, gera explicabilidade aditiva, detecta Drift e executa Rollback', () => {
    const gov = new AiGovernanceRegistry({ disablePersistence: true });

    // Constrói dataset determinístico separável cronologicamente (80 amostras)
    const ds = [];
    for (let i = 0; i < 80; i++) {
      const strong = (i % 2 === 0);
      ds.push({
        timestamp: 1790000000000 + i * 300000,
        label: strong ? 1 : 0,
        features: {
          vwapDistNorm: strong ? 1.2 : -1.1,
          emaSpreadNorm: strong ? 0.9 : -0.8,
          rsiDirectional: strong ? 0.6 : -0.6,
          raviStrength: strong ? 0.35 : 0.05,
          flowAlignment: strong ? 0.8 : -0.7
        }
      });
    }

    const v1 = gov.trainCalibratedLogisticModel({ modelFamily: 'TEST_FAM', versionTag: 'TEST_FAM-v1.0.0', dataset: ds });
    assert.strictEqual(v1.success, true);
    assert.strictEqual(v1.status, 'VALIDATED');
    assert.ok(v1.oosMetrics.brierScore < 0.15);
    assert.strictEqual(gov.promoteModel('TEST_FAM-v1.0.0').success, true);

    // Explicabilidade aditiva
    const pred = gov.predictWithExplanation('TEST_FAM', { vwapDistNorm: 1.3, emaSpreadNorm: 1.0, rsiDirectional: 0.5, raviStrength: 0.4, flowAlignment: 0.9 });
    assert.strictEqual(pred.available, true);
    assert.ok(pred.calibratedProbabilityPct > 65);
    assert.strictEqual(pred.explanation.allFeatureAttributions.length, 5);

    // Promove v1.1.0 e injeta Model Drift severo (20 erros de alta confiança) -> executa Rollback para v1.0.0
    const v11 = gov.trainCalibratedLogisticModel({ modelFamily: 'TEST_FAM', versionTag: 'TEST_FAM-v1.1.0', dataset: ds });
    assert.strictEqual(gov.promoteModel(v11.versionId).success, true);

    let lastDrift = null;
    for (let k = 0; k < 18; k++) {
      lastDrift = gov.recordPredictionOutcome('TEST_FAM', 85.0, false);
    }
    assert.strictEqual(lastDrift.driftDetected, true);
    assert.strictEqual(lastDrift.status, 'MODEL_DRIFT_DETECTADO');

    const rb = gov.rollbackModel('TEST_FAM', 'Brier degradado em produção');
    assert.strictEqual(rb.success, true);
    assert.strictEqual(rb.activeVersion, 'TEST_FAM-v1.0.0');

    // Concept Drift (PSI + Page-Hinkley)
    const refSeries = Array.from({ length: 60 }, (_, i) => Math.sin(i) * 10 + 100);
    const shockedSeries = Array.from({ length: 60 }, (_, i) => Math.sin(i) * 45 + 220);
    const cDrift = gov.detectConceptDrift(refSeries, shockedSeries);
    assert.strictEqual(cDrift.driftDetected, true);
    assert.ok(cDrift.psi >= 0.25);
  });

  // 5. Reinforcement Learning Contextual & Memória Compartilhada
  await test('Política RL aprende R-múltiplos, veta estados de expectativa negativa e compartilha contexto', () => {
    for (let i = 0; i < 12; i++) {
      agentLearningMemory.updateRlPolicy({
        ativo: 'WIN',
        strategyId: 'STRAT_TEST_BAD_SLICE',
        regime: 'CONSOLIDACAO_TESTE',
        side: 'BUY',
        volRange: 'ATR_ALTO',
        action: 'EXECUTE',
        rewardR: -1.0
      });
    }
    const evalBad = agentLearningMemory.evaluateRlAction({
      ativo: 'WIN',
      strategyId: 'STRAT_TEST_BAD_SLICE',
      regime: 'CONSOLIDACAO_TESTE',
      side: 'BUY',
      volRange: 'ATR_ALTO'
    });
    assert.strictEqual(evalBad.vetoEntry, true);
    assert.strictEqual(evalBad.recommendedAction, 'ABSTAIN');
    delete agentLearningMemory.state.rlPolicy.states['WIN|STRAT_TEST_BAD_SLICE|CONSOLIDACAO_TESTE|BUY|ATR_ALTO'];

    agentLearningMemory.publishSharedContext('intermarket', { regime: 'INVERSAO_CLASSICA_RISK_ON' });
    assert.strictEqual(agentLearningMemory.getSharedContext().intermarket.regime, 'INVERSAO_CLASSICA_RISK_ON');
  });

  // 6. Infraestrutura Resiliente & Disaster Recovery (Injeção de Corrupção em Disco)
  await test('Infraestrutura detecta JSON truncado/corrompido via SHA-256 e restaura backup íntegro automaticamente', () => {
    const res = new InfrastructureResilience();
    const drill = res.runContinuityDrill();
    res.stopMonitors();
    assert.strictEqual(drill.passed, true);
    assert.strictEqual(drill.recoveredStatus, 'RECUPERADO_DE_BACKUP');
    assert.strictEqual(drill.restoredVersion, 2);
  });

  // 7. Pesquisa Quantitativa: Monte Carlo determinístico e Escala Não-Linear 1->100c
  await test('Quant Lab executa Monte Carlo reprodutível e comprova degradação não-linear de 1 a 100 contratos', () => {
    const trades = require('../data/trades-history.json');
    const mc1 = quantLab.runMonteCarloSimulation(trades, { iterations: 500, seed: 42 });
    const mc2 = quantLab.runMonteCarloSimulation(trades, { iterations: 500, seed: 42 });
    assert.strictEqual(mc1.status, 'OK');
    assert.strictEqual(mc1.netPnlDistributionBRL.p50, mc2.netPnlDistributionBRL.p50, 'Monte Carlo com mesma semente deve ser 100% reprodutível');

    const scale = quantLab.runScaleCapacityStressTest(trades, 'WIN', 3000);
    assert.strictEqual(scale.linearMultiplicationUsed, false);
    const t1 = scale.tiers.find(t => t.targetContracts === 1);
    const t100 = scale.tiers.find(t => t.targetContracts === 100);
    assert.ok(t100.netExpectancyPerContractBRL < t1.netExpectancyPerContractBRL, 'Expectativa por contrato em 100c deve ser menor devido ao impacto de mercado e POV');
    assert.ok(t100.partialFillRatePct > 0, 'Em barras de 3.000 contratos, lote de 100c (POV 3.3%) deve sofrer fills parciais');
  });

  // 8. Inteligência Intermercados: Estudo empírico WIN×WDO + detecção de quebra de correlação
  await test('Intermarket Intelligence comprova correlação variável WIN×WDO e detecta quebra estrutural', () => {
    const study = intermarket.runHistoricalIntermarketStudy();
    assert.strictEqual(study.status, 'OK');
    assert.ok(study.negativeCorrelationWindows > 0 && study.neutralCorrelationWindows > 0, 'Deve identificar janelas negativas e neutras reais');

    // Simula quebra abrupta: 50 barras inversas seguidas de 15 barras positivamente acopladas
    const winBars = [];
    const wdoBars = [];
    let wPx = 178000, dPx = 5800;
    for (let i = 0; i < 66; i++) {
      const ts = 1796000000000 + i * 60000;
      const step = (i % 2 === 0 ? 1 : -1) * (10 + (i % 5) * 5);
      wPx += step;
      dPx += (i < 50 ? -step * 0.05 : step * 0.08);
      winBars.push({ minuteStart: ts, close: wPx });
      wdoBars.push({ minuteStart: ts, close: dPx });
    }
    const dyn = intermarket.analyzeWinWdoDynamics(winBars, wdoBars);
    assert.strictEqual(dyn.assumedFixedCorrelation, false);
    assert.strictEqual(dyn.regime, 'QUEBRA_ESTRUTURAL_CORRELACAO');
  });

  // 9. Preservação das regras operacionais, trava de conta real em dev e ZERO mudanças em public/*
  await test('Conta real desabilitada em dev, regras operacionais preservadas e zero alterações na interface (public/*)', () => {
    environmentManager.setRealAccountDevLock(true, 'USUARIO');
    environmentManager.setEnvironment('SIMULATION', 'USUARIO');
    environmentManager.setApprovedContracts(1, 'USUARIO');
    engine.setMode('SIMULATION', 'USUARIO');
    engine.setContracts(1);

    const state = engine.getState();
    assert.strictEqual(state.contracts, 1);
    assert.strictEqual(state.stopControlMode, 'EXCLUSIVO_USUARIO_PROFIT');
    assert.strictEqual(state.userStopConfig.defaultGainPts, 200);
    assert.strictEqual(state.riskStats.cooldown.minIntervalSeconds, 120);
    assert.ok(state.institutionalGrade.omsEms);
    assert.ok(state.institutionalGrade.aiGovernance);
    assert.ok(state.institutionalGrade.intermarket);
    assert.ok(state.institutionalGrade.observability);

    const diffPublic = execSync('git status --porcelain public', { cwd: path.join(__dirname, '..') }).toString().trim();
    assert.strictEqual(diffPublic, '', `Violação de escopo visual em public/*: ${diffPublic}`);
  });

  console.log('\n======================================================================');
  console.log(` RESULTADO INSTITUCIONAL: ${passed}/${total} TESTES APROVADOS (${((passed / total) * 100).toFixed(1)}%)`);
  console.log('======================================================================');
  if (passed !== total) process.exit(1);
})();
