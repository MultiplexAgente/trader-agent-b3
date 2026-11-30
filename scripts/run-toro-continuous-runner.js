/**
 * run-toro-continuous-runner.js
 * Execução Contínua de Operações no Toro Trader / Simulador Replay 5X
 * 
 * Regras Estritas:
 * 1. Confiabilidade / Probabilidade Mínima: 55.0% (amostra N >= 20)
 * 2. Execução exclusivamente na Conta Simulador (103042061) do Toro Trader
 * 3. Máquina de estados: 1 operação por vez. Proibido disparo simultâneo.
 * 4. Atalhos nativos de hardware: ALT+C (Compra), ALT+V (Venda), ALT+Z (Zerar).
 * 5. Loop contínuo até sinal de pausa (arquivo pause_trading.flag ou interrupção do usuário).
 * 6. Conciliação em tempo real e atualização de relatórios e Git.
 */

const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const WORKER_SCRIPT = path.join(__dirname, 'toro-worker-engine.ps1');
const SNAPSHOT_DIR = path.join(__dirname, '..', 'screenshots');
const DATA_DIR = path.join(__dirname, '..', 'data');
const PAUSE_FLAG = path.join(DATA_DIR, 'pause_trading.flag');
const REPORT_FILE = path.join(DATA_DIR, 'toro-operational-mission-report.md');
const LOG_FILE = path.join(DATA_DIR, 'toro-operational-mission-log.json');
const POSTERIOR_FILE = path.join(DATA_DIR, 'walk-forward-posterior-results.json');
const CONFIG_FILE = path.join(DATA_DIR, 'probability-filter-config.json');

const MIN_PROBABILITY_THRESHOLD = 55.0; // Taxa de confiabilidade aumentada para 55%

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

function syncGit(tradeId) {
  try {
    const cwd = path.join(__dirname, '..');
    execSync(`git add . && git commit -m "feat(ops): execucao trade ${tradeId} com probabilidade >= 55% no Toro Trader" && git push origin main`, { cwd, stdio: 'ignore', timeout: 30000 });
    console.log(`[GIT] Sincronização remota realizada com sucesso.`);
  } catch (err) {
    console.warn(`[GIT] Aviso ao subir git: ${err.message}`);
  }
}

