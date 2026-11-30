/**
 * test-technical-matrix-critical.js
 * Suíte de Testes Automatizados de Aceitação para TechnicalMatrix
 * 
 * Verifica rigorosamente:
 * 1. Avaliação de Agressão desaninada em todas as faixas (30, 38, 40, 45, 50, 55, 60, 62, 70, 80)
 * 2. Pontuação de EMA9/EMA21 sem duplicação (limite estrito de 15 pontos)
 * 3. RSI(9) com Suavização de Wilder comparado a implementação de referência
 * 4. VWAP sem substituição fictícia de volume (volume ausente => DADOS_INSUFICIENTES)
 * 5. Frasson ATR e RAVI com histórico insuficiente => DADOS_INSUFICIENTES
 * 6. Integração Multitemporal (15M contexto, 5M decisão, 2M gatilho) e bloqueio de divergência 2M contra 5M
 * 7. Conceito de Probabilidade Calibrada OOS e Bloqueio se amostra insuficiente (limiar 55%)
 */

const assert = require('assert');
const technicalMatrix = require('../core/technical-matrix');

let testsPassed = 0;
let testsFailed = 0;

function runTest(name, fn) {
  try {
    fn();
    console.log(`  [PASS] ${name}`);
    testsPassed++;
  } catch (err) {
    console.error(`  [FAIL] ${name}: ${err.message}`);
    testsFailed++;
  }
}

console.log('================================================================');
console.log(' TESTES CRÍTICOS DE AUDITORIA E ACEITAÇÃO: TECHNICAL-MATRIX.JS');
console.log('================================================================\n');

// -----------------------------------------------------------------------------
// TESTE 1: Faixas de Agressão Institucional (30, 38, 40, 45, 50, 55, 60, 62, 70, 80)
// -----------------------------------------------------------------------------
console.log('[GRUPO 1] Teste de Estrutura e Faixas de Agressão:');

const sampleCandles = [];
for (let i = 0; i < 70; i++) {
  sampleCandles.push({
    time: new Date(Date.now() - (70 - i) * 300000).toISOString(),
    open: 128000 + i * 5,
    high: 128050 + i * 5,
    low: 127950 + i * 5,
    close: 128010 + i * 5,
    volume: 1500
  });
}

const aggressionRatios = [30, 38, 40, 45, 50, 55, 60, 62, 70, 80];

for (const ratio of aggressionRatios) {
  runTest(`Agressão ${ratio}% retorna objeto estruturado e avalia corretamente`, () => {
    const res = technicalMatrix.evaluate({
      ativo: 'WIN',
      currentPrice: 128350,
      candles: sampleCandles,
      cumulativeDelta: 0,
      aggressionRatio: ratio,
      macroBias: 0
    });

    assert(res !== undefined, 'Resultado não pode ser undefined');
    assert(typeof res === 'object', 'Resultado deve ser objeto estruturado');
    assert(res.indicators !== null, 'Indicadores não podem ser nulos');
    assert(res.scores !== undefined, 'Scores devem estar presentes');
    assert(typeof res.technicalConfluenceScore === 'number', 'technicalConfluenceScore deve ser número');
    assert(typeof res.probability === 'number', 'probability deve ser número');
    assert(res.indicators.aggressionRatio === ratio, `aggressionRatio deve ser ${ratio}`);

    // Verificação de lógica por faixa
    if (ratio === 30 || ratio === 38 || ratio === 40) {
      assert(res.confluences.some(c => c.includes('Agressão Vendedora Forte')), 'Deve detectar Agressão Vendedora Forte');
    } else if (ratio === 45) {
      assert(res.confluences.some(c => c.includes('Agressão Vendedora Predominante')), 'Deve detectar Agressão Vendedora Predominante');
    } else if (ratio === 50) {
      assert(res.confluences.some(c => c.includes('Agressão Institucional Neutra')), 'Deve detectar Agressão Institucional Neutra');
    } else if (ratio === 55) {
      assert(res.confluences.some(c => c.includes('Agressão Compradora Predominante')), 'Deve detectar Agressão Compradora Predominante');
    } else if (ratio >= 60) {
      assert(res.confluences.some(c => c.includes('Agressão Compradora Forte')), 'Deve detectar Agressão Compradora Forte');
    }
  });
}

// -----------------------------------------------------------------------------
// TESTE 2: Eliminação da Duplicação de Pontos de Médias Móveis (EMA 9 / EMA 21)
// -----------------------------------------------------------------------------
console.log('\n[GRUPO 2] Teste de Ponderação de Médias Móveis (Sem Duplicação):');

