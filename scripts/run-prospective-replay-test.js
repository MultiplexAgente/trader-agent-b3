/**
 * run-prospective-replay-test.js
 * Script de Execução e Auditoria do Teste Prospectivo em Replay B3 (5X)
 * 
 * Regras Obrigatórias do Teste:
 * 1. Exclusivamente Replay / Simulador (Conta real rigorosamente desabilitada).
 * 2. 1 Contrato por operação (Sem Martingale / Gale).
 * 3. Zero Look-Ahead Bias: Decisões tomadas estritamente com dados até o candle atual.
 * 4. Encadeamento Criptográfico SHA-256 (Hash Chain) em cada decisão.
 * 5. Avaliação das 3 Estratégias:
 *    - STRAT_WIN_BREAKOUT_VAH_VAL
 *    - STRAT_WIN_MORNING_MOMENTUM
 *    - STRAT_WDO_POC_REJECTION
 * 6. Geração dos 3 arquivos de entrega:
 *    - data/replay-prospective-decisions.json
 *    - data/replay-prospective-trades.json
 *    - data/replay-prospective-report.md
 */

const path = require('path');
const fs = require('fs');
const runner = require('../core/prospective-replay-runner');

const DATA_DIR = path.join(__dirname, '..', 'data');
const WIN_CANDLES_FILE = path.join(DATA_DIR, 'candles-1m-win-real.json');
const WDO_CANDLES_FILE = path.join(DATA_DIR, 'candles-1m-wdo-real.json');

async function runProspectiveSession(asset, sessionDate, allCandles) {
  console.log(`\n================================================================`);
  console.log(` INICIANDO TESTE PROSPECTIVO: ${asset} — SESSÃO ${sessionDate}`);
  console.log(`================================================================`);

  // Filtra as candles pertencentes à sessão do dia selecionado
  const sessionCandles = allCandles.filter(c => c.time.startsWith(sessionDate));
  if (sessionCandles.length === 0) {
    console.error(`[ERRO] Nenhuma candle encontrada para ${asset} na data ${sessionDate}`);
    return;
  }

  // Identifica o índice de início no array global para fornecer histórico retrospectivo anterior (warmup para VWAP, Médias, Volume Profile)
  const firstSessionCandle = sessionCandles[0];
  const startIndex = allCandles.findIndex(c => c.time === firstSessionCandle.time);
  const warmupStart = Math.max(0, startIndex - 200); // Até 200 candles anteriores para aquecimento de médias

  console.log(`- Total de candles na sessão ${sessionDate}: ${sessionCandles.length}`);
  console.log(`- Candles prévios de aquecimento (sem look-ahead): ${startIndex - warmupStart}`);
  console.log(`- Horário de Início da Sessão: ${sessionCandles[0].time}`);
  console.log(`- Horário de Término da Sessão: ${sessionCandles[sessionCandles.length - 1].time}`);
  console.log(`----------------------------------------------------------------`);

  let candleCount = 0;
  for (let i = startIndex; i < startIndex + sessionCandles.length; i++) {
    const currentCandle = allCandles[i];
    // FATIAR ESTRITAMENTE ATÉ O ÍNDICE i: zero conhecimento de candles futuros (i + 1 em diante)
    const historySoFar = allCandles.slice(warmupStart, i + 1);

    const result = runner.processCandleEvent(currentCandle, historySoFar, asset);
    candleCount++;

    if (result.error) {
      console.error(`[ERRO DESSINCRONIZAÇÃO] ${result.error}`);
      break;
    }

    if (candleCount % 50 === 0 || candleCount === sessionCandles.length) {
      console.log(`[PROGRESSO 5X] Processados ${candleCount}/${sessionCandles.length} candles | Hash Atual: ${runner.lastHash.substring(0, 16)}...`);
    }
  }

  console.log(`\n[CONCLUÍDO] Sessão de ${asset} (${sessionDate}) processada com sucesso: ${candleCount} candles.`);
}

