/**
 * test-contextual-live.js
 * Teste Operacional da Inteligência Contextual (WIN e WDO)
 * Executa a análise sobre os dados reais mais recentes capturados da Nelogica B3
 */

const fs = require('fs');
const path = require('path');
const contextualAnalyzer = require('../core/contextual-technical-analyzer');
const statisticalEngine = require('../core/statistical-engine');

const DATA_DIR = path.join(__dirname, '..', 'data');
const winData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'candles-1m-win-real.json'), 'utf8'));
const wdoData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'candles-1m-wdo-real.json'), 'utf8'));

function runOperationalTest(asset) {
  const isWIN = asset === 'WIN';
  const rawCandles = isWIN ? winData : wdoData;
  const recentSlice = rawCandles.slice(-180); // Últimas 3 horas de mercado contínuo
  const lastCandle = recentSlice[recentSlice.length - 1];
  const currentPrice = lastCandle.close;

  console.log(`\n========================================================================================`);
  console.log(` TESTE OPERACIONAL DE INTELIGÊNCIA CONTEXTUAL: ${asset}`);
  console.log(` Último Registro Real Capturado: ${lastCandle.time} | Preço de Fechamento: ${currentPrice}`);
  console.log(`========================================================================================\n`);

  // Resampling estrito em 3 séries independentes
  const candles15m = statisticalEngine.resampleCandles(recentSlice, 15);
  const candles5m  = statisticalEngine.resampleCandles(recentSlice, 5);
  const candles2m  = statisticalEngine.resampleCandles(recentSlice, 2);

  // Leitura individual completa em cada timeframe (incluindo estado de formação)
  const readings15m = contextualAnalyzer.interpretIndicators(candles15m, asset, 15);
  const readings5m  = contextualAnalyzer.interpretIndicators(candles5m, asset, 5);
  const readings2m  = contextualAnalyzer.interpretIndicators(candles2m, asset, 2);

  // Análise de Confluência e Divergência
  const confluence = contextualAnalyzer.evaluateConfluenceAndDivergence(readings5m, readings15m, readings2m, currentPrice);

  // Classificação Qualitativa
  const classification = contextualAnalyzer.classifyScenario(confluence);

  // Veredito Técnico Completo
  const analysisResult = contextualAnalyzer.analyzeFullContext({
    ativo: asset,
    currentPrice,
    base1mCandles: recentSlice
  });

  return {
    asset,
    lastCandle,
    currentPrice,
    readings15m,
    readings5m,
    readings2m,
    confluence,
    classification,
    analysisResult
  };
}

const winTest = runOperationalTest('WIN');
const wdoTest = runOperationalTest('WDO');

// Salva evidência completa em JSON
fs.writeFileSync(path.join(DATA_DIR, 'contextual-test-live-result.json'), JSON.stringify({ winTest, wdoTest }, null, 2));

console.log('\nTeste operacional concluído e evidências salvas em data/contextual-test-live-result.json');
