const assert = require('assert');
const { CandleSignalValidator } = require('../core/candle-signal-validator');

function run() {
  let passed = 0;
  const total = 6;

  // 1. Candle neutro aguarda
  {
    const v = new CandleSignalValidator();
    const r = v.validate({ ativo: 'WDO', candleColorSignal: { color: 'NEUTRAL' }, currentPrice: 5750.5 });
    assert.strictEqual(r.approved, false);
    assert.strictEqual(r.status, 'AGUARDANDO_CANDLE_COLORIDO');
    passed++;
  }

  // 2. WDO Candle VERDE confirmado pelos indicadores -> BUY com Probabilidade e Confiança
  {
    const v = new CandleSignalValidator();
    v.learning.cooldownUntilBySide = { BUY: 0, SELL: 0 };
    const r = v.validate({
      ativo: 'WDO',
      candleColorSignal: { color: 'GREEN', greenPx: 120 },
      currentPrice: 5760.0,
      platformIndicators: { vwapDaily: 5752.0, ema9: 5759.5, ema21: 5756.0, ema200: 5745.0, atrUpper: 5765.0, atrLower: 5748.0, stochRsi: 0.65 },
      cumulativeDelta: 1250,
      aggressionRatio: 60
    });
    assert.strictEqual(r.approved, true);
    assert.strictEqual(r.side, 'BUY');
    assert.ok(r.probabilityPct >= 55);
    assert.strictEqual(r.confidenceLevel, 'ALTA');
    passed++;
  }

  // 3. WDO Candle VERDE falso (delta fortemente contra) -> VETADO
  {
    const v = new CandleSignalValidator();
    v.learning.cooldownUntilBySide = { BUY: 0, SELL: 0 };
    const r = v.validate({
      ativo: 'WDO',
      candleColorSignal: { color: 'GREEN', greenPx: 120 },
      currentPrice: 5740.0,
      platformIndicators: { vwapDaily: 5752.0, ema9: 5742.0, ema21: 5748.0, ema200: 5755.0, atrUpper: 5765.0, atrLower: 5735.0, stochRsi: 0.50 },
      cumulativeDelta: -3000,
      aggressionRatio: 35
    });
    assert.strictEqual(r.approved, false);
    assert.strictEqual(r.status, 'CANDLE_COLORIDO_VETADO');
    passed++;
  }

  // 4. WDO Candle VERMELHO confirmado -> SELL
  {
    const v = new CandleSignalValidator();
    v.learning.cooldownUntilBySide = { BUY: 0, SELL: 0 };
    const r = v.validate({
      ativo: 'WDO',
      candleColorSignal: { color: 'RED', redPx: 140 },
      currentPrice: 5745.0,
      platformIndicators: { vwapDaily: 5752.0, ema9: 5746.0, ema21: 5750.0, ema200: 5758.0, atrUpper: 5765.0, atrLower: 5740.0, stochRsi: 0.35 },
      cumulativeDelta: -2500,
      aggressionRatio: 40
    });
    assert.strictEqual(r.approved, true);
    assert.strictEqual(r.side, 'SELL');
    assert.ok(r.probabilityPct >= 55);
    passed++;
  }

  // 5. WDO Candle VERMELHO esticado abaixo do Frasson ATR (> 3.0 pts) -> VETADO
  {
    const v = new CandleSignalValidator();
    v.learning.cooldownUntilBySide = { BUY: 0, SELL: 0 };
    const r = v.validate({
      ativo: 'WDO',
      candleColorSignal: { color: 'RED', redPx: 140 },
      currentPrice: 5735.0,
      platformIndicators: { vwapDaily: 5752.0, ema9: 5740.0, ema21: 5748.0, ema200: 5755.0, atrUpper: 5765.0, atrLower: 5740.0, stochRsi: 0.15 },
      cumulativeDelta: -2500,
      aggressionRatio: 40
    });
    assert.strictEqual(r.approved, false);
    assert.strictEqual(r.status, 'CANDLE_COLORIDO_VETADO');
    passed++;
  }

  // 6. Aprendizado pós-erro ativa pausa na mesma direção (VETO_APRENDIZADO_POS_ERRO)
  {
    const v = new CandleSignalValidator();
    v.learning.cooldownUntilBySide = { BUY: 0, SELL: 0 };
    v.recordOutcome({ ativo: 'WDO', side: 'SELL', patternKey: 'WDO_SELL_VWAP_OK_EMA_OK', isWin: false, pnlPoints: -8 });
    const r = v.validate({
      ativo: 'WDO',
      candleColorSignal: { color: 'RED', redPx: 140 },
      currentPrice: 5745.0,
      platformIndicators: { vwapDaily: 5752.0, ema9: 5746.0, ema21: 5750.0, ema200: 5758.0, atrUpper: 5765.0, atrLower: 5740.0, stochRsi: 0.35 },
      cumulativeDelta: -2500,
      aggressionRatio: 40
    });
    assert.strictEqual(r.approved, false);
    assert.strictEqual(r.status, 'VETO_APRENDIZADO_POS_ERRO');
    // Limpar estado de teste
    v.learning.cooldownUntilBySide = { BUY: 0, SELL: 0 };
    v.learning.consecutiveLossesBySide = { BUY: 0, SELL: 0 };
    v.saveLearning();
    passed++;
  }

  console.log(`WDO CANDLE SIGNAL VALIDATOR & LEARNING: ${passed}/${total} PASS (100.0%)`);
}

run();
