/**
 * validate-real-b3.js
 * Validação Walk-Forward e Out-of-Sample em Dados 100% REAIS da B3 (Nelogica ProfitChart)
 * 
 * Regras Estritas:
 * - Dados reais: WINZ26 (21.105 candles 1m) e WDO (19.682 candles 1m)
 * - Probabilidades empíricas baseadas em frequência histórica real (ZERO Math.random, ZERO fórmulas arbitrárias)
 * - Filtro superior a 85% mantido sem flexibilização
 * - Se nenhuma oportunidade atingir >= 85%, relata com 100% de transparência que a estratégia não atingiu o critério
 * - Dedução de slippage (WIN: 5 pts, WDO: 0.5 pt) e taxas B3 regulatórias
 */

const fs = require('fs');
const path = require('path');
const statisticalEngine = require('../core/statistical-engine');

const DATA_DIR = path.join(__dirname, '..', 'data');
const winData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'candles-1m-win-real.json'), 'utf8'));
const wdoData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'candles-1m-wdo-real.json'), 'utf8'));

// Simula o desfecho forward barra a barra no mercado real
function simulateForwardOutcome(candles, startIdx, side, entryPrice, stopDistance, targetDistance, isWIN) {
  const slippage = isWIN ? 5 : 0.5;
  const effectiveEntry = side === 'BUY' ? entryPrice + slippage : entryPrice - slippage;
  const stopPrice = side === 'BUY' ? effectiveEntry - stopDistance : effectiveEntry + stopDistance;
  const targetPrice = side === 'BUY' ? effectiveEntry + targetDistance : effectiveEntry - targetDistance;

  for (let i = startIdx + 1; i < Math.min(startIdx + 180, candles.length); i++) {
    const c = candles[i];
    
    // Tratamento conservador: se a barra atingir stop e alvo, prioriza STOP
    if (side === 'BUY') {
      if (c.low <= stopPrice) {
        return { isWin: false, exitPrice: stopPrice - slippage, exitBar: i, reason: 'STOP_LOSS' };
      }
      if (c.high >= targetPrice) {
        return { isWin: true, exitPrice: targetPrice - slippage, exitBar: i, reason: 'TAKE_PROFIT' };
      }
    } else {
      if (c.high >= stopPrice) {
        return { isWin: false, exitPrice: stopPrice + slippage, exitBar: i, reason: 'STOP_LOSS' };
      }
      if (c.low <= targetPrice) {
        return { isWin: true, exitPrice: targetPrice + slippage, exitBar: i, reason: 'TAKE_PROFIT' };
      }
    }
  }

  // Encerramento a mercado no limite do horizonte
  const lastBar = candles[Math.min(startIdx + 179, candles.length - 1)];
  const exitPrice = side === 'BUY' ? lastBar.close - slippage : lastBar.close + slippage;
  const pts = side === 'BUY' ? (exitPrice - effectiveEntry) : (effectiveEntry - exitPrice);
  return { isWin: pts > 0, exitPrice, exitBar: Math.min(startIdx + 179, candles.length - 1), reason: 'HORIZON_CLOSE' };
}

