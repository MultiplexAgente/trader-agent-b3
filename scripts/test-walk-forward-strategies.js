/**
 * test-walk-forward-strategies.js
 * Teste Walk-Forward Independente em Período Estritamente Posterior
 * 
 * Avalia individualmente as 3 estratégias quantitativas:
 * - Estratégia 1: WIN — Rompimento VAH/VAL (Stop 2 ATR / Alvo 1 ATR)
 * - Estratégia 2: WIN — Momentum da Manhã (Stop 1 ATR / Alvo 2 ATR)
 * - Estratégia 3: WDO — Rejeição no POC (Stop 2 ATR / Alvo 1 ATR)
 * 
 * Regras:
 * - Período posterior não utilizado na seleção (últimos 25% mais recentes da base real B3)
 * - Simulação com slippage (WIN: 5 pts, WDO: 0.5 pt por perna)
 * - Custos regulatórios B3 deduzidos
 * - Relatório individual detalhado por estratégia
 * - Critério de Habilitação: Expectativa Matemática Líquida estritamente positiva (E > 0)
 */

const fs = require('fs');
const path = require('path');
const statisticalEngine = require('../core/statistical-engine');

const DATA_DIR = path.join(__dirname, '..', 'data');
const winData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'candles-1m-win-real.json'), 'utf8'));
const wdoData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'candles-1m-wdo-real.json'), 'utf8'));

function simulateTrade(candles, startIdx, side, entryPrice, stopPoints, targetPoints, isWIN) {
  const slippage = isWIN ? 5 : 0.5;
  const effectiveEntry = side === 'BUY' ? entryPrice + slippage : entryPrice - slippage;
  const stopPrice = side === 'BUY' ? effectiveEntry - stopPoints : effectiveEntry + stopPoints;
  const targetPrice = side === 'BUY' ? effectiveEntry + targetPoints : effectiveEntry - targetPoints;

  for (let i = startIdx + 1; i < Math.min(startIdx + 180, candles.length); i++) {
    const c = candles[i];
    if (side === 'BUY') {
      if (c.low <= stopPrice) return { isWin: false, exitPrice: stopPrice - slippage, exitBar: i, reason: 'STOP' };
      if (c.high >= targetPrice) return { isWin: true, exitPrice: targetPrice - slippage, exitBar: i, reason: 'TARGET' };
    } else {
      if (c.high >= stopPrice) return { isWin: false, exitPrice: stopPrice + slippage, exitBar: i, reason: 'STOP' };
      if (c.low <= targetPrice) return { isWin: true, exitPrice: targetPrice + slippage, exitBar: i, reason: 'TARGET' };
    }
  }

  const lastBar = candles[Math.min(startIdx + 179, candles.length - 1)];
  const exitPrice = side === 'BUY' ? lastBar.close - slippage : lastBar.close + slippage;
  const pts = side === 'BUY' ? (exitPrice - effectiveEntry) : (effectiveEntry - exitPrice);
  return { isWin: pts > 0, exitPrice, exitBar: Math.min(startIdx + 179, candles.length - 1), reason: 'HORIZON' };
}

function precomputeFeatures(candles, asset) {
  const isWIN = asset === 'WIN';
  const features = new Array(candles.length);

  for (let i = 90; i < candles.length; i++) {
    const windowCandles = candles.slice(Math.max(0, i - 120), i + 1);
    const last = windowCandles[windowCandles.length - 1];
    const prev = windowCandles[windowCandles.length - 2] || last;
    const price = last.close;

    const d = new Date(last.time);
    const hour = d.getUTCHours() - 3;
    const minute = d.getUTCMinutes();
    const isMorningWindow = (hour === 9 && minute >= 15) || hour === 10 || (hour === 11 && minute <= 30);

    const candles5m = statisticalEngine.resampleCandles(windowCandles, 5);
    const closes5m = candles5m.map(c => c.close);

    const ema9 = statisticalEngine.calculateEMA(closes5m, 9);
    const ema21 = statisticalEngine.calculateEMA(closes5m, 21);
    const atr = statisticalEngine.calculateATR(candles5m, 14);
    const vwapBands = statisticalEngine.calculateVWAPBands(candles5m);
    const vp = statisticalEngine.calculateVolumeProfile(candles5m, isWIN ? 10 : 1);

    const candleDelta = (last.buyerVolume || 0) - (last.sellerVolume || 0);
    const totalVol = (last.buyerVolume || 0) + (last.sellerVolume || 0);
    const aggressionRatio = totalVol > 0 ? ((last.buyerVolume || 0) / totalVol) * 100 : 50;

    features[i] = {
      price,
      atr: Math.max(isWIN ? 40 : 3.0, atr),
      isMorningWindow,
      ema9,
      ema21,
      vwap: vwapBands.vwap,
      poc: vp.poc,
      vah: vp.vah,
      val: vp.val,
      candleDelta,
      aggressionRatio
    };
  }
  return features;
}

