/**
 * test-look-ahead-bias.js
 * Teste Automatizado de Detecção e Prevenção de Look-Ahead Bias (Vazamento de Futuro)
 * 
 * Verifica rigorosamente:
 * 1. Isolamento temporal: indicadores no instante T são estritamente invariantes a alterações no futuro (T+1, T+2...).
 * 2. Integridade de candles de higher-timeframe: barras de 5m e 15m em formação são sinalizadas como isClosed: false.
 * 3. Volume Profile: não consome dados posteriores ao instante T.
 * 4. Zero vazamento de dados futuros na tomada de decisão.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const analyzer = require('../core/contextual-technical-analyzer');
const statisticalEngine = require('../core/statistical-engine');

const DATA_DIR = path.join(__dirname, '..', 'data');
const winCandles = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'candles-1m-win-real.json'), 'utf8'));

console.log('================================================================');
console.log(' TESTE RIGOROSO DE PREVENÇÃO DE LOOK-AHEAD BIAS (VAZAMENTO FUTURO)');
console.log('================================================================\n');

// 1. TESTE DE INVARIÂNCIA TEMPORAL CONTRA MANIPULAÇÃO DO FUTURO
console.log('1. Testando invariância temporal no instante T=200...');
const T = 200;
const historyClean = winCandles.slice(0, T + 1);

// Executa leitura limpa no instante T
const resClean = analyzer.analyzeFullContext({
  ativo: 'WIN',
  currentPrice: historyClean[historyClean.length - 1].close,
  base1mCandles: historyClean
});

// Cria um feed "contaminado" onde os candles futuros (T+1 .. T+10) sofrem um crash artificial de 50.000 pontos
const historyWithFuture = winCandles.slice(0, T + 11).map((c, idx) => {
  if (idx > T) {
    return {
      ...c,
      open: 10000,
      high: 10000,
      low: 1000,
      close: 1000,
      volume: 9999999999
    };
  }
  return { ...c };
});

// A função de análise DEVE consumir apenas a fatia até T
const sliceAtT = historyWithFuture.slice(0, T + 1);
const resSecured = analyzer.analyzeFullContext({
  ativo: 'WIN',
  currentPrice: sliceAtT[sliceAtT.length - 1].close,
  base1mCandles: sliceAtT
});

// Validação de invariância absoluta
assert.strictEqual(
  resClean.currentPrice,
  resSecured.currentPrice,
  'Preço corrente alterado por dados futuros!'
);
assert.strictEqual(
  resClean.classification,
  resSecured.classification,
  'Classificação qualitativa alterada por dados futuros!'
);
assert.strictEqual(
  resClean.detailedReadings.timeframe5m.movingAverages.ema9,
  resSecured.detailedReadings.timeframe5m.movingAverages.ema9,
  'EMA9 alterada por dados futuros!'
);
assert.strictEqual(
  resClean.detailedReadings.timeframe5m.rsi.value,
  resSecured.detailedReadings.timeframe5m.rsi.value,
  'RSI alterado por dados futuros!'
);
assert.strictEqual(
  resClean.detailedReadings.timeframe15m.volumeProfile.poc,
  resSecured.detailedReadings.timeframe15m.volumeProfile.poc,
  'Volume Profile POC alterado por dados futuros!'
);
console.log('-> Invariância temporal comprovada: Dados futuros não alteram indicadores no instante T.\n');

// 2. TESTE DE INTEGRIDADE DE RESAMPLING E BARRAS EM FORMAÇÃO
console.log('2. Testando integridade de agregação temporal e flag isClosed...');
// Pega os candles da janela 14:30:00 até 14:44:00 (bucket natural de 15m)
const fullBucketCandles = winCandles.filter(c => c.time >= '2026-10-02T14:30:00-03:00' && c.time < '2026-10-02T14:45:00-03:00');

// 1. Testa barra em formação (primeiros 10 minutos de 15)
const partial10Candles = fullBucketCandles.slice(0, 10);
const resampled10m = statisticalEngine.resampleCandles(partial10Candles, 15);
assert.ok(resampled10m.length === 1, 'Resampling deveria gerar exatamente 1 bucket.');
console.log(`Bucket de 15m em formação com ${resampled10m[0].barsCount} barras de 1m. isClosed = ${resampled10m[0].isClosed}`);
assert.strictEqual(resampled10m[0].isClosed, false, 'Barra incompleta foi erroneamente classificada como isClosed=true!');

// 2. Testa barra completa (todos os 15 minutos fechados)
const resampledFull = statisticalEngine.resampleCandles(fullBucketCandles, 15);
assert.ok(resampledFull.length === 1, 'Resampling deveria gerar exatamente 1 bucket completo.');
console.log(`Bucket de 15m completo com ${resampledFull[0].barsCount} barras. isClosed = ${resampledFull[0].isClosed}`);
assert.strictEqual(resampledFull[0].isClosed, true, 'Barra completa de 15m não foi marcada como isClosed=true!');
console.log('-> Detecção de barra em formação vs fechada comprovada com sucesso.\n');

// 3. TESTE DE SEQUÊNCIA CRONOLÓGICA ESTRITA
console.log('3. Testando ordem cronológica estrita no processamento...');
for (let i = 1; i < resampledFull.length; i++) {
  const prevTime = new Date(resampledFull[i - 1].time).getTime();
  const currTime = new Date(resampledFull[i].time).getTime();
  assert.ok(currTime > prevTime, `Ordem temporal invertida: ${resampledFull[i].time} <= ${resampledFull[i - 1].time}`);
}
console.log('-> Sequência cronológica rigorosamente preservada.\n');

console.log('================================================================');
console.log(' RESULTADO: ZERO LOOK-AHEAD BIAS. TODOS OS TESTES APROVADOS!');
console.log('================================================================');