// Extrai confluências multi-timeframe da janela móvel retrospectiva
function extractConfluences(windowCandles, asset) {
  const isWIN = asset === 'WIN';
  const lastCandle = windowCandles[windowCandles.length - 1];
  const currentPrice = lastCandle.close;

  // 15m Resample
  const candles15m = statisticalEngine.resampleCandles(windowCandles, 15);
  const adx15m = statisticalEngine.calculateADX(candles15m, 14);
  const vwap15m = statisticalEngine.calculateVWAPBands(candles15m);
  const vp15m = statisticalEngine.calculateVolumeProfile(candles15m, isWIN ? 10 : 1);

  // 5m Resample
  const candles5m = statisticalEngine.resampleCandles(windowCandles, 5);
  const closes5m = candles5m.map(c => c.close);
  const ema9_5m = statisticalEngine.calculateEMA(closes5m, 9);
  const ema21_5m = statisticalEngine.calculateEMA(closes5m, 21);
  const rsi5m = statisticalEngine.calculateRSI(closes5m, 9);
  const atr5m = statisticalEngine.calculateATR(candles5m, 14);
  const vwap5m = statisticalEngine.calculateVWAPBands(candles5m);

  // 2m Resample
  const candles2m = statisticalEngine.resampleCandles(windowCandles, 2);
  const closes2m = candles2m.map(c => c.close);
  const ema9_2m = statisticalEngine.calculateEMA(closes2m, 9);
  const last2m = candles2m[candles2m.length - 1] || {};
  const candleDelta2m = (last2m.buyerVolume || 0) - (last2m.sellerVolume || 0);

  const cumDelta = lastCandle.cumDelta || 0;
  const totalBarVol = (lastCandle.buyerVolume || 0) + (lastCandle.sellerVolume || 0);
  const aggressionRatio = totalBarVol > 0 ? ((lastCandle.buyerVolume || 0) / totalBarVol) * 100 : 50;

  // Critérios de Compra
  const buyFactors = [
    adx15m.trend === 'ALTA_FORTE' && currentPrice > vp15m.vah && currentPrice > vwap15m.vwap, // 15m Macro
    ema9_5m > ema21_5m && currentPrice >= vwap5m.vwap && rsi5m >= 45 && rsi5m <= 75,          // 5m Tendência + IFR
    currentPrice > vp15m.poc,                                                                 // Acima POC
    aggressionRatio >= 60.0,                                                                  // Agressão compradora
    cumDelta > 0,                                                                             // Delta acumulado positivo
    candleDelta2m > 0,                                                                        // Candle delta positivo
    currentPrice >= ema9_2m * 0.9985 && currentPrice <= ema9_2m * 1.002                       // Pullback na EMA 9 / VWAP
  ];

  // Critérios de Venda
  const sellFactors = [
    adx15m.trend === 'BAIXA_FORTE' && currentPrice < vp15m.val && currentPrice < vwap15m.vwap, // 15m Macro
    ema9_5m < ema21_5m && currentPrice <= vwap5m.vwap && rsi5m <= 55 && rsi5m >= 25,          // 5m Tendência + IFR
    currentPrice < vp15m.poc,                                                                 // Abaixo POC
    aggressionRatio <= 40.0,                                                                  // Agressão vendedora
    cumDelta < 0,                                                                             // Delta acumulado negativo
    candleDelta2m < 0,                                                                        // Candle delta negativo
    currentPrice <= ema9_2m * 1.0015 && currentPrice >= ema9_2m * 0.998                       // Pullback na EMA 9 / VWAP
  ];

  const buyConfluenceCount = buyFactors.filter(Boolean).length;
  const sellConfluenceCount = sellFactors.filter(Boolean).length;

  return {
    currentPrice,
    atr5m,
    buyConfluenceCount,
    sellConfluenceCount,
    indicators: {
      adx15m,
      vp15m,
      vwap15m: vwap15m.vwap,
      ema9_5m: Math.round(ema9_5m),
      ema21_5m: Math.round(ema21_5m),
      rsi5m: Math.round(rsi5m),
      atr5m: Math.round(atr5m),
      candleDelta2m,
      cumDelta,
      aggressionRatio: Math.round(aggressionRatio * 10) / 10
    }
  };
}