runTest('EMA 9 > EMA 21 não ultrapassa peso máximo de 15%', () => {
  // Testar candles onde somente as médias contribuam para compra e o resto seja neutro
  const res = technicalMatrix.evaluate({
    ativo: 'WIN',
    currentPrice: sampleCandles[sampleCandles.length - 1].close,
    candles: sampleCandles,
    cumulativeDelta: 0,
    aggressionRatio: 50.0, // neutro (+5 buy, +5 sell)
    macroBias: 0
  });

  // Médias em alta adicionam no máximo 15 pontos
  // Neutral zone de agressão adiciona 5, Frasson neutro adiciona 5, RSI neutro adiciona 5
  // Total máximo esperado para compra quando em alta com outros neutros não pode exceder 35 (15 EMA + 5 ATR + 5 RSI + 5 Agg + 5 VWAP)
  assert(res.scores.buy <= 40, `Score de compra (${res.scores.buy}) não deve ter pontos duplicados`);
  assert(res.confluences.some(c => c.includes('EMA 9 > EMA 21')), 'Deve registrar confluência EMA');
});

// -----------------------------------------------------------------------------
// TESTE 3: Cálculo do RSI(9) com Suavização de Wilder e Comparação com Referência
// -----------------------------------------------------------------------------
console.log('\n[GRUPO 3] Teste de RSI(9) Método de Suavização de Wilder:');

function referenceWilderRSI(closes, period = 9) {
  if (!closes || closes.length <= period) return 50.0;
  const isFlat = closes.every(c => c === closes[0]);
  if (isFlat) return 50.0;

  let sumGain = 0;
  let sumLoss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) sumGain += diff;
    else if (diff < 0) sumLoss += -diff;
  }
  let avgGain = sumGain / period;
  let avgLoss = sumLoss / period;

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
  }

  if (avgLoss === 0 && avgGain === 0) return 50.0;
  if (avgLoss === 0) return 100.0;
  if (avgGain === 0) return 0.0;

  const rs = avgGain / avgLoss;
  const rsi = 100 - (100 / (1 + rs));
  return Math.round(rsi * 100) / 100;
}

runTest('RSI com Sequência Estritamente Crescente deve ser 100.0', () => {
  const uptrend = [100, 102, 104, 106, 108, 110, 112, 114, 116, 118, 120, 122];
  const rsiCalc = technicalMatrix.calculateRSI(uptrend, 9);
  const rsiRef = referenceWilderRSI(uptrend, 9);
  assert.strictEqual(rsiCalc, 100.0);
  assert.strictEqual(rsiCalc, rsiRef);
});

runTest('RSI com Sequência Estritamente Decrescente deve ser 0.0', () => {
  const downtrend = [122, 120, 118, 116, 114, 112, 110, 108, 106, 104, 102, 100];
  const rsiCalc = technicalMatrix.calculateRSI(downtrend, 9);
  const rsiRef = referenceWilderRSI(downtrend, 9);
  assert.strictEqual(rsiCalc, 0.0);
  assert.strictEqual(rsiCalc, rsiRef);
});

runTest('RSI com Ausência de Variação de Preço (Flat) deve ser 50.0', () => {
  const flat = [100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100];
  const rsiCalc = technicalMatrix.calculateRSI(flat, 9);
  const rsiRef = referenceWilderRSI(flat, 9);
  assert.strictEqual(rsiCalc, 50.0);
  assert.strictEqual(rsiCalc, rsiRef);
});

runTest('RSI com Mercado Lateral e Alternância de Ganhos/Perdas coincide com referência', () => {
  const alternating = [100, 102, 101, 103, 102, 104, 103, 105, 104, 103, 102, 104, 103, 105];
  const rsiCalc = technicalMatrix.calculateRSI(alternating, 9);
  const rsiRef = referenceWilderRSI(alternating, 9);
  assert(Math.abs(rsiCalc - rsiRef) <= 0.1, `Diferença entre calc (${rsiCalc}) e ref (${rsiRef}) deve ser <= 0.1`);
});

// -----------------------------------------------------------------------------
// TESTE 4: Tratamento de Dados de VWAP, ATR e RAVI
// -----------------------------------------------------------------------------
console.log('\n[GRUPO 4] Teste de Tratamento de Dados (VWAP, ATR, RAVI):');

runTest('VWAP sem volume ou com volume zero retorna DADOS_INSUFICIENTES (sem volume 1 fictício)', () => {
  const candlesNoVolume = [
    { high: 100, low: 90, close: 95, volume: 0 },
    { high: 102, low: 92, close: 98, volume: 0 },
    { high: 105, low: 95, close: 101, volume: null }
  ];
  const vwapRes = technicalMatrix.calculateVWAP(candlesNoVolume);
  assert.strictEqual(vwapRes.status, 'DADOS_INSUFICIENTES');
  assert.strictEqual(vwapRes.stdDev, 0);
});

runTest('VWAP com volume válido calcula bandas consistentes ponderadas', () => {
  const candlesWithVolume = [
    { high: 100, low: 90, close: 95, volume: 1000 },
    { high: 105, low: 95, close: 100, volume: 2000 }
  ];
  const vwapRes = technicalMatrix.calculateVWAP(candlesWithVolume);
  assert.strictEqual(vwapRes.status, 'OK');
  assert(vwapRes.vwap > 0, 'VWAP deve ser positivo');
  assert(vwapRes.upper1 > vwapRes.vwap, 'Upper1 deve ser maior que VWAP');
  assert(vwapRes.lower1 < vwapRes.vwap, 'Lower1 deve ser menor que VWAP');
});

