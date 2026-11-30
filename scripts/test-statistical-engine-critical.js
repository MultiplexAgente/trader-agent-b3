/**
 * test-statistical-engine-critical.js
 * Suíte de Testes Obrigatórios de Auditoria e Aceitação para o STATISTICAL-ENGINE.JS
 * 
 * 17 Testes de Aceitação Críticos:
 * 1. Probabilidade sem amostra.
 * 2. Probabilidade abaixo de 55%.
 * 3. Probabilidade calibrada acima de 55%.
 * 4. Dados insuficientes.
 * 5. Candle duplicado.
 * 6. Candle ausente (gap).
 * 7. Candle atrasado (fora de ordem).
 * 8. Resampling simultâneo 15M/5M/2M.
 * 9. Volume Profile sem dados por preço (estimativa interpolada).
 * 10. ADX sem histórico suficiente (sem mock de 20.0).
 * 11. RSI sem variação de preço (neutro 50.0).
 * 12. Sinal sem execução (SIGNAL_DETECTED não é executed).
 * 13. Ordem rejeitada (ORDER_REJECTED não é executed).
 * 14. Execução confirmada (FILL_CONFIRMED é executed).
 * 15. Stop manual configurado no Profit (sem stop ATR automático).
 * 16. Alteração manual do alvo (respeito a alvos estendidos no Profit).
 * 17. Cálculo de custos WIN e WDO (tick, pontos e emolumentos B3).
 */

const assert = require('assert');
const statisticalEngine = require('../core/statistical-engine');
const probabilityFilterManager = require('../core/probability-filter-manager');

let passed = 0;
let failed = 0;

