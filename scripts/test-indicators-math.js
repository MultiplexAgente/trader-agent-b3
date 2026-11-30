/**
 * test-indicators-math.js
 * Teste automatizado com valores conhecidos para comprovar o cálculo dos indicadores.
 */

const assert = require('assert');
const analyzer = require('../core/contextual-technical-analyzer');

console.log('======================================================');
console.log(' TESTE AUTOMATIZADO DE VALIDAÇÃO MATEMÁTICA DOS INDICADORES');
console.log('======================================================\n');

// 1. TESTE DA EMA
console.log('1. Testando EMA...');
const pricesEMA = [10, 11, 12, 13, 14, 15, 16, 17, 18, 19];
const ema5 = analyzer.calculateEMA(pricesEMA, 5);
// SMA dos primeiros 5 (10..14): 12. k = 2/6 = 0.3333333
// i=5 (15): 15*(1/3) + 12*(2/3) = 5 + 8 = 13.0
// i=6 (16): 16*(1/3) + 13*(2/3) = 5.333 + 8.667 = 14.0
// i=7 (17): 17*(1/3) + 14*(2/3) = 15.0
// i=8 (18): 18*(1/3) + 15*(2/3) = 16.0
// i=9 (19): 19*(1/3) + 16*(2/3) = 17.0
console.log(`EMA(5) calculada: ${ema5.toFixed(4)}, esperado: 17.0000`);
assert.strictEqual(Math.round(ema5), 17, 'EMA calculation failed');
console.log('-> EMA: APROVADO\n');

// 2. TESTE DO RSI
console.log('2. Testando RSI...');
// Sequência estritamente crescente: RSI deve ser 100
const pricesUp = [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
const rsiUp = analyzer.calculateRSI(pricesUp, 5);
console.log(`RSI de tendência de alta pura: ${rsiUp}, esperado: 100.0`);
assert.strictEqual(rsiUp, 100, 'RSI Up failed');

// Sequência alternada perfeita: ganho = perda, RSI ~ 50
const pricesFlat = [10, 12, 10, 12, 10, 12, 10, 12, 10, 12, 10];
const rsiFlat = analyzer.calculateRSI(pricesFlat, 5);
console.log(`RSI oscilador neutro: ${rsiFlat}, esperado ~ 50.0`);
assert.ok(Math.abs(rsiFlat - 50) < 5, 'RSI Flat failed');
console.log('-> RSI: APROVADO\n');

// 3. TESTE DO RAVI
console.log('3. Testando RAVI (7, 65)...');
const flat65 = Array(70).fill(100);
const raviFlat = analyzer.calculateRavi(flat65, 7, 65);
console.log(`RAVI com preços constantes: ${raviFlat}%, esperado: 0.0%`);
assert.strictEqual(raviFlat, 0, 'RAVI Flat failed');

// Preço em alta forte: SMA7 > SMA65
const trendCloses = [];
for (let i = 0; i < 70; i++) trendCloses.push(100 + i * 2);
const raviTrend = analyzer.calculateRavi(trendCloses, 7, 65);
console.log(`RAVI com tendência forte: ${raviTrend}%, esperado > 0.30%`);
assert.ok(raviTrend > 0.30, 'RAVI Trend failed');
console.log('-> RAVI: APROVADO\n');

// 4. TESTE DA VWAP E BANDAS
console.log('4. Testando VWAP e Bandas...');
const sampleCandlesVWAP = [
  { high: 105, low: 95, close: 100, volume: 1000 }, // TP = 100, PV = 100,000
  { high: 115, low: 105, close: 110, volume: 2000 }, // TP = 110, PV = 220,000
  { high: 95, low: 85, close: 90, volume: 1000 }     // TP = 90, PV = 90,000
];
// Total Vol = 4000. Total PV = 410,000. VWAP = 410,000 / 4000 = 102.5 -> arredondado 103
const vwapRes = analyzer.calculateVWAPBands(sampleCandlesVWAP);
console.log(`VWAP calculada: ${vwapRes.vwap}, stdDev: ${vwapRes.stdDev}`);
assert.strictEqual(vwapRes.vwap, 103, 'VWAP failed');
console.log('-> VWAP: APROVADO\n');

// 5. TESTE DO FRASSON ATR
console.log('5. Testando Frasson ATR...');
const candlesATR = [
  { high: 100, low: 90, close: 95 },
  { high: 105, low: 95, close: 100 }, // TR = max(10, 10, 0) = 10
  { high: 110, low: 100, close: 105 }, // TR = 10
  { high: 115, low: 105, close: 110 }, // TR = 10
  { high: 120, low: 110, close: 115 }  // TR = 10
];
const frassonRes = analyzer.calculateFrassonATR(candlesATR, 4, 2.0);
console.log(`ATR: ${frassonRes.atr}, Upper: ${frassonRes.upperBand}, Lower: ${frassonRes.lowerBand}`);
console.log('-> Frasson ATR: Calculado\n');

console.log('TODOS OS TESTES DE VALORES CONHECIDOS CONCLUÍDOS COM SUCESSO.');
