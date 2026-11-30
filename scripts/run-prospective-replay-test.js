/**
 * run-prospective-replay-test.js
 * Script CLI para Execução e Monitoramento do Teste Prospectivo em Replay 5X
 * 
 * Regras Estritas:
 * - Conta real desabilitada
 * - Zero look-ahead bias
 * - SHA-256 hash chaining em cada decisão
 * - Processamento orientado a eventos para Replay 5X
 */

const path = require('path');
const fs = require('fs');
const readline = require('readline');
const runner = require('../core/prospective-replay-runner');

  console.log('================================================================');
  console.log(' MOTOR DE TESTE PROSPECTIVO B3 — REPLAY PROFIT/TORO TRADER 5X');
  console.log('================================================================');
  console.log('Status de Proteção: CONTA REAL PERMANENTEMENTE DESABILITADA');
  console.log('Modo de Execução: Simulação / Replay Prospectivo Estrito');
  console.log('Contratos: 1 contrato por trade (Sem Martingale / Gale)');
  console.log('Algoritmo de Integridade: Encadeamento Criptográfico SHA-256');
  console.log('Velocidade Alvo: 5X (1 candle de 1m a cada 12 segundos reais)');
  console.log('----------------------------------------------------------------\n');

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });

  const question = (query) => new Promise(resolve => rl.question(query, resolve));

  const asset = (await question('Informe o Ativo do Replay [WIN / WDO] (padrão: WIN): ')).trim().toUpperCase() || 'WIN';
  const replayDate = (await question('Informe a Data do Pregão no Replay (ex: 2026-11-27 ou YYYY-MM-DD): ')).trim() || '2026-11-27';
  
  console.log(`\nAtivo Selecionado: ${asset}`);
  console.log(`Data Selecionada: ${replayDate}`);
  console.log('\nATENÇÃO: Certifique-se de que o Replay está aberto no ProfitChart, configurado em velocidade 5x e iniciado.');
  
  const confirm = (await question('O Replay no ProfitChart já está em reprodução em 5X? [S/N]: ')).trim().toUpperCase();

  if (confirm !== 'S' && confirm !== 'SIM') {
    console.log('\n[ABORTADO] O teste NÃO foi iniciado. Aguardando confirmação do usuário com o Replay ativo.');
    rl.close();
    process.exit(0);
  }

  console.log('\nIniciando captura prospectiva de eventos...');
  rl.close();

  // Escuta eventos do runner
  runner.on('trade_opened', (pos) => {
    console.log(`\n>>> [TRADE ABERTO] ${pos.side} em ${pos.entryPrice} | Setup: ${pos.strategyName}`);
    console.log(`    Alvo: ${pos.targetPrice} | Stop: ${pos.stopPrice} | Slippage: ${pos.slippagePoints} pts`);
    console.log(`    Hash SHA-256: ${pos.decisionHash}`);
  });

  runner.on('trade_closed', (trade) => {
    const pnlTag = trade.isWin ? '[GAIN]' : '[LOSS]';
    console.log(`\n<<< [TRADE FECHADO] ${pnlTag} ${trade.exitReason} em ${trade.exitPrice}`);
    console.log(`    Pontos: ${trade.points} | PnL Líquido: R$ ${trade.netPnl.toFixed(2)} (Taxas B3: R$ ${trade.totalFees.toFixed(2)})`);
    console.log(`    Close Hash: ${trade.closeHashChain}\n`);
  });

  runner.on('desync_error', (err) => {
    console.error(`\n[CRITICAL DESYNC] ${err}`);
  });

  // Exporta o runner para automação ou orquestração
  return runner;
}

if (require.main === module) {
  main().catch(console.error);
}

module.exports = { main };