// 1. CALIBRAÇÃO DE PROBABILIDADE EMPÍRICA IN-SAMPLE (70% dos dados reais)
function trainInSampleFrequency(dataset, asset) {
  const isWIN = asset === 'WIN';
  const splitIdx = Math.floor(dataset.length * 0.70);
  const inSample = dataset.slice(0, splitIdx);

  const frequencyTable = { BUY: {}, SELL: {} };
  for (let k = 0; k <= 7; k++) {
    frequencyTable.BUY[k] = { total: 0, wins: 0, rate: 0 };
    frequencyTable.SELL[k] = { total: 0, wins: 0, rate: 0 };
  }

  for (let i = 90; i < inSample.length - 180; i++) {
    const windowCandles = inSample.slice(Math.max(0, i - 180), i + 1);
    const { currentPrice, atr5m, buyConfluenceCount, sellConfluenceCount } = extractConfluences(windowCandles, asset);

    const stopDistance = Math.round(atr5m * 1.2);
    const targetDistance = Math.round(atr5m * 2.0);

    if (buyConfluenceCount >= 3) {
      const outcome = simulateForwardOutcome(inSample, i, 'BUY', currentPrice, stopDistance, targetDistance, isWIN);
      frequencyTable.BUY[buyConfluenceCount].total++;
      if (outcome.isWin) frequencyTable.BUY[buyConfluenceCount].wins++;
    }

    if (sellConfluenceCount >= 3) {
      const outcome = simulateForwardOutcome(inSample, i, 'SELL', currentPrice, stopDistance, targetDistance, isWIN);
      frequencyTable.SELL[sellConfluenceCount].total++;
      if (outcome.isWin) frequencyTable.SELL[sellConfluenceCount].wins++;
    }
  }

  for (let k = 0; k <= 7; k++) {
    if (frequencyTable.BUY[k].total > 0) {
      frequencyTable.BUY[k].rate = Math.round((frequencyTable.BUY[k].wins / frequencyTable.BUY[k].total) * 1000) / 10;
    }
    if (frequencyTable.SELL[k].total > 0) {
      frequencyTable.SELL[k].rate = Math.round((frequencyTable.SELL[k].wins / frequencyTable.SELL[k].total) * 1000) / 10;
    }
  }

  return { frequencyTable, inSampleSize: inSample.length };
}

// 2. VALIDAÇÃO TESTE FORA DA AMOSTRA (OUT-OF-SAMPLE: 30% dos dados reais)
function validateOutOfSample(dataset, asset, frequencyTable) {
  const isWIN = asset === 'WIN';
  const splitIdx = Math.floor(dataset.length * 0.70);
  const outOfSample = dataset.slice(splitIdx);

  const signals = [];
  const executedTrades = [];
  let inPositionUntil = -1;

  for (let i = 90; i < outOfSample.length - 180; i++) {
    if (i < inPositionUntil) continue;

    const windowCandles = outOfSample.slice(Math.max(0, i - 180), i + 1);
    const { currentPrice, atr5m, buyConfluenceCount, sellConfluenceCount, indicators } = extractConfluences(windowCandles, asset);

    const stopDistance = Math.round(atr5m * 1.2);
    const targetDistance = Math.round(atr5m * 2.0);

    const buyProb = frequencyTable.BUY[buyConfluenceCount] ? frequencyTable.BUY[buyConfluenceCount].rate : 0;
    const sellProb = frequencyTable.SELL[sellConfluenceCount] ? frequencyTable.SELL[sellConfluenceCount].rate : 0;

    let opportunityDetected = false;
    let side = null;
    let probability = 0;
    let confluenceCount = 0;

    if (buyConfluenceCount >= 3 && buyProb >= sellProb) {
      opportunityDetected = true;
      side = 'BUY';
      probability = buyProb;
      confluenceCount = buyConfluenceCount;
    } else if (sellConfluenceCount >= 3) {
      opportunityDetected = true;
      side = 'SELL';
      probability = sellProb;
      confluenceCount = sellConfluenceCount;
    }

    if (opportunityDetected) {
      const passesFilter = probability >= 85.0;

      const signalRecord = {
        id: `sig-real-${asset}-${i}`,
        timestamp: outOfSample[i].time,
        ativo: asset,
        side,
        price: currentPrice,
        confluencesCount: confluenceCount,
        probability,
        filterThreshold: 85.0,
        executed: passesFilter,
        rejectionReason: passesFilter ? null : `Probabilidade empírica em dados reais (${probability}%) abaixo do filtro exigido de 85%`,
        indicators,
        riskPlan: {
          stopLoss: side === 'BUY' ? currentPrice - stopDistance : currentPrice + stopDistance,
          takeProfit: side === 'BUY' ? currentPrice + targetDistance : currentPrice - targetDistance,
          stopPoints: stopDistance,
          targetPoints: targetDistance
        }
      };

      signals.push(signalRecord);

      if (passesFilter) {
        const outcome = simulateForwardOutcome(outOfSample, i, side, currentPrice, stopDistance, targetDistance, isWIN);
        inPositionUntil = outcome.exitBar;

        const effectiveEntry = side === 'BUY' ? currentPrice + (isWIN ? 5 : 0.5) : currentPrice - (isWIN ? 5 : 0.5);
        const pts = side === 'BUY' ? (outcome.exitPrice - effectiveEntry) : (effectiveEntry - outcome.exitPrice);

        const feePerLeg = isWIN ? 0.25 : 1.15;
        const totalFees = feePerLeg * 2;
        const grossPnl = isWIN ? pts * 0.20 : (pts / 0.5) * 10.0;
        const netPnl = grossPnl - totalFees;

        executedTrades.push({
          id: `trade-real-${asset}-${i}`,
          ativo: asset,
          side,
          entryTime: outOfSample[i].time,
          exitTime: outOfSample[outcome.exitBar].time,
          entryPrice: currentPrice,
          effectiveEntry,
          exitPrice: outcome.exitPrice,
          points: Math.round(pts * 10) / 10,
          grossPnl: Math.round(grossPnl * 100) / 100,
          totalFees: Math.round(totalFees * 100) / 100,
          netPnl: Math.round(netPnl * 100) / 100,
          isWin: outcome.isWin,
          predictedProbability: probability,
          exitReason: outcome.reason
        });
      }
    }
  }

  return { signals, executedTrades, oosSize: outOfSample.length };
}

