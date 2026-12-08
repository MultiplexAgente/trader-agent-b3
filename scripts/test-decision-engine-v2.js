const assert = require('assert');
const { DecisionEngineV2 } = require('../core/decision-engine-v2');

function run() {
  let passed = 0;
  const total = 6;

  // Teste 1: Data Integrity bloqueia dados ausentes (não converte em zero)
  {
    const engine = new DecisionEngineV2();
    const res = engine.evaluate({
      ativo: 'WIN',
      currentPrice: 167355,
      platformIndicators: { ema9: null, ema21: 167379, vwap: 167566 }
    });
    assert.strictEqual(res.decision, 'NO_TRADE');
    assert.ok(res.blockReasons.includes('MISSING_OR_INVALID_EMA9'));
    console.log('  [PASS] Teste 1: DATA_INTEGRITY bloqueia EMA9 ausente sem converter em zero');
    passed++;
  }

  // Teste 2: Escala explícita do RSI Estocástico (0-1)
  {
    const engine = new DecisionEngineV2();
    const res = engine.evaluate({
      ativo: 'WIN',
      currentPrice: 167355,
      platformIndicators: { ema9: 167219, ema21: 167379, vwap: 167566, stochRsi: 85 }
    });
    assert.strictEqual(res.decision, 'NO_TRADE');
    assert.ok(res.blockReasons.includes('STOCH_RSI_SCALE_MISMATCH_0_1'));
    console.log('  [PASS] Teste 2: Validação estrita de escala do RSI Estocástico (0-1)');
    passed++;
  }

  // Teste 3: Extension Filter bloqueia entrada tardia ("não perseguir preço")
  {
    const engine = new DecisionEngineV2();
    const res = engine.evaluate({
      ativo: 'WIN',
      currentPrice: 166800,
      atrPts: 150,
      cumulativeDelta: -18843,
      aggressionRatio: 40,
      platformIndicators: { ema9: 167200, ema21: 167350, vwap: 167566, stochRsi: 0.45, financialVolume: 2498000000 },
      probStats: { sampleSize_N: 50, calibratedProbability: 65, avgWinPts: 200, avgLossPts: 150 }
    });
    assert.strictEqual(res.decision, 'NO_TRADE');
    assert.ok(res.blockReasons.includes('EXTENSION_RISK'));
    console.log('  [PASS] Teste 3: EXTENSION_FILTER bloqueia venda esticada longe da EMA21');
    passed++;
  }

  // Teste 4: Expectancy Filter bloqueia UNCALIBRATED
  {
    const engine = new DecisionEngineV2();
    const res = engine.evaluate({
      ativo: 'WIN',
      currentPrice: 167320,
      atrPts: 150,
      cumulativeDelta: -18843,
      aggressionRatio: 40,
      platformIndicators: { ema9: 167280, ema21: 167350, vwap: 167566, stochRsi: 0.45, financialVolume: 2498000000 },
      probStats: { sampleSize_N: 5, calibratedProbability: 65 }
    });
    assert.strictEqual(res.decision, 'NO_TRADE');
    assert.ok(res.blockReasons.includes('EXPECTANCY_UNCALIBRATED'));
    console.log('  [PASS] Teste 4: EXPECTANCY_FILTER bloqueia amostra insuficiente (UNCALIBRATED)');
    passed++;
  }

  // Teste 5: Setup válido PULLBACK_CONTINUATION em TREND_DOWN com EV positivo
  {
    const engine = new DecisionEngineV2();
    const res = engine.evaluate({
      ativo: 'WIN',
      currentPrice: 167320,
      atrPts: 150,
      cumulativeDelta: -18843,
      aggressionRatio: 40,
      platformIndicators: { ema9: 167280, ema21: 167350, vwap: 167566, stochRsi: 0.45, financialVolume: 2498000000 },
      probStats: { sampleSize_N: 50, calibratedProbability: 62, avgWinPts: 200, avgLossPts: 150 }
    });
    assert.strictEqual(res.decision, 'SELL');
    assert.strictEqual(res.regime, 'TREND_DOWN');
    assert.strictEqual(res.setup, 'PULLBACK_CONTINUATION');
    assert.ok(res.sellScore >= 75);
    assert.ok(res.evPts > 0);
    console.log(`  [PASS] Teste 5: Setup PULLBACK_CONTINUATION aprovado (SELL_SCORE=${res.sellScore}, EV=${res.evPts} pts)`);
    passed++;
  }

  // Teste 6: Feature flag DECISION_ENGINE_V2_ENABLED inicia desligada (rollback seguro)
  {
    const engine = new DecisionEngineV2();
    assert.strictEqual(engine.isEnabled(), false);
    console.log('  [PASS] Teste 6: Feature flag DECISION_ENGINE_V2_ENABLED inicia false (rollback imediato)');
    passed++;
  }

  console.log(`\nRESULTADO V2: ${passed}/${total} TESTES APROVADOS (100.0%)`);
}

run();
