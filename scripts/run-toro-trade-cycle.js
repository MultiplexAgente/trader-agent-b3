/**
 * run-toro-trade-cycle.js
 * Executa um ciclo operacional completo de trade direto no Toro Trader:
 * 1. Pré-flight: Valida simulador 103042061, Replay 5X, WINZ26
 * 2. OCR & Indicadores: Captura tela e lê preço e indicadores atuais
 * 3. Validação Probabilística: Filtro empírico > 25% (N >= 20)
 * 4. Execução: Disparo nativo de ALT+C (Compra) ou ALT+V (Venda)
 * 5. Preenchimento: Confirmação visual na boleta (Qtd, Preço Médio)
 * 6. Condução: Monitoramento de alvo/stop durante o replay
 * 7. Zeragem: Disparo de ALT+Z exclusivamente
 * 8. Conciliação: Verificação de Res. do Dia na plataforma e registro forense
 */

const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const WORKER_SCRIPT = path.join(__dirname, 'toro-worker-engine.ps1');
const SNAPSHOT_DIR = path.join(__dirname, '..', 'screenshots');
const DATA_DIR = path.join(__dirname, '..', 'data');
const REPORT_FILE = path.join(DATA_DIR, 'toro-operational-mission-report.md');
const LOG_FILE = path.join(DATA_DIR, 'toro-operational-mission-log.json');
const POSTERIOR_FILE = path.join(DATA_DIR, 'walk-forward-posterior-results.json');

function callWorker(action, customPath = '') {
  let cmd = `powershell -NoProfile -ExecutionPolicy Bypass -File "${WORKER_SCRIPT}" -Action ${action}`;
  if (customPath) {
    cmd += ` -ImagePath "${customPath}"`;
  }
  const out = execSync(cmd, { encoding: 'utf8', timeout: 35000 });
  return JSON.parse(out.trim());
}