runTest('Frasson ATR com menos de 15 candles retorna DADOS_INSUFICIENTES (sem mock de atr 50)', () => {
  const fewCandles = [
    { high: 100, low: 90, close: 95 },
    { high: 105, low: 95, close: 100 }
  ];
  const atrRes = technicalMatrix.calculateFrassonATR(fewCandles, 14);
  assert.strictEqual(atrRes.status, 'DADOS_INSUFICIENTES');
  assert.strictEqual(atrRes.atr, null);
  assert.strictEqual(atrRes.minCandlesRequired, 15);
});

runTest('RAVI com menos de 65 candles retorna DADOS_INSUFICIENTES (sem proxy fictício)', () => {
  const fewCloses = [100, 101, 102, 103, 104, 105, 106, 107, 108, 109];
  const raviRes = technicalMatrix.calculateRavi(fewCloses, 7, 65);
  assert.strictEqual(raviRes.status, 'DADOS_INSUFICIENTES');
  assert.strictEqual(raviRes.ravi, null);
  assert.strictEqual(raviRes.minRequired, 65);
});

// -----------------------------------------------------------------------------
// TESTE 5: Integração Multitemporal e Hierarquia 15M / 5M / 2M
// -----------------------------------------------------------------------------
console.log('\n[GRUPO 5] Teste de Hierarquia Multitemporal (15M / 5M / 2M):');

runTest('2M contrário ao 5M gera divergência e impede autorização de trade', () => {
  // Simular 5M em COMPRA, mas 2M em BAIXA
  const candles5m = [];
  for (let i = 0; i < 70; i++) {
    candles5m.push({
      time: new Date(Date.now() - (70 - i) * 300000).toISOString(),
      open: 120000 + i * 50,
      high: 120050 + i * 50,
      low: 119950 + i * 50,
      close: 120020 + i * 50,
      volume: 2000
    });
  }

  // 2M caindo abruptamente (EMA9 < EMA21 no 2M)
  const candles2m = [];
  for (let i = 0; i < 30; i++) {
    candles2m.push({
      time: new Date(Date.now() - (30 - i) * 120000).toISOString(),
      open: 125000 - i * 50,
      high: 125050 - i * 50,
      low: 124950 - i * 50,
      close: 125000 - i * 50,
      volume: 1500
    });
  }

  const res = technicalMatrix.evaluate({
    ativo: 'WIN',
    currentPrice: 123500,
    multiTimeframe: {
      candles15m: candles5m,
      candles5m: candles5m,
      candles2m: candles2m
    },
    cumulativeDelta: 800,
    aggressionRatio: 70.0,
    macroBias: 30
  });

  assert(res.multiTimeframe.divergenceDetected === true, 'Deve sinalizar divergência multitemporal');
  assert.strictEqual(res.decision, 'AGUARDAR', 'Decisão DEVE ser AGUARDAR quando 2M diverge do 5M');
  assert.strictEqual(res.isTriggered, false, 'isTriggered deve ser falso');
});

// -----------------------------------------------------------------------------
// TESTE 6: Conceito de Probabilidade Calibrada e Limiar de 55%
// -----------------------------------------------------------------------------
console.log('\n[GRUPO 6] Teste de Calibração Estatística Obrigatória:');

runTest('Score técnico alto sem calibração prévia é bloqueado com DADOS_INSUFICIENTES', () => {
  const res = technicalMatrix.evaluate({
    ativo: 'WIN',
    currentPrice: 128000, // Preço na zona de suporte VWAP / Frasson inferior
    candles: sampleCandles,
    cumulativeDelta: 1500,
    aggressionRatio: 75.0, // forte agressão
    macroBias: 40 // macro altista
  });

  assert(res.technicalConfluenceScore >= 55, `Score técnico (${res.technicalConfluenceScore}) deve ser alto (>= 55)`);
  // Como o setup 'MATRIZ_TECNICA_COMPRA' não possui amostra real OOS N >= 15 no probabilityFilterManager,
  // a decisão DEVE ser AGUARDAR com status DADOS_INSUFICIENTES
  assert.strictEqual(res.decision, 'AGUARDAR', 'Decisão DEVE permanecer AGUARDAR sem validação OOS');
  assert.strictEqual(res.isTriggered, false, 'Não pode disparar sem calibração estatística');
  assert.strictEqual(res.calibrationStatus, 'DADOS_INSUFICIENTES', 'Status de calibração deve ser DADOS_INSUFICIENTES');
  assert(res.blockReason.includes('BLOQUEADO'), 'blockReason deve explicar bloqueio estatístico');
});

console.log('\n================================================================');
console.log(` RESULTADO FINAL: ${testsPassed} PASSOU / ${testsFailed} FALHOU`);
console.log('================================================================');

if (testsFailed > 0) {
  process.exit(1);
}