function testStrategyPosterior(candles, features, asset, stratId, evaluateFn, stopMult, targetMult, startIdx, endIdx) {
  const isWIN = asset === 'WIN';
  const trades = [];
  let inPositionUntil = -1;

  for (let i = startIdx; i < endIdx; i++) {
    if (i < inPositionUntil) continue;
    const f = features[i];
    if (!f) continue;

    const side = evaluateFn(f);
    if (!side) continue;

    const stopPoints = Math.round(f.atr * stopMult);
    const targetPoints = Math.round(f.atr * targetMult);

    const outcome = simulateTrade(candles, i, side, f.price, stopPoints, targetPoints, isWIN);
    inPositionUntil = outcome.exitBar;

    const effectiveEntry = side === 'BUY' ? f.price + (isWIN ? 5 : 0.5) : f.price - (isWIN ? 5 : 0.5);
    const pts = side === 'BUY' ? (outcome.exitPrice - effectiveEntry) : (effectiveEntry - outcome.exitPrice);

    const feePerLeg = isWIN ? 0.25 : 1.15;
    const totalFees = feePerLeg * 2;
    const grossPnl = isWIN ? pts * 0.20 : (pts / 0.5) * 10.0;
    const netPnl = grossPnl - totalFees;

    trades.push({
      stratId,
      entryTime: candles[i].time,
      exitTime: candles[outcome.exitBar].time,
      side,
      entryPrice: f.price,
      exitPrice: outcome.exitPrice,
      points: pts,
      grossPnl: Math.round(grossPnl * 100) / 100,
      totalFees,
      netPnl: Math.round(netPnl * 100) / 100,
      isWin: outcome.isWin
    });
  }

  // Estatísticas
  const N = trades.length;
  if (N === 0) return { totalTrades: 0, expectancy: 0 };

  const wins = trades.filter(t => t.isWin).length;
  const losses = N - wins;
  const winRate = (wins / N) * 100;

  let grossWins = 0, grossLosses = 0, totalFees = 0, netPnl = 0;
  let currentEquity = 0, peak = 0, maxDrawdown = 0;
  let currentLossStreak = 0, maxLossStreak = 0;

  trades.forEach(t => {
    if (t.netPnl > 0) {
      grossWins += t.netPnl;
      currentLossStreak = 0;
    } else {
      grossLosses += Math.abs(t.netPnl);
      currentLossStreak++;
      if (currentLossStreak > maxLossStreak) maxLossStreak = currentLossStreak;
    }
    totalFees += t.totalFees;
    netPnl += t.netPnl;

    currentEquity += t.netPnl;
    if (currentEquity > peak) peak = currentEquity;
    const dd = peak - currentEquity;
    if (dd > maxDrawdown) maxDrawdown = dd;
  });

  const avgWin = wins > 0 ? grossWins / wins : 0;
  const avgLoss = losses > 0 ? grossLosses / losses : 0;
  const expectancy = netPnl / N;
  const profitFactor = grossLosses > 0 ? grossWins / grossLosses : 999.0;

  // Wilson Score IC 95%
  const z = 1.96;
  const p = wins / N;
  const denom = 1 + (z * z) / N;
  const center = (p + (z * z) / (2 * N)) / denom;
  const hw = (z * Math.sqrt((p * (1 - p)) / N + (z * z) / (4 * N * N))) / denom;

  return {
    stratId,
    totalTrades: N,
    wins,
    losses,
    winRate: Math.round(winRate * 10) / 10,
    ci95: [Math.round(Math.max(0, (center - hw) * 100) * 10) / 10, Math.round(Math.min(100, (center + hw) * 100) * 10) / 10],
    avgWin: Math.round(avgWin * 100) / 100,
    avgLoss: Math.round(avgLoss * 100) / 100,
    expectancy: Math.round(expectancy * 100) / 100,
    profitFactor: Math.round(profitFactor * 100) / 100,
    netPnl: Math.round(netPnl * 100) / 100,
    maxDrawdown: Math.round(maxDrawdown * 100) / 100,
    maxLossStreak,
    isPositiveExpectancy: expectancy > 0,
    tradesSample: trades.slice(0, 5)
  };
}