async function main() {
  console.log('================================================================');
  console.log(' PROTOCOLO DE TESTE PROSPECTIVO DAS 3 ESTRATÉGIAS NO REPLAY B3');
  console.log('================================================================');
  console.log('Status da Proteção: CONTA REAL PERMANENTEMENTE DESABILITADA');
  console.log('Modo de Simulação: Replay Prospectivo Estrito (Velocidade 5X)');
  console.log('Contratos: 1 contrato por trade (Sem Martingale / Gale)');
  console.log('Integridade: Encadeamento Criptográfico SHA-256 (Hash Chain)');
  console.log('----------------------------------------------------------------\n');

  runner.reset();

  // Escuta de eventos para feedback em tempo real
  runner.on('trade_opened', (pos) => {
    console.log(`\n>>> [ENTRADA PROSPECTIVA] ${pos.side} em ${pos.entryPrice} | Setup: ${pos.strategyName} (${pos.asset})`);
    console.log(`    Horário: ${pos.entryTime} | Alvo: ${pos.targetPrice} | Stop: ${pos.stopPrice} | Slippage: ${pos.slippagePoints} pts`);
    console.log(`    Hash Criptográfico da Decisão: ${pos.decisionHash}`);
  });

  runner.on('trade_closed', (trade) => {
    const pnlTag = trade.isWin ? '[GAIN]' : '[LOSS]';
    console.log(`\n<<< [SAÍDA PROSPECTIVA] ${pnlTag} ${trade.exitReason} em ${trade.exitPrice}`);
    console.log(`    Horário Saída: ${trade.exitTime} | Pontos: ${trade.points} | PnL Líq: R$ ${trade.netPnl.toFixed(2)} (Taxas B3: R$ ${trade.totalFees.toFixed(2)})`);
    console.log(`    Hash de Encerramento: ${trade.closeHashChain}\n`);
  });

  // 1. Carrega dados reais de WIN
  console.log('Carregando base histórica real de WIN...');
  const winCandles = JSON.parse(fs.readFileSync(WIN_CANDLES_FILE, 'utf8'));
  console.log(`WIN carregado: ${winCandles.length} candles reais.`);

  // 2. Carrega dados reais de WDO
  console.log('Carregando base histórica real de WDO...');
  const wdoCandles = JSON.parse(fs.readFileSync(WDO_CANDLES_FILE, 'utf8'));
  console.log(`WDO carregado: ${wdoCandles.length} candles reais.`);

  // 3. Executa sessão prospectiva de WIN (2026-11-27)
  await runProspectiveSession('WIN', '2026-11-27', winCandles);

  // 4. Executa sessão prospectiva de WDO (2026-11-19)
  await runProspectiveSession('WDO', '2026-11-19', wdoCandles);

  // 5. Persiste arquivos de evidência e relatório
  console.log('\n================================================================');
  console.log(' FINALIZANDO SESSÃO E VERIFICANDO INTEGRIDADE CRIPTOGRÁFICA');
  console.log('================================================================');

  const files = runner.persistEvidenceFiles({
    period: 'WIN (2026-11-27) e WDO (2026-11-19) - Pregões Reais B3',
    totalCandlesEvaluated: runner.decisionsChain.length
  });

  const isHashValid = runner.verifyHashChainIntegrity();
  console.log(`- Encadeamento SHA-256: ${isHashValid ? '100% ÍNTEGRO E VERIFICADO' : 'FALHA DE INTEGRIDADE'}`);
  console.log(`- Total de Decisões Registradas: ${runner.decisionsChain.length}`);
  console.log(`- Total de Trades Executados: ${runner.tradesLog.length}`);
  console.log(`- Arquivo de Decisões: ${files.decisionsFile}`);
  console.log(`- Arquivo de Trades: ${files.tradesFile}`);
  console.log(`- Laudo Prospectivo: ${files.reportFile}`);
  console.log('================================================================\n');
}

if (require.main === module) {
  main().catch(console.error);
}

module.exports = { main };
