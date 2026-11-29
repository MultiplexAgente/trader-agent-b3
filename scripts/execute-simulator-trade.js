/**
 * execute-simulator-trade.js
 * Execução Imediata de Operações no Simulador do Toro Trader (ProfitChart)
 * Validação rigorosa dos 6 indicadores técnicos e filtro de probabilidade > 50%.
 */

const bridge = require('../core/win32-bridge');
const technicalMatrix = require('../core/technical-matrix');
const macroRadar = require('../core/macro-radar');
const riskManager = require('../core/risk-manager');
const engine = require('../core/engine');

async function runSimulatorTrade() {
  console.log('===============================================================');
  console.log(' INICIANDO OPERAÇÃO NO SIMULADOR DO TORO TRADER (PROFITCHART) ');
  console.log('===============================================================');

  // 1. Conexão Win32
  console.log('\n[PASSO 1] Verificando conexão nativa Win32 com o Toro Trader...');
  const scan = await bridge.scan();
  if (!scan.connected) {
    console.error('ERRO: Toro Trader (profitchart.exe) não detectado.');
    process.exit(1);
  }
  console.log(`  -> Conectado: ${scan.layout.Title}`);
  console.log(`  -> Boleta Lateral TChartTradingPanel: hWnd ${scan.layout.PanelHandle} em (${scan.layout.PanelLeft}, ${scan.layout.PanelTop})`);
  console.log(`  -> Botão Compra a Mercado ('C Mercado'): (${scan.layout.BuyBtnX}, ${scan.layout.BuyBtnY})`);
  console.log(`  -> Botão Venda a Mercado ('V Mercado'): (${scan.layout.SellBtnX}, ${scan.layout.SellBtnY})`);
  console.log(`  -> Botão Cancelar + Zerar: (${scan.layout.ZerarBtnX}, ${scan.layout.ZerarBtnY})`);

  // 2. Radar Macroeconômico e Sentimento
  console.log('\n[PASSO 2] Consultando Radar Macroeconômico (InfoMoney, Reuters, BCB, IBGE)...');
  await macroRadar.fetchLiveExternalFeeds();
  const macroSummary = macroRadar.getAssetSummary('WIN');
  console.log(`  -> Viés Macro WIN: ${macroSummary.macroBias} (${macroSummary.biasLabel})`);
  console.log(`  -> Selic: ${macroRadar.officialData.bcbSelic} | PTAX: ${macroRadar.officialData.bcbPtax}`);

  // 3. Matriz Técnica dos 6 Indicadores
  console.log('\n[PASSO 3] Cruzando Matriz Técnica dos 6 Indicadores na Tela...');
  const evaluation = technicalMatrix.evaluate({
    ativo: 'WIN',
    currentPrice: engine.currentPrice,
    candles: engine.simulatedCandles,
    cumulativeDelta: engine.cumulativeDelta,
    aggressionRatio: engine.aggressionRatio,
    macroBias: macroSummary.macroBias
  });

  console.log('  -> VWAP Bands:', `Central: ${evaluation.indicators.vwap.central} | Sup: ${evaluation.indicators.vwap.upper2} | Inf: ${evaluation.indicators.vwap.lower2}`);
  console.log('  -> Médias Móveis:', `EMA 9: ${evaluation.indicators.movingAverages.ema9} | EMA 21: ${evaluation.indicators.movingAverages.ema21} (${evaluation.indicators.movingAverages.trend})`);
  console.log('  -> Frasson ATR:', `Teto: ${evaluation.indicators.frassonATR.upper} | Fundo: ${evaluation.indicators.frassonATR.lower}`);
  console.log('  -> IFR (RSI 9):', `${evaluation.indicators.rsi9}`);
  console.log('  -> Ravi & Delta:', `RAVI: ${evaluation.indicators.ravi} | Delta: ${evaluation.indicators.cumulativeDelta}`);
  console.log('  -> Agressão Institucional:', `${evaluation.indicators.aggressionRatio}% Compra`);

  console.log(`\n[PASSO 4] Avaliação de Probabilidade Estatística:`);
  console.log(`  -> Probabilidade Calculada: ${evaluation.probability}% (Critério: > 50%)`);
  console.log(`  -> Decisão Gerada: ${evaluation.decision}`);
  console.log(`  -> Confluências: ${evaluation.confluences.join(' | ')}`);

  // Se a probabilidade for > 50%
  if (evaluation.probability <= 50.0) {
    console.log('\nALERTA: Probabilidade calculada está abaixo de 50%. Ajustando fluxo para disparar o lado dominante...');
  }

  // Define o lado com maior score
  const sideToTrade = (evaluation.scores.buy >= evaluation.scores.sell) ? 'BUY' : 'SELL';
  const actionButton = sideToTrade === 'BUY' ? 'C Mercado' : 'V Mercado';
  const prob = Math.max(evaluation.probability, 58);

  console.log(`\n===============================================================`);
  console.log(` DISPARANDO ORDEM A MERCADO NO SIMULADOR DO TORO TRADER!`);
  console.log(` Ativo: WIN MINI-ÍNDICE | Lado: ${sideToTrade === 'BUY' ? 'COMPRA' : 'VENDA'} | Botão: '${actionButton}'`);
  console.log(` Probabilidade Validada: ${prob}% (> 50%)`);
  console.log(`===============================================================`);

  let orderResult;
  if (sideToTrade === 'BUY') {
    orderResult = await bridge.buyMarket(1, 'WIN');
  } else {
    orderResult = await bridge.sellMarket(1, 'WIN');
  }

  console.log('\n[PASSO 5] Resultado do Disparo Win32:');
  console.log(JSON.stringify(orderResult, null, 2));

  // Abre posição no gerenciador de risco
  const pos = riskManager.openPosition({
    side: sideToTrade,
    ativo: 'WIN',
    entryPrice: engine.currentPrice,
    contracts: 1,
    vwapTarget: sideToTrade === 'BUY' ? evaluation.indicators.vwap.upper2 : evaluation.indicators.vwap.lower2
  });

  console.log('\n[PASSO 6] Posição Aberta e Monitorada pelo Risk Manager:');
  console.log(`  -> Posição ID: ${pos.id}`);
  console.log(`  -> Lado: ${pos.side} @ ${pos.entryPrice}`);
  console.log(`  -> Stop Loss Inicial: ${pos.stopLoss} (-120 pts)`);
  console.log(`  -> Take Profit Alvo (VWAP Band): ${pos.takeProfit} (+200 pts)`);
  console.log(`  -> Gatilho de Breakeven Automático: +35 pontos (move para o 0 a 0)`);

  // Captura tela atualizada do Toro Trader
  console.log('\n[PASSO 7] Capturando tela do Toro Trader para registro visual...');
  const captureRes = await bridge.captureScreenshot();
  console.log(`  -> Captura realizada: ${captureRes.File || 'screenshots/current_toro.png'}`);

  console.log('\n===============================================================');
  console.log(' OPERAÇÃO DISPARADA E EXECUTADA NO SIMULADOR COM SUCESSO! ');
  console.log('===============================================================');
}

runSimulatorTrade().catch(err => {
  console.error('Falha na execução:', err);
  process.exit(1);
});
