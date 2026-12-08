const assert = require('assert');
const { DecisionEngineV2 } = require('../core/decision-engine-v2');

function runAuditEdgeTests() {
  let passed = 0;
  const total = 10;

  // 1. OCR incorreto (preço NaN / 0)
  {
    const e = new DecisionEngineV2();
    const r = e.evaluate({ ativo: 'WIN', currentPrice: NaN, platformIndicators: { ema9: 167000, ema21: 167050, vwap: 167100 } });
    assert.strictEqual(r.decision, 'NO_TRADE');
    assert.ok(r.blockReasons.includes('INVALID_CURRENT_PRICE'));
    passed++;
  }

  // 2. RSI em escala inesperada (0-100 quando configurado 0-1)
  {
    const e = new DecisionEngineV2();
    const r = e.evaluate({ ativo: 'WIN', currentPrice: 167000, platformIndicators: { ema9: 167010, ema21: 167050, vwap: 167100, stochRsi: 75 } });
    assert.strictEqual(r.decision, 'NO_TRADE');
    assert.ok(r.blockReasons.includes('STOCH_RSI_SCALE_MISMATCH_0_1'));
    passed++;
  }

  // 3. VWAP ausente
  {
    const e = new DecisionEngineV2();
    const r = e.evaluate({ ativo: 'WIN', currentPrice: 167000, platformIndicators: { ema9: 167010, ema21: 167050, vwap: null, vwapDaily: null } });
    assert.strictEqual(r.decision, 'NO_TRADE');
    assert.ok(r.blockReasons.includes('MISSING_VWAP'));
    passed++;
  }

  // 4. Mercado lateral / médias cruzando (RANGE)
  {
    const e = new DecisionEngineV2();
    const r = e.evaluate({
      ativo: 'WIN', currentPrice: 167005, atrPts: 200, cumulativeDelta: 50, aggressionRatio: 50,
      platformIndicators: { ema9: 167002, ema21: 167000, vwap: 167000, stochRsi: 0.5, financialVolume: 1000 },
      probStats: { sampleSize_N: 50, calibratedProbability: 65, avgWinPts: 200, avgLossPts: 150 }
    });
    assert.strictEqual(r.decision, 'NO_TRADE');
    assert.strictEqual(r.regime, 'RANGE');
    passed++;
  }

  // 5. Tendência forte de alta + Pullback válido
  {
    const e = new DecisionEngineV2();
    const r = e.evaluate({
      ativo: 'WIN', currentPrice: 167200, atrPts: 150, cumulativeDelta: 5000, aggressionRatio: 60,
      platformIndicators: { ema9: 167220, ema21: 167150, vwap: 167000, stochRsi: 0.6, financialVolume: 1000000 },
      probStats: { sampleSize_N: 50, calibratedProbability: 65, avgWinPts: 200, avgLossPts: 150 }
    });
    assert.strictEqual(r.decision, 'BUY');
    assert.strictEqual(r.regime, 'TREND_UP');
    passed++;
  }

  // 6. Entrada extremamente estendida
  {
    const e = new DecisionEngineV2();
    const r = e.evaluate({
      ativo: 'WIN', currentPrice: 168000, atrPts: 150, cumulativeDelta: 5000, aggressionRatio: 60,
      platformIndicators: { ema9: 167500, ema21: 167300, vwap: 167000, stochRsi: 0.7, financialVolume: 1000000 },
      probStats: { sampleSize_N: 50, calibratedProbability: 65, avgWinPts: 200, avgLossPts: 150 }
    });
    assert.strictEqual(r.decision, 'NO_TRADE');
    assert.ok(r.blockReasons.includes('EXTENSION_RISK'));
    passed++;
  }

  // 7. Divergência de delta (preço acima VWAP mas delta negativo)
  {
    const e = new DecisionEngineV2();
    const r = e.evaluate({
      ativo: 'WIN', currentPrice: 167200, atrPts: 150, cumulativeDelta: -5000, aggressionRatio: 40,
      platformIndicators: { ema9: 167220, ema21: 167150, vwap: 167000, stochRsi: 0.6, financialVolume: 1000000 },
      probStats: { sampleSize_N: 50, calibratedProbability: 65, avgWinPts: 200, avgLossPts: 150 }
    });
    assert.strictEqual(r.decision, 'NO_TRADE');
    passed++;
  }

  // 8. Expectativa não calibrada
  {
    const e = new DecisionEngineV2();
    const r = e.evaluate({
      ativo: 'WIN', currentPrice: 167200, atrPts: 150, cumulativeDelta: 5000, aggressionRatio: 60,
      platformIndicators: { ema9: 167220, ema21: 167150, vwap: 167000, stochRsi: 0.6, financialVolume: 1000000 },
      probStats: { sampleSize_N: 3, calibratedProbability: 70 }
    });
    assert.strictEqual(r.decision, 'NO_TRADE');
    assert.strictEqual(r.expectancyStatus, 'UNCALIBRATED');
    passed++;
  }

  // 9. Feature flag desligada e rollback via env
  {
    const prev = process.env.DECISION_ENGINE_V2_ENABLED;
    process.env.DECISION_ENGINE_V2_ENABLED = 'false';
    const e = new DecisionEngineV2();
    assert.strictEqual(e.isEnabled(), false);
    if (prev === undefined) delete process.env.DECISION_ENGINE_V2_ENABLED;
    else process.env.DECISION_ENGINE_V2_ENABLED = prev;
    passed++;
  }

  // 10. Configuração inválida / fallback seguro
  {
    const e = new DecisionEngineV2();
    assert.ok(e.config && e.config.weights && e.config.minConfluenceScore === 75);
    passed++;
  }

  console.log(`AUDITORIA V2 EDGE CASES: ${passed}/${total} PASS (100.0%)`);
}

runAuditEdgeTests();
