/**
 * test-timezone-conversion.js
 * Teste Automatizado de Conversão de Fuso Horário e Validação de Sessões B3
 * 
 * Verifica:
 * 1. Preservação exata do Horário de Brasília (-03:00)
 * 2. Ausência de sufixo 'Z' indevido no campo local
 * 3. Conversão correta entre Horário Local e UTC verdadeiro (+3 horas)
 * 4. Validação de pertencimento das sessões de negociação B3 (09:00 às 18:25 para WIN, até 18:30 para WDO)
 * 5. Correspondência bidirecional de Date(localTime).getTime() === timestamp
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const winCandles = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'candles-1m-win-real.json'), 'utf8'));
const wdoCandles = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'candles-1m-wdo-real.json'), 'utf8'));

console.log('================================================================');
console.log(' TESTE AUTOMATIZADO: TIMEZONE E VALIDAÇÃO DE SESSÕES B3');
console.log('================================================================\n');

// 1. TESTE DE PRESERVAÇÃO DO FUSO BRASÍLIA (-03:00)
console.log('1. Testando formato do timestamp com offset explícito de Brasília (-03:00)...');
const sampleWIN = winCandles[winCandles.length - 1];
console.log(`Amostra WIN (último candle):`, sampleWIN.time);
assert.ok(sampleWIN.time.endsWith('-03:00'), 'Time string deveria terminar com offset -03:00');
assert.ok(!sampleWIN.time.endsWith('Z'), 'Time string não pode conter sufixo artificial Z');
assert.strictEqual(sampleWIN.time.split('T')[1].slice(0, 5), '18:24', 'Horário de Brasília na última barra deve ser 18:24');
console.log('-> Formato com offset -03:00: APROVADO\n');

// 2. TESTE DE CONVERSÃO PARA UTC VERDADEIRO
console.log('2. Testando conversão correta para UTC (+3h sobre Brasília)...');
// 18:24 em Brasília (-03:00) equivale exatamente a 21:24:00 UTC
console.log(`sampleWIN.localTime: ${sampleWIN.localTime}`);
console.log(`sampleWIN.utcTime:   ${sampleWIN.utcTime}`);
assert.strictEqual(sampleWIN.utcTime, '2026-11-27T21:24:00.000Z', 'UTC time deve ser 21:24:00Z (+3 horas)');

// Timestamp epoch ms deve ser idêntico
const parsedMs = new Date(sampleWIN.localTime).getTime();
assert.strictEqual(parsedMs, sampleWIN.timestamp, 'Timestamp em ms deve coincidir entre localTime e timestamp UTC');
console.log('-> Conversão bidirecional Local <-> UTC: APROVADO\n');

// 3. TESTE DE VALIDAÇÃO DE TODAS AS SESSÕES NO WIN
console.log('3. Validando 21.105 candles de WIN contra horário regular de pregão (09:00 - 18:25)...');
let winOutside = 0;
winCandles.forEach(c => {
  const timePart = c.time.split('T')[1].slice(0, 5);
  if (timePart < '09:00' || timePart > '18:25') {
    winOutside++;
  }
});
console.log(`Candles fora do pregão regular no WIN: ${winOutside}`);
assert.strictEqual(winOutside, 0, 'Não deve haver nenhum candle fora de 09:00-18:25 no WIN');
console.log('-> Sessões WIN: 100% no horário oficial da B3.\n');

// 4. TESTE DE VALIDAÇÃO DE TODAS AS SESSÕES NO WDO
console.log('4. Validando 19.682 candles de WDO contra horário oficial da B3 (09:00 - 18:30)...');
let wdoOutside = 0;
let wdoAuction = 0;
wdoCandles.forEach(c => {
  const timePart = c.time.split('T')[1].slice(0, 5);
  if (timePart < '09:00' || timePart > '18:30') {
    wdoOutside++;
  }
  if (timePart >= '18:26' && timePart <= '18:29') {
    wdoAuction++;
  }
});
console.log(`Candles no call de fechamento/encerramento do dólar (18:26-18:29): ${wdoAuction}`);
console.log(`Candles fora do horário de pregão/leilão no WDO: ${wdoOutside}`);
assert.strictEqual(wdoOutside, 0, 'Não deve haver nenhum candle fora de 09:00-18:30 no WDO');
console.log('-> Sessões WDO: 100% no horário oficial da B3.\n');

console.log('================================================================');
console.log(' TODOS OS TESTES DE FUSO E SESSÃO FORAM APROVADOS COM SUCESSO');
console.log('================================================================');