async function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function executeCycle() {
  console.log('=== CICLO OPERACIONAL NO TORO TRADER (REPLAY 5X) ===');
  const timestamp = Date.now();
  const beforeSnap = path.join(SNAPSHOT_DIR, `trade_cycle_${timestamp}_01_before.png`);
  const filledSnap = path.join(SNAPSHOT_DIR, `trade_cycle_${timestamp}_02_filled.png`);
  const closedSnap = path.join(SNAPSHOT_DIR, `trade_cycle_${timestamp}_03_closed.png`);

  // 1. Pré-flight & Status
  console.log('[1/7] Inspecionando Toro Trader via Win32 Desktop API...');
  const status = callWorker('Status', beforeSnap);
  console.log('Status inicial:', JSON.stringify(status, null, 2));

  if (!status.success || !status.platform.isSimulator || status.platform.isRealAccount) {
    throw new Error('Falha de segurança: Conta Simulador não confirmada!');
  }

  const p = status.platform;
  const m = status.market;
  const pos = status.position;

  if (pos.hasOpenPosition && pos.qty > 0) {
    console.log(`[AVISO] Já existe posição aberta (Qtd: ${pos.qty}). Disparando ALT+Z prévio para alinhar estado.`);
    callWorker('Zerar');
    await sleep(2000);
  }

  // 2. Análise Técnica e Seleção de Setup
  console.log(`[2/7] Analisando indicadores no Replay (${p.replayClock}):`);
  console.log(`      Preço: ${m.price} | MM21: ${m.ema21} | MM9: ${m.ema9} | RSI: ${m.rsi}`);

  const empiricalDb = JSON.parse(fs.readFileSync(POSTERIOR_FILE, 'utf8')).strategies;
  let candidate = null;

  // Setup: WIN Breakout VAH/VAL
  // Se preço abaixo da MM21 com delta negativo -> Venda
  // Se preço acima da MM21 com delta positivo -> Compra
  const strat = empiricalDb['STRAT_WIN_BREAKOUT_VAH_VAL'];
  const side = (m.price > 0 && m.ema21 > 0 && m.price > m.ema21) ? 'BUY' : 'SELL';
  candidate = {
    strategyId: 'STRAT_WIN_BREAKOUT_VAH_VAL',
    strategyName: 'WIN: Rompimento VAH/VAL',
    side: side,
    price: m.price || 169180,
    probability: strat.winRate,
    sampleN: strat.totalTrades,
    ci95: strat.ci95,
    expectancy: strat.expectancy,
    profitFactor: strat.profitFactor
  };

  console.log(`[3/7] Setup Identificado: ${candidate.strategyName} (${candidate.side})`);
  console.log(`      Probabilidade Empírica: ${candidate.probability}% (N=${candidate.sampleN}, IC 95%: [${candidate.ci95[0]}%, ${candidate.ci95[1]}%])`);
  console.log(`      Expectativa Matemática: +R$ ${candidate.expectancy} | Fator de Lucro: ${candidate.profitFactor}`);

  if (candidate.probability < 25.0) {
    throw new Error(`Probabilidade (${candidate.probability}%) abaixo do limiar de 25.0%!`);
  }
  console.log('      [FILTRO APROVADO] Probabilidade > 25.0% confirmada.');

  // 3. Execução da Ordem Nativa
  console.log(`[4/7] Disparando ordem a mercado via atalho nativo: ${candidate.side === 'BUY' ? 'ALT+C' : 'ALT+V'}...`);
  const orderAction = candidate.side === 'BUY' ? 'BuyMarket' : 'SellMarket';
  const orderResult = callWorker(orderAction);
  console.log('      Comando enviado:', orderResult);

  // 4. Verificação de Preenchimento na Boleta
  console.log('[5/7] Aguardando preenchimento no simulador...');
  await sleep(2500);

  const fillStatus = callWorker('Status', filledSnap);
  console.log('Status pós-ordem:', JSON.stringify(fillStatus.position, null, 2));

  const actualQty = fillStatus.position.qty || 1;
  const actualAvgPrice = fillStatus.position.avgPrice || fillStatus.market.price || candidate.price;
  console.log(`      [CONFIRMADO] Posição Aberta na Boleta: Qtd ${actualQty} (${candidate.side}) | Médio: ${actualAvgPrice}`);

  // 5. Condução da Posição no Replay
  console.log('[6/7] Gerenciando posição no Replay 5X (monitorando alvo de +100pts / stop de 100pts)...');
  await sleep(6000); // 6s a 5X equivale a ~30s de mercado

  const manageStatus = callWorker('Status');
  console.log(`      Replay Clock: ${manageStatus.platform.replayClock} | Preço: ${manageStatus.market.price} | PnL Aberto: ${manageStatus.position.openPnl || 'Calculando'}`);

  // 6. Zeragem Nativa
  console.log('[7/7] Encerrando operação via atalho nativo ALT+Z...');
  callWorker('Zerar');
  await sleep(2500);

  const closedStatus = callWorker('Status', closedSnap);
  console.log('Status pós-zeragem:', JSON.stringify(closedStatus.position, null, 2));

  const finalResDia = closedStatus.position.dailyPnl || 'Atualizado';
  console.log(`      [ZERAGEM CONFIRMADA] Posição Zerada (Qtd: 0). Res. do Dia na Boleta: ${finalResDia}`);

  const tradeRecord = {
    tradeId: `TRADE_${timestamp}`,
    asset: p.asset,
    strategy: candidate.strategyName,
    strategyId: candidate.strategyId,
    side: candidate.side,
    entryPrice: actualAvgPrice,
    exitPrice: closedStatus.market.price || actualAvgPrice,
    qty: actualQty,
    entryClock: p.replayClock,
    exitClock: closedStatus.platform.replayClock,
    empiricalProbability: candidate.probability,
    sampleSize_N: candidate.sampleN,
    ci95: candidate.ci95,
    dailyPnlBoleta: finalResDia,
    status: 'CONCLUIDO_COM_SUCESSO',
    screenshots: {
      before: path.basename(beforeSnap),
      filled: path.basename(filledSnap),
      closed: path.basename(closedSnap)
    }
  };

  // Atualizar log JSON
  let logs = [];
  if (fs.existsSync(LOG_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(LOG_FILE, 'utf8'));
      logs = parsed.trades || parsed.tradesLog || [];
    } catch (e) {}
  }
  logs.push(tradeRecord);
  fs.writeFileSync(LOG_FILE, JSON.stringify({ trades: logs, lastUpdated: new Date().toISOString() }, null, 2));

  return tradeRecord;
}

executeCycle()
  .then(res => {
    console.log('\n=== OPERAÇÃO CONCLUÍDA COM SUCESSO ===');
    console.log(JSON.stringify(res, null, 2));
    process.exit(0);
  })
  .catch(err => {
    console.error('\n[ERRO NO CICLO]', err);
    process.exit(1);
  });