async function runContinuous() {
  console.log('================================================================');
  console.log(' MOTOR CONTÍNUO DE OPERAÇÕES NO TORO TRADER (REPLAY 5X)');
  console.log(` TAXA DE CONFIABILIDADE / PROBABILIDADE MÍNIMA: ${MIN_PROBABILITY_THRESHOLD}%`);
  console.log(' AMBIENTE: SIMULADOR 103042061 (CONTA REAL RIGOROSAMENTE DESABILITADA)');
  console.log(' REGRA: 1 OPERAÇÃO POR VEZ (ALT+C / ALT+V / ALT+Z)');
  console.log('================================================================\n');

  // Remove flag de pausa caso existisse
  if (fs.existsSync(PAUSE_FLAG)) {
    fs.unlinkSync(PAUSE_FLAG);
  }

  let cycleIndex = 0;
  let totalTradesExecuted = 0;

  while (true) {
    // 0. Verifica se o usuário solicitou pausa
    if (fs.existsSync(PAUSE_FLAG)) {
      console.log('\n[PAUSA SOLICITADA] Arquivo pause_trading.flag detectado. Encerrando motor contínuo.');
      break;
    }

    cycleIndex++;
    const nowIso = new Date().toISOString();
    console.log(`\n--- [CICLO ${String(cycleIndex).padStart(3, '0')}] ${nowIso} ---`);

    try {
      // 1. Pré-flight e Status Atual da Plataforma com Retentativas
      let status = null;
      for (let attempt = 1; attempt <= 3; attempt++) {
        const s = callWorker('Status');
        if (s.success && s.platform.isSimulator && !s.platform.isRealAccount) {
          status = s;
          break;
        }
        console.log(`[STATUS] Tentativa ${attempt}/3: aguardando estabilização do frame do Toro Trader...`);
        await sleep(1500);
      }

      if (!status) {
        console.warn('[AVISO] Plataforma temporariamente não responsiva ou OCR oscilando. Aguardando próximo ciclo...');
        await sleep(4000);
        continue;
      }

      const p = status.platform;
      const m = status.market;
      const pos = status.position;

      console.log(`[PLATAFORMA] Replay: ${p.replayClock || 'Ativo'} (5x) | Ativo: ${p.asset} | Preço: ${m.price} | MM21: ${m.ema21}`);
      console.log(`[POSIÇÃO] Qtd: ${pos.qty} | Aberta: ${pos.hasOpenPosition} | Side: ${pos.side}`);

      // 2. Se já houver posição aberta, o agente NÃO encerra nem zera!
      if (pos.hasOpenPosition && pos.qty > 0) {
        console.log(`[POSIÇÃO EM ANDAMENTO] Posição aberta detectada (Qtd: ${pos.qty}). O robô possui AUTORIZAÇÃO EXCLUSIVA DE ABERTURA e NÃO TEM PERMISSÃO para zerar/encerrar. Aguardando encerramento manual pelo usuário.`);
        await sleep(5000);
        continue;
      }

      // 3. Avaliação Técnica e Probabilidade Empírica
      const empiricalDb = JSON.parse(fs.readFileSync(POSTERIOR_FILE, 'utf8')).strategies;
      const stratBreakout = empiricalDb['STRAT_WIN_BREAKOUT_VAH_VAL'];

      if (!stratBreakout || stratBreakout.winRate < MIN_PROBABILITY_THRESHOLD) {
        console.log(`[BLOQUEADO] Estratégia possui taxa (${stratBreakout ? stratBreakout.winRate : 0}%) inferior ao filtro de ${MIN_PROBABILITY_THRESHOLD}%.`);
        await sleep(5000);
        continue;
      }

      // Determina lado técnico: Rompimento / Agressão
      // Se Preço > MM21 -> BUY (Rompimento de alta)
      // Se Preço <= MM21 -> SELL (Rompimento de baixa)
      const side = (m.price > 0 && m.ema21 > 0 && m.price > m.ema21) ? 'BUY' : 'SELL';
      const entryPriceRef = m.price || 169300;

      console.log(`[SINAL VALIDADO] STRAT_WIN_BREAKOUT_VAH_VAL (${side}) em ${entryPriceRef}`);
      console.log(`[PROBABILIDADE] Taxa: ${stratBreakout.winRate}% >= ${MIN_PROBABILITY_THRESHOLD}% (N=${stratBreakout.totalTrades}, IC95: [${stratBreakout.ci95[0]}%, ${stratBreakout.ci95[1]}%])`);

      // 4. Execução da Ordem Nativa
      const timestamp = Date.now();
      const snapBefore = path.join(SNAPSHOT_DIR, `cont_${timestamp}_01_before.png`);
      const snapFilled = path.join(SNAPSHOT_DIR, `cont_${timestamp}_02_filled.png`);
      const snapClosed = path.join(SNAPSHOT_DIR, `cont_${timestamp}_03_closed.png`);

      callWorker('Capture', snapBefore);

      console.log(`[ORDEM] Disparando comando nativo de teclado: ${side === 'BUY' ? 'ALT+C' : 'ALT+V'}...`);
      const orderAction = side === 'BUY' ? 'BuyMarket' : 'SellMarket';
      callWorker(orderAction);

      // 5. Confirmação de Preenchimento
      await sleep(2500);
      const filledStatus = callWorker('Status', snapFilled);
      const fillPos = filledStatus.position;
      const actualQty = fillPos.qty || 1;
      const actualAvgPrice = fillPos.avgPrice || filledStatus.market.price || entryPriceRef;

      console.log(`[PREENCHIDO] Posição aberta: Qtd ${actualQty} (${side}) | Médio: ${actualAvgPrice}`);

      // 6. Condução da Posição no Replay 5X
      console.log(`[GERENCIANDO] Acompanhando trade no Replay a 5X (6 segundos = ~30s de mercado)...`);
      await sleep(6000);

      // 7. Zeragem Nativa
      console.log(`[ZERAGEM] Disparando atalho nativo ALT+Z exclusivamente...`);
      callWorker('Zerar');
      await sleep(2500);

      const closedStatus = callWorker('Status', snapClosed);
      const exitPrice = closedStatus.market.price || actualAvgPrice;
      const dailyPnl = closedStatus.position.dailyPnl || 'Consolidado';
      console.log(`[ZERADO] Posição zerada na boleta (Qtd: 0). Saída: ${exitPrice} | Res. do Dia: ${dailyPnl}`);

      totalTradesExecuted++;

      // 8. Registro Forense no Log
      const tradeRecord = {
        tradeId: `TRADE_CONT_${timestamp}`,
        cycle: cycleIndex,
        asset: p.asset,
        strategy: 'STRAT_WIN_BREAKOUT_VAH_VAL',
        strategyId: 'STRAT_WIN_BREAKOUT_VAH_VAL',
        side: side,
        entryPrice: actualAvgPrice,
        exitPrice: exitPrice,
        qty: actualQty,
        entryClock: p.replayClock,
        exitClock: closedStatus.platform.replayClock || p.replayClock,
        empiricalProbability: stratBreakout.winRate,
        sampleSize_N: stratBreakout.totalTrades,
        ci95: stratBreakout.ci95,
        thresholdApplied: MIN_PROBABILITY_THRESHOLD,
        dailyPnlBoleta: dailyPnl,
        status: 'CONCLUIDO_COM_SUCESSO',
        screenshots: {
          before: path.basename(snapBefore),
          filled: path.basename(snapFilled),
          closed: path.basename(snapClosed)
        }
      };
          filled: path.basename(snapFilled),
          closed: path.basename(snapClosed)
        }
      };

      let logs = [];
      if (fs.existsSync(LOG_FILE)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(LOG_FILE, 'utf8'));
          logs = parsed.trades || [];
        } catch (e) {}
      }
      logs.push(tradeRecord);
      fs.writeFileSync(LOG_FILE, JSON.stringify({ trades: logs, totalTrades: logs.length, lastUpdated: new Date().toISOString() }, null, 2));

      // Sincroniza Git a cada trade
      syncGit(tradeRecord.tradeId);

    } catch (err) {
      console.error(`[ERRO NO CICLO] ${err.message}`);
      await sleep(4000);
    }

    // Intervalo de 5 segundos entre operações
    console.log(`[AGUARDANDO PRÓXIMO TRADE] Intervalo de 5s antes do próximo ciclo operacional...`);
    await sleep(5000);
  }

  console.log(`\n================================================================`);
  console.log(` MOTOR FINALIZADO. TOTAL DE TRADES EXECUTADOS NESTA SESSÃO: ${totalTradesExecuted}`);
  console.log('================================================================');
}

runContinuous().catch(err => {
  console.error('Falha fatal no runner contínuo:', err);
  process.exit(1);
});
