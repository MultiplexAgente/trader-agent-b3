const assert = require('assert');
const { CandleSignalValidator } = require('../core/candle-signal-validator');

function run() {
  let passed = 0;
  const total = 6;

  // 1. Candle neutro (amarelo/preto) aguarda
  {
    const v = new CandleSignalValidator();
    const r = v.validate({ candleColorSignal: { color: 'NEUTRAL' }, currentPrice: 170275 });
    assert.strictEqual(r.approved, false);
    assert.strictEqual(r.status, 'AGUARDANDO_CANDLE_COLORIDO');
    passed++;
  }

  // 2. Candle VERDE confirmado pelos indicadores -> BUY
  {
    const v = new CandleSignalValidator();
    const r = v.validate({
      candleColorSignal: { color: 'GREEN', greenPx: 120 },
      currentPrice: 170500,
      platformIndicators: { vwapDaily: 169348, ema9: 170480, ema21: 170450, ema200: 169816, atrUpper: 170617, atrLower: 170253, stochRsi: 0.65 },
      cumulativeDelta: 76529,
      aggressionRatio: 58
    });
    assert.strictEqual(r.approved, true);
    assert.strictEqual(r.side, 'BUY');
    assert.ok(r.score >= 60);
    passed++;
  }

  // 3. Candle VERDE falso (delta fortemente contra) -> VETADO
  {
    const v = new CandleSignalValidator();
    const r = v.validate({
      candleColorSignal: { color: 'GREEN', greenPx: 120 },
      currentPrice: 169200,
      platformIndicators: { vwapDaily: 169348, ema9: 169100, ema21: 169300, ema200: 169816, atrUpper: 170617, atrLower: 168900, stochRsi: 0.50 },
      cumulativeDelta: -15000,
      aggressionRatio: 35
    });
    assert.strictEqual(r.approved, false);
    assert.strictEqual(r.status, 'CANDLE_COLORIDO_VETADO');
    passed++;
  }

  // 4. Candle VERMELHO confirmado pelos indicadores -> SELL
  {
    const v = new CandleSignalValidator();
    const r = v.validate({
      candleColorSignal: { color: 'RED', redPx: 140 },
      currentPrice: 169200,
      platformIndicators: { vwapDaily: 169348, ema9: 169210, ema21: 169300, ema200: 169816, atrUpper: 170617, atrLower: 169000, stochRsi: 0.35 },
      cumulativeDelta: -25000,
      aggressionRatio: 42
    });
    assert.strictEqual(r.approved, true);
    assert.strictEqual(r.side, 'SELL');
    assert.ok(r.score >= 60);
    passed++;
  }

  // 5. Candle VERMELHO esticado abaixo do Frasson ATR -> VETADO
  {
    const v = new CandleSignalValidator();
    const r = v.validate({
      candleColorSignal: { color: 'RED', redPx: 140 },
      currentPrice: 168800,
      platformIndicators: { vwapDaily: 169348, ema9: 169000, ema21: 169300, ema200: 169816, atrUpper: 170617, atrLower: 169000, stochRsi: 0.15 },
      cumulativeDelta: -25000,
      aggressionRatio: 42
    });
    assert.strictEqual(r.approved, false);
    assert.strictEqual(r.status, 'CANDLE_COLORIDO_VETADO');
    passed++;
  }

  // 6. Deduplicação no mesmo candle 2M
  {
    const v = new CandleSignalValidator();
    const fixedNow = new Date('2026-12-21T14:54:10Z');
    const r1 = v.validate({
      candleColorSignal: { color: 'GREEN', greenPx: 120 },
      currentPrice: 170500,
      platformIndicators: { vwapDaily: 169348, ema9: 170480, ema21: 170450, ema200: 169816, atrUpper: 170617, atrLower: 170253, stochRsi: 0.65 },
      cumulativeDelta: 76529,
      aggressionRatio: 58,
      now: fixedNow
    });
    assert.strictEqual(r1.approved, true);
    v.markExecuted(r1.bucketKey);
    const r2 = v.validate({
      candleColorSignal: { color: 'GREEN', greenPx: 120 },
      currentPrice: 170500,
      platformIndicators: { vwapDaily: 169348, ema9: 170480, ema21: 170450, ema200: 169816, atrUpper: 170617, atrLower: 170253, stochRsi: 0.65 },
      cumulativeDelta: 76529,
      aggressionRatio: 58,
      now: fixedNow
    });
    assert.strictEqual(r2.approved, false);
    assert.strictEqual(r2.status, 'CANDLE_JA_EXECUTADO');
    passed++;
  }

  console.log(`CANDLE COLOR SIGNAL VALIDATOR: ${passed}/${total} PASS (100.0%)`);
}

run();
