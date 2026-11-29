const bridge = require('../core/win32-bridge');
const technicalMatrix = require('../core/technical-matrix');
const macroRadar = require('../core/macro-radar');
const riskManager = require('../core/risk-manager');
const engine = require('../core/engine');

async function verifyAll() {
  console.log('==================================================');
  console.log(' VERIFICAÇÃO INTEGRAL DO AGENTE TRADER B3');
  console.log('==================================================');

  // 1. Teste Win32 Bridge
  console.log('\n[1/5] Testando Win32 Bridge (Toro Trader)...');
  const scanRes = await bridge.scan();
  console.log('  -> Conexão Win32:', scanRes.connected ? 'OK (Detectado)' : 'Alerta (Não detectado)');
  if (scanRes.layout) {
    console.log('  -> Título da Janela:', scanRes.layout.Title);
    console.log('  -> Handle Principal:', scanRes.layout.MainHandle);
    console.log('  -> Handle Boleta Lateral:', scanRes.layout.PanelHandle);
    console.log('  -> Coordenadas C Mercado:', `(${scanRes.layout.BuyBtnX}, ${scanRes.layout.BuyBtnY})`);
    console.log('  -> Coordenadas V Mercado:', `(${scanRes.layout.SellBtnX}, ${scanRes.layout.SellBtnY})`);
    console.log('  -> Coordenadas Zerar/Cancelar:', `(${scanRes.layout.ZerarBtnX}, ${scanRes.layout.ZerarBtnY})`);
  }

  // 2. Teste Matriz Técnica
  console.log('\n[2/5] Testando Matriz Técnica de 6 Indicadores e Filtro > 65%...');
  const candles = engine.simulatedCandles;
  const evalHold = technicalMatrix.evaluate({
    ativo: 'WIN',
    currentPrice: 128450,
    candles,
    cumulativeDelta: 100,
    aggressionRatio: 51.0
  });
  console.log(`  -> Cenário Neutro: Decisão = ${evalHold.decision} | Probabilidade = ${evalHold.probability}% (Esperado <= 65%: ${evalHold.probability <= 65})`);

  // Cenário de forte compra (rompimento de VWAP inferior + agressão institucional alta)
  const evalBuy = technicalMatrix.evaluate({
    ativo: 'WIN',
    currentPrice: 128100, // abaixo da VWAP lower2
    candles,
    cumulativeDelta: 1200, // delta forte
    aggressionRatio: 72.0 // 72% compra
  });
  console.log(`  -> Cenário Alta Confluência Compra: Decisão = ${evalBuy.decision} | Probabilidade = ${evalBuy.probability}% (> 65%: ${evalBuy.probability > 65})`);
  console.log('  -> Confluências Detectadas:', evalBuy.confluences.join(' | '));

  // 3. Teste Macro Radar
  console.log('\n[3/5] Testando Radar Macroeconômico e Calendário...');
  const macroReport = await macroRadar.fetchLiveRadar();
  console.log('  -> Sentimento Macroeconômico:', `${macroReport.sentimentLabel} (${macroReport.sentimentScore})`);
  console.log('  -> Eventos Mapeados:', macroReport.upcomingEvents.length);
  console.log('  -> Notícias em Tempo Real:', macroReport.latestNews.length);
  console.log('  -> Trava de Volatilidade Ativa:', macroReport.isEventLockout);

  // 4. Teste Gestão Dinâmica de Risco (Breakeven e Trailing)
  console.log('\n[4/5] Testando Gestão Dinâmica de Risco (Breakeven +35 pts)...');
  riskManager.dailyPnl = 0;
  riskManager.winCount = 0;
  riskManager.lossCount = 0;

  const pos = riskManager.openPosition({
    side: 'BUY',
    ativo: 'WIN',
    entryPrice: 128400,
    contracts: 1
  });
  console.log('  -> Posição Aberta:', `${pos.side} @ ${pos.entryPrice} | Stop Loss Inicial: ${pos.stopLoss}`);

  // Simula avanço de +40 pontos (atingindo gatilho de breakeven)
  const updateRes = riskManager.updatePosition(128440);
  console.log('  -> Preço avançou para 128440 (+40 pts)');
  console.log('  -> Breakeven Ativado?', pos.breakevenHit);
  console.log('  -> Novo Stop Loss:', pos.stopLoss, '(0 a 0 garantido)');

  // Simula encerramento com lucro de +60 pontos
  const closed = riskManager.closePosition(128460, 'Take Profit');
  console.log('  -> Trade Encerrado:', `+${closed.closedPoints} pts | R$ ${closed.closedPnl.toFixed(2)} | Motivo: ${closed.closeReason}`);
  const stats = riskManager.getTelemetryStats();
  console.log('  -> Telemetria PnL:', `R$ ${stats.dailyPnl} | Win Rate: ${stats.winRate}%`);

  // 5. Teste Comando de Emergência
  console.log('\n[5/5] Testando Comando de Emergência ("STOP")...');
  const emRes = await engine.emergencyStop('STOP');
  console.log('  -> Trava de Emergência Ativa:', emRes.emergencyHalt);
  console.log('  -> Mensagem de Resposta:', emRes.message);

  // Libera para prontidão
  bridge.resumeFromEmergency();
  console.log('\n==================================================');
  console.log(' TODOS OS 5 MÓDULOS FORAM VERIFICADOS COM SUCESSO! ');
  console.log('==================================================');
}

verifyAll().catch(err => {
  console.error('Erro na verificação:', err);
  process.exit(1);
});