function runPosteriorWalkForward() {
  console.log('================================================================');
  console.log(' TESTE WALK-FORWARD EM PERÍODO POSTERIOR ESTRITO (TESTE CEGO)');
  console.log(' Período: Últimos 25% da base real B3 (Novembro/2026)');
  console.log('================================================================\n');

  // Precomputa features
  const winFeatures = precomputeFeatures(winData, 'WIN');
  const wdoFeatures = precomputeFeatures(wdoData, 'WDO');

  // Período estritamente posterior: 75% a 100% dos dados
  const winStartPosterior = Math.floor(winData.length * 0.75);
  const wdoStartPosterior = Math.floor(wdoData.length * 0.75);

  console.log(`WIN Período Posterior: ${winData[winStartPosterior].time} até ${winData[winData.length - 1].time} (${winData.length - winStartPosterior} candles)`);
  console.log(`WDO Período Posterior: ${wdoData[wdoStartPosterior].time} até ${wdoData[wdoData.length - 1].time} (${wdoData.length - wdoStartPosterior} candles)\n`);

  // 1. Estratégia 1: WIN — Rompimento VAH/VAL (Stop 2 ATR / Alvo 1 ATR)
  const strat1Eval = (f) => {
    if (f.price > f.vah && f.aggressionRatio >= 62.0 && f.candleDelta > 0) return 'BUY';
    if (f.price < f.val && f.aggressionRatio <= 38.0 && f.candleDelta < 0) return 'SELL';
    return null;
  };
  const strat1Results = testStrategyPosterior(winData, winFeatures, 'WIN', 'STRAT_WIN_BREAKOUT_VAH_VAL', strat1Eval, 2.0, 1.0, winStartPosterior, winData.length - 150);

  // 2. Estratégia 2: WIN — Momentum da Manhã (Stop 1 ATR / Alvo 2 ATR)
  const strat2Eval = (f) => {
    if (!f.isMorningWindow) return null;
    if (f.price > f.vwap && f.ema9 > f.ema21 && f.aggressionRatio >= 60.0) return 'BUY';
    if (f.price < f.vwap && f.ema9 < f.ema21 && f.aggressionRatio <= 40.0) return 'SELL';
    return null;
  };
  const strat2Results = testStrategyPosterior(winData, winFeatures, 'WIN', 'STRAT_WIN_MORNING_MOMENTUM', strat2Eval, 1.0, 2.0, winStartPosterior, winData.length - 150);

  // 3. Estratégia 3: WDO — Rejeição no POC (Stop 2 ATR / Alvo 1 ATR)
  const strat3Eval = (f) => {
    const distPoc = Math.abs(f.price - f.poc);
    if (distPoc > f.atr * 0.3) return null;
    if (f.price >= f.poc && f.aggressionRatio >= 58.0 && f.candleDelta > 0) return 'BUY';
    if (f.price <= f.poc && f.aggressionRatio <= 42.0 && f.candleDelta < 0) return 'SELL';
    return null;
  };
  const strat3Results = testStrategyPosterior(wdoData, wdoFeatures, 'WDO', 'STRAT_WDO_POC_REJECTION', strat3Eval, 2.0, 1.0, wdoStartPosterior, wdoData.length - 150);

  const report = {
    timestamp: new Date().toISOString(),
    winPeriod: { start: winData[winStartPosterior].time, end: winData[winData.length - 1].time, candles: winData.length - winStartPosterior },
    wdoPeriod: { start: wdoData[wdoStartPosterior].time, end: wdoData[wdoData.length - 1].time, candles: wdoData.length - wdoStartPosterior },
    strategies: {
      STRAT_WIN_BREAKOUT_VAH_VAL: strat1Results,
      STRAT_WIN_MORNING_MOMENTUM: strat2Results,
      STRAT_WDO_POC_REJECTION: strat3Results
    }
  };

  fs.writeFileSync(path.join(DATA_DIR, 'walk-forward-posterior-results.json'), JSON.stringify(report, null, 2));

  console.log('Resultados do Teste Walk-Forward Posterior:');
  console.log('\n1. WIN: Rompimento VAH/VAL (Stop 2 ATR / Alvo 1 ATR):');
  console.log(`   Trades: ${strat1Results.totalTrades} | Win Rate: ${strat1Results.winRate}% (IC95: [${strat1Results.ci95[0]}%, ${strat1Results.ci95[1]}%])`);
  console.log(`   Expectativa: R$ ${strat1Results.expectancy}/trade | Profit Factor: ${strat1Results.profitFactor} | Net: R$ ${strat1Results.netPnl}`);
  console.log(`   Expectativa Positiva? ${strat1Results.isPositiveExpectancy ? 'SIM (HABILITADO)' : 'NÃO (BLOQUEADO)'}`);

  console.log('\n2. WIN: Momentum da Manhã (Stop 1 ATR / Alvo 2 ATR):');
  console.log(`   Trades: ${strat2Results.totalTrades} | Win Rate: ${strat2Results.winRate}% (IC95: [${strat2Results.ci95[0]}%, ${strat2Results.ci95[1]}%])`);
  console.log(`   Expectativa: R$ ${strat2Results.expectancy}/trade | Profit Factor: ${strat2Results.profitFactor} | Net: R$ ${strat2Results.netPnl}`);
  console.log(`   Expectativa Positiva? ${strat2Results.isPositiveExpectancy ? 'SIM (HABILITADO)' : 'NÃO (BLOQUEADO)'}`);

  console.log('\n3. WDO: Rejeição no POC (Stop 2 ATR / Alvo 1 ATR):');
  console.log(`   Trades: ${strat3Results.totalTrades} | Win Rate: ${strat3Results.winRate}% (IC95: [${strat3Results.ci95[0]}%, ${strat3Results.ci95[1]}%])`);
  console.log(`   Expectativa: R$ ${strat3Results.expectancy}/trade | Profit Factor: ${strat3Results.profitFactor} | Net: R$ ${strat3Results.netPnl}`);
  console.log(`   Expectativa Positiva? ${strat3Results.isPositiveExpectancy ? 'SIM (HABILITADO)' : 'NÃO (BLOQUEADO)'}`);

  return report;
}

runPosteriorWalkForward();