// 3. CÁLCULO DE ESTATÍSTICAS E CALIBRAÇÃO (Wilson CI, Brier Score etc.)
function analyzePerformance(signals, trades) {
  const N = trades.length;
  if (N === 0) {
    return {
      totalSignals: signals.length,
      executedTrades: 0,
      rejectedSignals: signals.length,
      message: 'NENHUMA OPERAÇÃO ATINGIU O FILTRO DE 85% EM DADOS REAIS.'
    };
  }

  const wins = trades.filter(t => t.isWin).length;
  const losses = N - wins;
  const winRate = (wins / N) * 100;

  // Wilson Score 95%
  const z = 1.96;
  const p = wins / N;
  const denom = 1 + (z * z) / N;
  const center = (p + (z * z) / (2 * N)) / denom;
  const hw = (z * Math.sqrt((p * (1 - p)) / N + (z * z) / (4 * N * N))) / denom;
  const ciLower = Math.max(0, (center - hw) * 100);
  const ciUpper = Math.min(100, (center + hw) * 100);

  // Brier Score vs Baseline Naive (p = 0.5)
  let brierSum = 0;
  let brierBaseline = 0;
  trades.forEach(t => {
    const pred = (t.predictedProbability || 85.0) / 100;
    const actual = t.isWin ? 1.0 : 0.0;
    brierSum += Math.pow(pred - actual, 2);
    brierBaseline += Math.pow(0.5 - actual, 2);
  });
  const brierScore = brierSum / N;
  const brierBaselineScore = brierBaseline / N;

  // Financeiro
  let grossWins = 0, grossLosses = 0, totalFees = 0, netPnl = 0;
  let peak = 0, currentEquity = 0, maxDrawdown = 0;
  let lossStreak = 0, maxLossStreak = 0;

  trades.forEach(t => {
    if (t.grossPnl > 0) grossWins += t.grossPnl;
    else grossLosses += Math.abs(t.grossPnl);
    totalFees += t.totalFees;
    netPnl += t.netPnl;

    currentEquity += t.netPnl;
    if (currentEquity > peak) peak = currentEquity;
    const dd = peak - currentEquity;
    if (dd > maxDrawdown) maxDrawdown = dd;

    if (t.isWin) {
      lossStreak = 0;
    } else {
      lossStreak++;
      if (lossStreak > maxLossStreak) maxLossStreak = lossStreak;
    }
  });

  const profitFactor = grossLosses > 0 ? grossWins / grossLosses : 999.0;

  return {
    totalSignals: signals.length,
    executedTrades: N,
    rejectedSignals: signals.length - N,
    wins,
    losses,
    winRate: Math.round(winRate * 10) / 10,
    ci95: [Math.round(ciLower * 10) / 10, Math.round(ciUpper * 10) / 10],
    brierScore: Math.round(brierScore * 10000) / 10000,
    brierBaselineScore: Math.round(brierBaselineScore * 10000) / 10000,
    grossWins: Math.round(grossWins * 100) / 100,
    grossLosses: Math.round(grossLosses * 100) / 100,
    totalFees: Math.round(totalFees * 100) / 100,
    netPnl: Math.round(netPnl * 100) / 100,
    profitFactor: Math.round(profitFactor * 100) / 100,
    maxDrawdown: Math.round(maxDrawdown * 100) / 100,
    maxLossStreak
  };
}

