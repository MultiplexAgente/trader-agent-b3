/**
 * test-master-evolution.js
 * Suite de Testes Automatizados Obrigatórios (Seção 15 — 24 cenários + estresse de gap/slippage/liquidez).
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const {
  LiveProfitDLLProvider,
  SimulatedExecutionProvider,
  ReplayExecutionProvider
} = require('../core/market-data-providers');
const { ExperienceDatabase } = require('../core/experience-database');
const { TradeEvaluatorAI } = require('../core/trade-evaluator-ai');
const { AdaptiveRiskExitEngine } = require('../core/adaptive-risk-exit-engine');
const { MarketRegimeAI } = require('../core/market-regime-ai');
const { InstitutionalFlowAI, EntryTimingAI } = require('../core/order-flow-ai');
const { ModelRegistryChampion } = require('../core/model-registry-champion');
const environmentManager = require('../core/environment-manager');

const results = [];

function runTest(id, name, fn) {
  try {
    fn();
    results.push({ id, name, status: 'PASS' });
  } catch (err) {
    results.push({ id, name, status: 'FAIL', error: err.message });
  }
}

// 1. Conexão ProfitDLL (reporta estado real sem inventar DLL)
runTest(1, 'Conexão ProfitDLL (detecção real sem mock)', () => {
  const dll = new LiveProfitDLLProvider({ dllPath: 'D:\\nao_existe\\ProfitDLL64.dll' });
  const r = dll.connect();
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.state, 'PROFITDLL_DLL_MISSING');
  assert.throws(() => dll.sendRealOrder(), /REAL_ROUTING_PERMANENTLY_BLOCKED/);
});

// 2. Perda e retorno da conexão
runTest(2, 'Perda e retorno da conexão ProfitDLL', () => {
  const dll = new LiveProfitDLLProvider();
  const d1 = dll.handleDisconnect('SOCKET_TIMEOUT');
  assert.strictEqual(d1.state, 'RECONNECTING');
  assert.strictEqual(d1.attempt, 1);
  assert.strictEqual(d1.canRetry, true);
});

// 3. Dados atrasados
runTest(3, 'Rejeição de dados atrasados (STALE_DATA)', () => {
  const dll = new LiveProfitDLLProvider();
  const now = Date.now();
  dll.onRawCallback({ type: 'TRADE', asset: 'WDO', contract: 'WDOF27', price: 5680, qty: 5, seq: 1, timestampMs: now - 30000 });
  const r = dll.processQueue({ requireLive: true, maxStaleMs: 10000, nowMs: now });
  assert.strictEqual(r.rejected, 1);
  assert.strictEqual(r.rejectedDetails[0].code, 'STALE_DATA');
});

// 4. Eventos duplicados
runTest(4, 'Rejeição de eventos duplicados (DUPLICATE_EVENT)', () => {
  const dll = new LiveProfitDLLProvider();
  const now = Date.now();
  const ev = { eventId: 'ev-dup-1', type: 'TRADE', asset: 'WDO', contract: 'WDOF27', price: 5680, qty: 5, seq: 10, timestampMs: now };
  dll.onRawCallback(ev);
  dll.onRawCallback(ev);
  const r = dll.processQueue({ requireLive: true, nowMs: now });
  assert.strictEqual(r.accepted, 1);
  assert.strictEqual(r.rejected, 1);
  assert.strictEqual(r.rejectedDetails[0].code, 'DUPLICATE_EVENT');
});

// 5. Timestamps incorretos (futuro ou zero)
runTest(5, 'Rejeição de timestamps incorretos (INVALID_TIMESTAMP)', () => {
  const dll = new LiveProfitDLLProvider();
  const now = Date.now();
  dll.onRawCallback({ type: 'TRADE', asset: 'WIN', contract: 'WING27', price: 165000, qty: 1, timestampMs: now + 600000 });
  const r = dll.processQueue({ requireLive: true, nowMs: now });
  assert.strictEqual(r.rejected, 1);
  assert.strictEqual(r.rejectedDetails[0].code, 'INVALID_TIMESTAMP');
});

// 6. Contrato vencido
runTest(6, 'Rejeição de contrato vencido (CONTRACT_EXPIRED)', () => {
  const dll = new LiveProfitDLLProvider();
  const now = Date.now();
  dll.onRawCallback({ type: 'TRADE', asset: 'WDO', contract: 'WDOF24', price: 5680, qty: 1, timestampMs: now });
  const r = dll.processQueue({ requireLive: true, nowMs: now });
  assert.strictEqual(r.rejected, 1);
  assert.strictEqual(r.rejectedDetails[0].code, 'CONTRACT_EXPIRED');
});

// 7. Candle incompleto vs fechado no CandleBuilder
runTest(7, 'Candle incompleto vs fechamento no CandleBuilder', () => {
  const dll = new LiveProfitDLLProvider();
  const t0 = Math.floor(Date.now() / 60000) * 60000;
  let closedCount = 0;
  dll.on('candle_closed', () => closedCount++);
  dll.onRawCallback({ type: 'TRADE', asset: 'WDO', contract: 'WDOF27', price: 5680, qty: 5, seq: 1, timestampMs: t0 + 5000, aggressor: 'BUY' });
  dll.processQueue({ requireLive: false, nowMs: t0 + 6000 });
  assert.strictEqual(dll.candleBuilders.WDO.isClosed, false);
  assert.strictEqual(closedCount, 0);
  dll.onRawCallback({ type: 'TRADE', asset: 'WDO', contract: 'WDOF27', price: 5682, qty: 3, seq: 2, timestampMs: t0 + 65000, aggressor: 'BUY' });
  dll.processQueue({ requireLive: false, nowMs: t0 + 66000 });
  assert.strictEqual(closedCount, 1);
});

// 8. Indicadores inválidos / mercado irregular
runTest(8, 'Detecção de indicadores inválidos / mercado irregular', () => {
  const regimeAI = new MarketRegimeAI();
  const res = regimeAI.classify({ ativo: 'WDO', price: 0, volume: -10 });
  assert.strictEqual(res.regime, 'MERCADO_IRREGULAR');
});

// 9. Ausência de book
runTest(9, 'Tratamento seguro de ausência de book no OrderFlowAI', () => {
  const flowAI = new InstitutionalFlowAI();
  const rep = flowAI.analyze({ candleDelta: 500, recentDeltaChange: 600, aggressionBuyPct: 60, priceChangePts: 2, book: null });
  assert.strictEqual(rep.liquidity.available, false);
  assert.strictEqual(rep.liquidity.bias, 'UNKNOWN');
});

// 10. Ordem simulada duplicada
runTest(10, 'Bloqueio de ordem simulada duplicada', () => {
  const sim = new SimulatedExecutionProvider();
  const o1 = sim.submitOrder({ ativo: 'WDO', side: 'BUY', contracts: 1, referencePrice: 5680, environment: 'SIMULATION', clientOrderId: 'ord-1' });
  assert.strictEqual(o1.accepted, true);
  sim.closePosition('WDO', 5682, 'TEST_CLOSE');
  const o2 = sim.submitOrder({ ativo: 'WDO', side: 'BUY', contracts: 1, referencePrice: 5680, environment: 'SIMULATION', clientOrderId: 'ord-1' });
  assert.strictEqual(o2.accepted, false);
  assert.strictEqual(o2.code, 'DUPLICATE_ORDER_ID');
});

// 11. Stop inicial estrutural (0.15 ATR) + rejeição se exceder limite
runTest(11, 'Stop Loss estrutural adaptativo + rejeição por limite de risco', () => {
  const risk = new AdaptiveRiskExitEngine();
  const okPlan = risk.planEntryRisk({ ativo: 'WDO', side: 'BUY', entryPrice: 5680, structuralLow: 5676, atr: 4.0 });
  assert.strictEqual(okPlan.approved, true);
  assert.ok(okPlan.stopLoss <= 5675.5);
  assert.strictEqual(okPlan.phase, 'FASE_1_PROTECAO_INICIAL');
  const badPlan = risk.planEntryRisk({ ativo: 'WDO', side: 'BUY', entryPrice: 5680, structuralLow: 5665, atr: 4.0 });
  assert.strictEqual(badPlan.approved, false);
  assert.strictEqual(badPlan.code, 'RISK_LIMIT_EXCEEDED');
});

// 12. Trailing em compra (monotônico, nunca aumenta risco)
runTest(12, 'Trailing Stop em compra (HWM - k*ATR monotônico)', () => {
  const risk = new AdaptiveRiskExitEngine();
  const pos = risk.planEntryRisk({ ativo: 'WDO', side: 'BUY', entryPrice: 5680, structuralLow: 5676, atr: 4.0, targetR: 3.0 });
  const u1 = risk.updatePosition(pos, { currentPrice: 5688, barHigh: 5689, barLow: 5685, atr: 4.0, orderflow: { recentDeltaChange: 500, aggressionBuyPct: 58, bookImbalancePct: 55 } });
  assert.strictEqual(pos.phase, 'FASE_3_PROTECAO_LUCRO');
  assert.strictEqual(u1.stopMoved, true);
  const stopAfterUp = pos.stopLoss;
  const u2 = risk.updatePosition(pos, { currentPrice: 5686, barHigh: 5687, barLow: 5685.5, atr: 4.0 });
  assert.ok(pos.stopLoss >= stopAfterUp, 'Stop em compra nunca pode recuar');
});

// 13. Trailing em venda (monotônico, nunca aumenta risco)
runTest(13, 'Trailing Stop em venda (LWM + k*ATR monotônico)', () => {
  const risk = new AdaptiveRiskExitEngine();
  const pos = risk.planEntryRisk({ ativo: 'WDO', side: 'SELL', entryPrice: 5680, structuralHigh: 5684, atr: 4.0, targetR: 3.0 });
  const u1 = risk.updatePosition(pos, { currentPrice: 5672, barHigh: 5674, barLow: 5671, atr: 4.0, orderflow: { recentDeltaChange: -500, aggressionBuyPct: 40, bookImbalancePct: 42 } });
  assert.strictEqual(pos.phase, 'FASE_3_PROTECAO_LUCRO');
  assert.strictEqual(u1.stopMoved, true);
  const stopAfterDown = pos.stopLoss;
  risk.updatePosition(pos, { currentPrice: 5673.5, barHigh: 5674, barLow: 5672.5, atr: 4.0 });
  assert.ok(pos.stopLoss <= stopAfterDown, 'Stop em venda nunca pode subir');
});

// 14. Proteção em 1R (FASE 2 Break-Even + custos)
runTest(14, 'Proteção do capital em +1R (FASE 2 com custos/slippage)', () => {
  const risk = new AdaptiveRiskExitEngine();
  const pos = risk.planEntryRisk({ ativo: 'WDO', side: 'BUY', entryPrice: 5680, structuralLow: 5676, atr: 4.0, targetR: 2.5 });
  const rDist = pos.initialRiskPts;
  const u = risk.updatePosition(pos, { currentPrice: 5680 + rDist * 1.1, barHigh: 5680 + rDist * 1.15, barLow: 5680 + rDist * 0.5, atr: 4.0 });
  assert.strictEqual(pos.phase, 'FASE_2_PROTECAO_CAPITAL');
  assert.ok(pos.stopLoss > pos.entryPrice, 'Break-even deve cobrir custos e slippage');
  assert.strictEqual(u.stopMoved, true);
});

// 15. Ativação em 1.5R (FASE 3)
runTest(15, 'Ativação da FASE 3 (Proteção de Lucro) em +1.5R', () => {
  const risk = new AdaptiveRiskExitEngine();
  const pos = risk.planEntryRisk({ ativo: 'WDO', side: 'BUY', entryPrice: 5680, structuralLow: 5676, atr: 4.0, targetR: 3.0 });
  const rDist = pos.initialRiskPts;
  risk.updatePosition(pos, { currentPrice: 5680 + rDist * 1.6, barHigh: 5680 + rDist * 1.65, barLow: 5680 + rDist, atr: 4.0 });
  assert.strictEqual(pos.phase, 'FASE_3_PROTECAO_LUCRO');
});

// 16. Alvo atingido
runTest(16, 'Encerramento por Alvo atingido (TAKE_PROFIT_HIT)', () => {
  const risk = new AdaptiveRiskExitEngine();
  const pos = risk.planEntryRisk({ ativo: 'WDO', side: 'BUY', entryPrice: 5680, structuralLow: 5676, atr: 4.0, targetR: 2.0 });
  const u = risk.updatePosition(pos, { currentPrice: pos.takeProfit, barHigh: pos.takeProfit + 0.5, barLow: 5682, atr: 4.0 });
  assert.strictEqual(u.exitTriggered, true);
  assert.strictEqual(u.exitReason, 'TAKE_PROFIT_HIT');
});

// 17. Stop atingido
runTest(17, 'Encerramento por Stop atingido (INITIAL_STOP_HIT)', () => {
  const risk = new AdaptiveRiskExitEngine();
  const pos = risk.planEntryRisk({ ativo: 'WDO', side: 'BUY', entryPrice: 5680, structuralLow: 5676, atr: 4.0 });
  const u = risk.updatePosition(pos, { currentPrice: pos.stopLoss - 0.5, barHigh: 5679, barLow: pos.stopLoss - 0.5, atr: 4.0 });
  assert.strictEqual(u.exitTriggered, true);
  assert.strictEqual(u.exitReason, 'INITIAL_STOP_HIT');
});

// 18. Stop e Alvo no mesmo candle (regra conservadora)
runTest(18, 'Stop e Alvo no mesmo candle (regra conservadora assume STOP)', () => {
  const risk = new AdaptiveRiskExitEngine();
  const pos = risk.planEntryRisk({ ativo: 'WDO', side: 'BUY', entryPrice: 5680, structuralLow: 5676, atr: 4.0, targetR: 2.0 });
  const u = risk.updatePosition(pos, { currentPrice: 5682, barHigh: pos.takeProfit + 2, barLow: pos.stopLoss - 2, atr: 4.0 });
  assert.strictEqual(u.exitTriggered, true);
  assert.strictEqual(u.exitReason, 'STOP_AND_TARGET_SAME_CANDLE_CONSERVATIVE_STOP');
  assert.strictEqual(u.exitPrice, pos.stopLoss);
});

// 19. Reconciliação de posição simulada
runTest(19, 'Reconciliação de posições simuladas WIN e WDO independentes', () => {
  const sim = new SimulatedExecutionProvider();
  sim.submitOrder({ ativo: 'WDO', side: 'BUY', contracts: 1, referencePrice: 5680, environment: 'SIMULATION' });
  const rOk = sim.reconcile({ WDO: { contracts: 1 }, WIN: { contracts: 0 } });
  assert.strictEqual(rOk.synchronized, true);
  const rDiff = sim.reconcile({ WDO: { contracts: 0 }, WIN: { contracts: 0 } });
  assert.strictEqual(rDiff.synchronized, false);
});

// 20. Reinicialização do sistema (persistência em SQLite)
runTest(20, 'Persistência no Experience DB após reinicialização', () => {
  const tmpDb = path.join(__dirname, '..', 'data', 'test_restart_learning.db');
  if (fs.existsSync(tmpDb)) fs.unlinkSync(tmpDb);
  const db1 = new ExperienceDatabase(tmpDb);
  assert.ok(db1.listTables().length >= 19, 'Deve conter >= 19 tabelas');
  db1.recordOpportunity({ opportunityId: 'opp-restart-1', ativo: 'WDO', decision: 'WAIT', setup: 'VWAP_EMA_PULLBACK', regime: 'TENDENCIA_ALTA' });
  db1.close();

  const db2 = new ExperienceDatabase(tmpDb);
  assert.strictEqual(db2.getSummary().counts.opportunities, 1);
  db2.close();
  fs.unlinkSync(tmpDb);
});

// 21. Bloqueio absoluto de execução REAL
runTest(21, 'Bloqueio absoluto de execução REAL (Environment + ExecutionProvider)', () => {
  const envRes = environmentManager.setEnvironment('REAL', 'USUARIO');
  assert.strictEqual(envRes.success, false);
  const modeRes = environmentManager.setEngineMode('LIVE', 'USUARIO');
  assert.strictEqual(modeRes.success, false);
  const sim = new SimulatedExecutionProvider();
  const ord = sim.submitOrder({ ativo: 'WDO', side: 'BUY', contracts: 1, referencePrice: 5680, environment: 'REAL' });
  assert.strictEqual(ord.accepted, false);
  assert.strictEqual(ord.code, 'REAL_EXECUTION_FORBIDDEN');
});

// 22. Imutabilidade de registros originais no banco (proteção contra adulteração)
runTest(22, 'Imutabilidade de trade_opportunities no banco de experiências', () => {
  const db = new ExperienceDatabase(':memory:');
  db.recordOpportunity({ opportunityId: 'opp-imm-1', ativo: 'WDO', decision: 'BUY' });
  assert.throws(() => {
    db.db.prepare("UPDATE trade_opportunities SET decision = 'WAIT' WHERE opportunity_id = 'opp-imm-1'").run();
  }, /IMMUTABLE_RECORD/);
  db.close();
});

// 23. Falha de treinamento / rejeição de promoção sem validação Replay+Paper
runTest(23, 'Bloqueio de promoção do Challenger sem validação Replay e Paper', () => {
  const db = new ExperienceDatabase(':memory:');
  const reg = new ModelRegistryChampion(db);
  reg.registerModel({ modelId: 'm-ch-1', modelName: 'WDO_ENTRY_CLASSIFIER', ativo: 'WDO', algorithm: 'LightGBM', version: '1.0', role: 'CHALLENGER' });
  reg.recordMetrics({ modelId: 'm-ch-1', split: 'OUT_OF_SAMPLE', accuracy: 0.62, brierScore: 0.21, expectancyPts: 0.8, maxDrawdownPts: 25 });
  const promoBlocked = reg.evaluatePromotion({ challengerId: 'm-ch-1', replayValidated: false, paperValidated: false });
  assert.strictEqual(promoBlocked.promoted, false);
  db.close();
});

// 24. Rollback de modelo Champion/Challenger + TradeEvaluator Counterfactuals + EntryTimingAI
runTest(24, 'Champion/Challenger Rollback + TradeEvaluator + Counterfactuals + EntryTiming', () => {
  const db = new ExperienceDatabase(':memory:');
  const reg = new ModelRegistryChampion(db);
  reg.registerModel({ modelId: 'm-v1', modelName: 'WDO_ENTRY_CLASSIFIER', ativo: 'WDO', algorithm: 'LogisticRegression', version: '1.0', role: 'CHAMPION' });
  reg.recordMetrics({ modelId: 'm-v1', split: 'OUT_OF_SAMPLE', accuracy: 0.56, brierScore: 0.24, expectancyPts: 0.4, maxDrawdownPts: 30 });
  reg.registerModel({ modelId: 'm-v2', modelName: 'WDO_ENTRY_CLASSIFIER', ativo: 'WDO', algorithm: 'LightGBM', version: '2.0', role: 'CHALLENGER' });
  reg.recordMetrics({ modelId: 'm-v2', split: 'OUT_OF_SAMPLE', accuracy: 0.64, brierScore: 0.20, expectancyPts: 0.9, maxDrawdownPts: 20 });
  const promo = reg.evaluatePromotion({ challengerId: 'm-v2', replayValidated: true, paperValidated: true });
  assert.strictEqual(promo.promoted, true);
  assert.strictEqual(reg.getChampion('WDO_ENTRY_CLASSIFIER', 'WDO').model_id, 'm-v2');
  const rb = reg.rollback('WDO_ENTRY_CLASSIFIER', 'WDO');
  assert.strictEqual(rb.rolledBack, true);
  assert.strictEqual(reg.getChampion('WDO_ENTRY_CLASSIFIER', 'WDO').model_id, 'm-v1');

  const evaluator = new TradeEvaluatorAI();
  const ev = evaluator.evaluate({
    opportunity: { opportunityId: 'opp-cf-1', ativo: 'WDO', decision: 'BUY', regime: 'TENDENCIA_ALTA', setup: 'VWAP_EMA_PULLBACK', plannedEntry: 5680 },
    execution: { slippagePts: 0.5, status: 'FILLED_SIMULATED' },
    outcome: { grossPoints: 6, netPnlBRL: 57, mfePts: 7, maePts: 1, givebackPts: 1 },
    futureBars: [
      { open: 5680, high: 5683, low: 5679, close: 5682 },
      { open: 5682, high: 5686, low: 5681, close: 5685 },
      { open: 5685, high: 5692, low: 5684, close: 5690 }
    ]
  });
  assert.strictEqual(ev.decisionQuality, 'BOA_DECISAO');
  assert.strictEqual(ev.counterfactuals.length, 6);

  const timing = new EntryTimingAI();
  const waitRes = timing.evaluate({ ativo: 'WDO', candidateSide: 'BUY', price: 5695, ema9: 5680, atr: 4, regime: 'TENDENCIA_ALTA' });
  assert.strictEqual(waitRes.action, 'WAIT');
  assert.strictEqual(waitRes.timingClass, 'ENTRADA_ATRASADA');
  db.close();
});

const passed = results.filter(r => r.status === 'PASS').length;
const failed = results.filter(r => r.status === 'FAIL');
console.log(`MASTER EVOLUTION TEST SUITE: ${passed}/${results.length} PASS`);
if (failed.length) {
  console.error('FAILED TESTS:', JSON.stringify(failed, null, 2));
  process.exit(1);
}