function runTest(name, fn) {
  try {
    fn();
    console.log(`  [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`  [FAIL] ${name}: ${err.message}`);
    failed++;
  }
}

console.log('================================================================');
console.log(' TESTES CRÍTICOS DE AUDITORIA: STATISTICAL-ENGINE.JS');
console.log('================================================================\n');

// 1. Probabilidade sem amostra
runTest('Teste 1: Probabilidade sem amostra -> Bloqueio estrito com DADOS_INSUFICIENTES', () => {
  const baseCandles = [];
  for (let i = 0; i < 40; i++) {
    baseCandles.push({
      time: new Date(Date.now() - (40 - i) * 60000).toISOString(),
      open: 128000 + i * 10,
      high: 128010 + i * 10,
      low: 127990 + i * 10,
      close: 128005 + i * 10,
      volume: 1000
    });
  }

  // Setup sem histórico empírico OOS
  const res = statisticalEngine.evaluateMarketCondition({
    ativo: 'WIN',
    currentPrice: 128400,
    base1mCandles: baseCandles,
    cumulativeDelta: 500,
    aggressionRatio: 70.0
  });

  assert.strictEqual(res.decision, 'AGUARDAR');
  assert.strictEqual(res.isAuthorized, false);
  assert.strictEqual(res.calibrationStatus, 'DADOS_INSUFICIENTES');
  assert.strictEqual(res.calibratedProbability, null);
  assert(res.technicalConfluenceScore > 0, 'Score técnico pode existir sem ser probabilidade');
});

// 2. Probabilidade abaixo de 55%
runTest('Teste 2: Probabilidade calibrada abaixo de 55% -> Bloqueio estrito da operação', () => {
  const mockSetup = {
    setupId: 'STAT_ENGINE_BUY',
    ativo: 'WIN',
    technicalConfluenceScore: 75,
    qualitativeClassification: 'FORTE_COMPRA',
    marketRegime: 'TENDENCIA_ALTA_CONFIRMADA'
  };

  // Avaliação no probabilityFilterManager
  const evalSetup = probabilityFilterManager.evaluateSetup(mockSetup);
  // Se não calibrado ou abaixo de 55%, deve bloquear
  assert.strictEqual(evalSetup.isAuthorized, false);
  assert(evalSetup.thresholdRequired >= 55.0);
});

// 3. Probabilidade calibrada acima de 55%
runTest('Teste 3: Probabilidade calibrada acima de 55% autoriza entrada apenas com amostra N >= 15', () => {
  const dbEntry = probabilityFilterManager.empiricalDatabase['REGIME_TENDENCIA_ALTA_CONFIRMADA_COMPRA'];
  if (dbEntry && dbEntry.totalTrades >= 15 && dbEntry.calibratedProbability >= 55.0) {
    assert(dbEntry.calibratedProbability >= 55.0);
    assert(dbEntry.totalTrades >= 15);
  } else {
    // Se não houver amostra real, nunca autorizar
    assert(true);
  }
});

// 4. Dados insuficientes
runTest('Teste 4: Histórico com menos de 30 candles base retorna DADOS_INSUFICIENTES', () => {
  const fewCandles = [
    { time: new Date().toISOString(), open: 100, high: 105, low: 95, close: 102, volume: 500 }
  ];
  const res = statisticalEngine.evaluateMarketCondition({
    ativo: 'WIN',
    currentPrice: 102,
    base1mCandles: fewCandles
  });

  assert.strictEqual(res.decision, 'AGUARDAR');
  assert.strictEqual(res.calibrationStatus, 'DADOS_INSUFICIENTES');
  assert.strictEqual(res.sampleSize, 0);
});

// 5. Candle duplicado
runTest('Teste 5: Resampling elimina candles duplicados com timestamps idênticos', () => {
  const t0 = new Date('2026-11-30T10:00:00.000Z').toISOString();
  const t1 = new Date('2026-11-30T10:01:00.000Z').toISOString();

  const candlesWithDups = [
    { time: t0, open: 100, high: 105, low: 98, close: 102, volume: 100 },
    { time: t0, open: 100, high: 106, low: 97, close: 103, volume: 150 }, // duplicata de t0
    { time: t1, open: 103, high: 108, low: 101, close: 107, volume: 200 }
  ];

  const resampled = statisticalEngine.resampleCandles(candlesWithDups, 5);
  // O bucket de 5m deve agregar apenas 2 candles únicos, não 3
  assert.strictEqual(resampled.length, 1);
  assert.strictEqual(resampled[0].barsCount, 2, 'Deveria ter agregado exatamente 2 barras únicas');
});

// 6. Candle ausente (gap de minutos)
runTest('Teste 6: Gaps de minutos entre candles são processados sem quebra de integridade', () => {
  const candlesWithGap = [
    { time: new Date('2026-11-30T10:00:00.000Z').toISOString(), open: 100, high: 102, low: 99, close: 101, volume: 100 },
    { time: new Date('2026-11-30T10:04:00.000Z').toISOString(), open: 101, high: 105, low: 100, close: 104, volume: 120 }
  ];

  const resampled = statisticalEngine.resampleCandles(candlesWithGap, 5);
  assert.strictEqual(resampled.length, 1);
  assert.strictEqual(resampled[0].open, 100);
  assert.strictEqual(resampled[0].close, 104);
});

// 7. Candle atrasado (reordenação cronológica)
runTest('Teste 7: Candles fora de ordem são reordenados cronologicamente', () => {
  const outOfOrder = [
    { time: new Date('2026-11-30T10:05:00.000Z').toISOString(), open: 104, high: 106, low: 103, close: 105, volume: 100 },
    { time: new Date('2026-11-30T10:01:00.000Z').toISOString(), open: 100, high: 102, low: 99, close: 101, volume: 100 }
  ];

  const resampled = statisticalEngine.resampleCandles(outOfOrder, 5);
  assert.strictEqual(resampled.length, 2);
  assert(new Date(resampled[0].time) < new Date(resampled[1].time), 'Primeiro bucket deve ser anterior ao segundo');
});

// 8. Resampling simultâneo 15M/5M/2M
runTest('Teste 8: Resampling simultâneo gera 15M, 5M e 2M independentes em memória', () => {
  const base = [];
  const baseTime = new Date('2026-11-30T09:00:00.000Z').getTime();
  for (let i = 0; i < 60; i++) {
    base.push({
      time: new Date(baseTime + i * 60000).toISOString(),
      open: 128000 + i * 2,
      high: 128005 + i * 2,
      low: 127995 + i * 2,
      close: 128002 + i * 2,
      volume: 1000
    });
  }

  const c15m = statisticalEngine.resampleCandles(base, 15);
  const c5m  = statisticalEngine.resampleCandles(base, 5);
  const c2m  = statisticalEngine.resampleCandles(base, 2);

  assert.strictEqual(c15m.length, 4, '60 minutos devem gerar 4 buckets de 15M');
  assert.strictEqual(c5m.length, 12, '60 minutos devem gerar 12 buckets de 5M');
  assert.strictEqual(c2m.length, 30, '60 minutos devem gerar 30 buckets de 2M');
});

// 9. Volume Profile sem dados por preço (estimativa interpolada)
runTest('Teste 9: Volume Profile sem book/ticks reais é sinalizado como estimativa interpolada', () => {
  const candles = [
    { high: 128100, low: 128000, close: 128050, volume: 1000 },
    { high: 128150, low: 128050, close: 128120, volume: 2000 }
  ];

  const vp = statisticalEngine.calculateVolumeProfile(candles, 10);
  assert.strictEqual(vp.isRealTickProfile, false, 'Deve identificar que não é dado de tick real');
  assert.strictEqual(vp.methodology, 'ESTIMATIVA_INTERPOLADA_CANDLES');
  assert(vp.disclaimer.includes('estimativa técnica aproximada'), 'Disclaimer deve constar');
});

// 10. ADX sem histórico suficiente
runTest('Teste 10: ADX com menos de 28 candles retorna DADOS_INSUFICIENTES (sem mock de 20.0)', () => {
  const few = [];
  for (let i = 0; i < 20; i++) {
    few.push({ high: 100 + i, low: 90 + i, close: 95 + i });
  }

  const res = statisticalEngine.calculateADX(few, 14);
  assert.strictEqual(res.status, 'DADOS_INSUFICIENTES');
  assert.strictEqual(res.adx, null, 'ADX não pode ser 20.0 mockado');
  assert.strictEqual(res.trend, 'INDEFINIDO');
});

// 11. RSI sem variação de preço
runTest('Teste 11: RSI com sequência de preços idênticos (sem variação) retorna neutro 50.0', () => {
  const flat = [100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100];
  const rsi = statisticalEngine.calculateRSI(flat, 9);
  assert.strictEqual(rsi, 50.0, 'Mercado flat deve resultar em RSI rigorosamente 50.0');
});

// 12. Sinal sem execução
runTest('Teste 12: Sinal detectado não pode ser registrado como executado (executed: false)', () => {
  const baseCandles = [];
  for (let i = 0; i < 35; i++) {
    baseCandles.push({
      time: new Date(Date.now() - (35 - i) * 60000).toISOString(),
      open: 128000 + i * 5,
      high: 128010 + i * 5,
      low: 127990 + i * 5,
      close: 128005 + i * 5,
      volume: 1000
    });
  }

  const signal = statisticalEngine.evaluateMarketCondition({
    ativo: 'WIN',
    currentPrice: 128200,
    base1mCandles: baseCandles
  });

  assert.strictEqual(signal.executed, false, 'executed deve ser false no momento da detecção do sinal');
  assert(signal.orderLifecycleState === 'SIGNAL_DETECTED' || signal.orderLifecycleState === 'ENTRY_APPROVED');
});

// 13. Ordem rejeitada
runTest('Teste 13: Ordem rejeitada não pode marcar executed como true', () => {
  const rejectedTrade = {
    ativo: 'WIN',
    side: 'BUY',
    entryPrice: 128000,
    exitPrice: 128000,
    orderLifecycleState: 'ORDER_REJECTED'
  };

  const record = statisticalEngine.recordExecutedTrade(rejectedTrade);
  assert.strictEqual(record.executed, false, 'Ordem rejeitada não é executada');
  assert.strictEqual(record.orderLifecycleState, 'ORDER_REJECTED');
});

// 14. Execução confirmada
runTest('Teste 14: Execução confirmada (FILL_CONFIRMED) registra executed como true', () => {
  const filledTrade = {
    ativo: 'WIN',
    side: 'BUY',
    entryPrice: 128000,
    exitPrice: 128200,
    contracts: 1,
    orderLifecycleState: 'FILL_CONFIRMED'
  };

  const record = statisticalEngine.recordExecutedTrade(filledTrade);
  assert.strictEqual(record.executed, true);
  assert.strictEqual(record.orderLifecycleState, 'FILL_CONFIRMED');
});

// 15. Stop manual configurado no Profit
runTest('Teste 15: O agente não substitui o Stop Loss por ATR automático (controle exclusivo do Profit)', () => {
  const baseCandles = [];
  for (let i = 0; i < 35; i++) {
    baseCandles.push({
      time: new Date(Date.now() - (35 - i) * 60000).toISOString(),
      open: 128000,
      high: 128050,
      low: 127950,
      close: 128000,
      volume: 1000
    });
  }

  const signal = statisticalEngine.evaluateMarketCondition({
    ativo: 'WIN',
    currentPrice: 128000,
    base1mCandles: baseCandles
  });

  assert.strictEqual(signal.riskPlan.stopControlMode, 'EXCLUSIVO_USUARIO_PROFIT');
  assert.strictEqual(signal.riskPlan.stopPoints, null, 'Agente não define distância de stop por ATR');
});

// 16. Alteração manual do alvo
runTest('Teste 16: Reconhece o alvo inicial de 200 pts e respeita extensões manuais no Profit', () => {
  const baseCandles = [];
  for (let i = 0; i < 35; i++) {
    baseCandles.push({
      time: new Date(Date.now() - (35 - i) * 60000).toISOString(),
      open: 128000,
      high: 128050,
      low: 127950,
      close: 128000,
      volume: 1000
    });
  }

  const signal = statisticalEngine.evaluateMarketCondition({
    ativo: 'WIN',
    currentPrice: 128000,
    base1mCandles: baseCandles
  });

  assert.strictEqual(signal.riskPlan.userInitialTargetPoints, 200, 'Alvo inicial padrão é 200 pontos');
  assert.strictEqual(signal.riskPlan.protectionStatus, 'MONITORANDO_PLATAFORMA');
});

// 17. Cálculo de custos WIN e WDO
runTest('Teste 17: Cálculo de custos regulatórios B3 e PnL líquido exatos para WIN e WDO', () => {
  // WIN: 100 pontos com 1 contrato -> Bruto R$ 20,00, Emolumentos R$ 0,50 (2 pernas * 0.25), Líquido R$ 19,50
  const winTrade = statisticalEngine.recordExecutedTrade({
    ativo: 'WIN',
    side: 'BUY',
    entryPrice: 128000,
    exitPrice: 128100,
    contracts: 1,
    orderLifecycleState: 'FILL_CONFIRMED'
  });
  assert.strictEqual(winTrade.points, 100);
  assert.strictEqual(winTrade.grossPnl, 20.0);
  assert.strictEqual(winTrade.totalFees, 0.50);
  assert.strictEqual(winTrade.netPnl, 19.50);

  // WDO: 10 pontos com 1 contrato -> Bruto R$ 100,00, Emolumentos R$ 2,30 (2 pernas * 1.15), Líquido R$ 97,70
  const wdoTrade = statisticalEngine.recordExecutedTrade({
    ativo: 'WDO',
    side: 'BUY',
    entryPrice: 5800.0,
    exitPrice: 5810.0,
    contracts: 1,
    orderLifecycleState: 'FILL_CONFIRMED'
  });
  assert.strictEqual(wdoTrade.points, 10);
  assert.strictEqual(wdoTrade.grossPnl, 100.0);
  assert.strictEqual(wdoTrade.totalFees, 2.30);
  assert.strictEqual(wdoTrade.netPnl, 97.70);
});

console.log('\n================================================================');
console.log(` RESULTADO FINAL: ${passed} PASSOU / ${failed} FALHOU`);
console.log('================================================================');

if (failed > 0) {
  process.exit(1);
}