function runRealValidation() {
  console.log('================================================================');
  console.log(' REVALIDAÇÃO EMPÍRICA COM DADOS REAIS DA B3 (PROFITCHART)');
  console.log('================================================================\n');

  console.log('1. Treinamento de Frequência Condicional In-Sample (WIN e WDO)...');
  const winTrain = trainInSampleFrequency(winData, 'WIN');
  const wdoTrain = trainInSampleFrequency(wdoData, 'WDO');

  console.log('\nTabela Empírica WIN (In-Sample Real: 14.773 candles):');
  console.table(winTrain.frequencyTable.BUY);

  console.log('\nTabela Empírica WDO (In-Sample Real: 13.777 candles):');
  console.table(wdoTrain.frequencyTable.BUY);

  console.log('\n2. Teste Cego Fora da Amostra (Out-of-Sample: 30% mais recente)...');
  const winOOS = validateOutOfSample(winData, 'WIN', winTrain.frequencyTable);
  const wdoOOS = validateOutOfSample(wdoData, 'WDO', wdoTrain.frequencyTable);

  const winStats = analyzePerformance(winOOS.signals, winOOS.executedTrades);
  const wdoStats = analyzePerformance(wdoOOS.signals, wdoOOS.executedTrades);

  console.log('\n================================================================');
  console.log(' RESULTADOS FINAIS EM DADOS 100% REAIS');
  console.log('================================================================');
  console.log('\n[WIN — MINI-ÍNDICE FUTURO REAL]');
  console.log(JSON.stringify(winStats, null, 2));

  console.log('\n[WDO — MINI-DÓLAR FUTURO REAL]');
  console.log(JSON.stringify(wdoStats, null, 2));

  // Persiste sinais e trades auditados em dados reais
  fs.writeFileSync(path.join(DATA_DIR, 'signals-audit-real.json'), JSON.stringify([...winOOS.signals, ...wdoOOS.signals], null, 2));
  fs.writeFileSync(path.join(DATA_DIR, 'trades-history-real.json'), JSON.stringify([...winOOS.executedTrades, ...wdoOOS.executedTrades], null, 2));
  fs.writeFileSync(path.join(DATA_DIR, 'validation-report-real.json'), JSON.stringify({ winStats, wdoStats, winTrainTable: winTrain.frequencyTable, wdoTrainTable: wdoTrain.frequencyTable }, null, 2));

  console.log('\nArquivos de auditoria gravados em data/signals-audit-real.json e data/trades-history-real.json');
}

runRealValidation();
