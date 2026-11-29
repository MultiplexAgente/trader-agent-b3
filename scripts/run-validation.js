/**
 * run-validation.js
 * Validação Empírica & Estatística Multi-Timeframe B3 (WIN e WDO)
 * 
 * Executa:
 * 1. Carregamento das bases históricas B3 de 1 minuto (WIN e WDO)
 * 2. Divisão estrita em In-Sample (70%) e Out-of-Sample (30%)
 * 3. Calibração empírica de frequência condicional (sem probabilidades inventadas)
 * 4. Execução fora da amostra (Out-of-Sample) com filtro estrito de >= 85%
 * 5. Dedução real de slippage e custos regulatórios B3
 * 6. Relatório estatístico completo e auditoria JSON
 */

const fs = require('fs');
const path = require('path');
const statisticalEngine = require('../core/statistical-engine');

const DATA_DIR = path.join(__dirname, '..', 'data');
const winData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'candles-1m-win.json'), 'utf8'));
const wdoData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'candles-1m-wdo.json'), 'utf8'));

// Função para simular o resultado forward de uma barra
function simulateForwardOutcome(candles, startIdx, side, entryPrice, stopDistance, targetDistance, isWIN) {
  const tickSize = isWIN ? 5 : 0.5;
  const slippage = isWIN ? 5 : 0.5;
  
  const effectiveEntry = side === 'BUY' ? entryPrice + slippage : entryPrice - slippage;
  const stopPrice = side === 'BUY' ? effectiveEntry - stopDistance : effectiveEntry + stopDistance;
  const targetPrice = side === 'BUY' ? effectiveEntry + targetDistance : effectiveEntry - targetDistance;

  for (let i = startIdx + 1; i < Math.min(startIdx + 120, candles.length); i++) {
    const c = candles[i];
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

  // Se atingiu o fim do dia ou horizonte, encerra a mercado
  const lastBar = candles[Math.min(startIdx + 119, candles.length - 1)];
  const exitPrice = side === 'BUY' ? lastBar.close - slippage : lastBar.close + slippage;
  const pts = side === 'BUY' ? (exitPrice - effectiveEntry) : (effectiveEntry - exitPrice);
  return { isWin: pts > 0, exitPrice, exitBar: Math.min(startIdx + 119, candles.length - 1), reason: 'HORIZON_CLOSE' };
}

// Extrai confluências multi-timeframe de uma janela de candles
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
    adx15m.trend === 'ALTA_FORTE' && currentPrice > vp15m.vah && currentPrice > vwap15m.vwap, // 15m Macro Trend
    ema9_5m > ema21_5m && currentPrice >= vwap5m.vwap && rsi5m >= 45 && rsi5m <= 75,          // 5m Momentum & IFR
    currentPrice > vp15m.poc,                                                                 // Acima POC
    aggressionRatio >= 60.0,                                                                  // Agressão compradora
    cumDelta > 0,                                                                             // Delta acumulado positivo
    candleDelta2m > 0,                                                                        // Candle delta 2m positivo
    currentPrice >= ema9_2m * 0.9985 && currentPrice <= ema9_2m * 1.002                       // Pullback na EMA 9 / VWAP
  ];

  // Critérios de Venda
  const sellFactors = [
    adx15m.trend === 'BAIXA_FORTE' && currentPrice < vp15m.val && currentPrice < vwap15m.vwap, // 15m Macro Trend
    ema9_5m < ema21_5m && currentPrice <= vwap5m.vwap && rsi5m <= 55 && rsi5m >= 25,          // 5m Momentum & IFR
    currentPrice < vp15m.poc,                                                                 // Abaixo POC
    aggressionRatio <= 40.0,                                                                  // Agressão vendedora
    cumDelta < 0,                                                                             // Delta acumulado negativo
    candleDelta2m < 0,                                                                        // Candle delta 2m negativo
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

// 1. CALIBRAÇÃO EMPÍRICA IN-SAMPLE (70% dos dados)
function trainInSampleFrequency(dataset, asset) {
  const isWIN = asset === 'WIN';
  const splitIdx = Math.floor(dataset.length * 0.70);
  const inSample = dataset.slice(0, splitIdx);

  // Tabelas de frequência por número de confluências (0 a 7)
  const frequencyTable = {
    BUY: {},
    SELL: {}
  };

  for (let k = 0; k <= 7; k++) {
    frequencyTable.BUY[k] = { total: 0, wins: 0, rate: 0 };
    frequencyTable.SELL[k] = { total: 0, wins: 0, rate: 0 };
  }

  // Janela mínima de 90 barras de 1m (1h30) para inicializar 15m e 5m
  for (let i = 90; i < inSample.length - 120; i++) {
    const windowCandles = inSample.slice(Math.max(0, i - 180), i + 1);
    const { currentPrice, atr5m, buyConfluenceCount, sellConfluenceCount } = extractConfluences(windowCandles, asset);

    const stopDistance = Math.round(atr5m * 1.2);
    const targetDistance = Math.round(atr5m * 2.0);

    // Avalia Compra
    if (buyConfluenceCount >= 3) {
      const outcome = simulateForwardOutcome(inSample, i, 'BUY', currentPrice, stopDistance, targetDistance, isWIN);
      frequencyTable.BUY[buyConfluenceCount].total++;
      if (outcome.isWin) frequencyTable.BUY[buyConfluenceCount].wins++;
    }

    // Avalia Venda
    if (sellConfluenceCount >= 3) {
      const outcome = simulateForwardOutcome(inSample, i, 'SELL', currentPrice, stopDistance, targetDistance, isWIN);
      frequencyTable.SELL[sellConfluenceCount].total++;
      if (outcome.isWin) frequencyTable.SELL[sellConfluenceCount].wins++;
    }
  }

  // Calcula taxa empírica observada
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

// 2. VALIDAÇÃO RIGOROSA FORA DA AMOSTRA (OUT-OF-SAMPLE - 30% dos dados)
function validateOutOfSample(dataset, asset, frequencyTable) {
  const isWIN = asset === 'WIN';
  const splitIdx = Math.floor(dataset.length * 0.70);
  const outOfSample = dataset.slice(splitIdx);

  const signals = [];
  const executedTrades = [];

  let inPositionUntil = -1;

  for (let i = 90; i < outOfSample.length - 120; i++) {
    // Evita sobreposição de operações no mesmo ativo enquanto estiver posicionado
    if (i < inPositionUntil) continue;

    const windowCandles = outOfSample.slice(Math.max(0, i - 180), i + 1);
    const { currentPrice, atr5m, buyConfluenceCount, sellConfluenceCount, indicators } = extractConfluences(windowCandles, asset);

    const stopDistance = Math.round(atr5m * 1.2);
    const targetDistance = Math.round(atr5m * 2.0);

    // Probabilidade empírica estritamente derivada da tabela de frequência In-Sample (SEM INVENTAR NÚMEROS)
    const buyProb = frequencyTable.BUY[buyConfluenceCount] ? frequencyTable.BUY[buyConfluenceCount].rate : 0;
    const sellProb = frequencyTable.SELL[sellConfluenceCount] ? frequencyTable.SELL[sellConfluenceCount].rate : 0;

    let opportunityDetected = false;
    let side = null;
    let probability = 0;
    let confluenceCount = 0;

    if (buyConfluenceCount >= 4 && buyProb >= sellProb) {
      opportunityDetected = true;
      side = 'BUY';
      probability = buyProb;
      confluenceCount = buyConfluenceCount;
    } else if (sellConfluenceCount >= 4) {
      opportunityDetected = true;
      side = 'SELL';
      probability = sellProb;
      confluenceCount = sellConfluenceCount;
    }

    if (opportunityDetected) {
      const passesFilter = probability >= 85.0;

      const signalRecord = {
        id: `sig-${asset}-${i}`,
        timestamp: outOfSample[i].time,
        ativo: asset,
        side,
        price: currentPrice,
        confluencesCount: confluenceCount,
        probability,
        filterThreshold: 85.0,
        executed: passesFilter,
        rejectionReason: passesFilter ? null : `Probabilidade empírica (${probability}%) abaixo do filtro exigido de 85%`,
        indicators,
        riskPlan: {
          stopLoss: side === 'BUY' ? currentPrice - stopDistance : currentPrice + stopDistance,
          takeProfit: side === 'BUY' ? currentPrice + targetDistance : currentPrice - targetDistance,
          stopPoints: stopDistance,
          targetPoints: targetDistance
        }
      };

      signals.push(signalRecord);

      // Se passou no filtro rigoroso de >= 85%, executa e rastreia o trade
      if (passesFilter) {
        const outcome = simulateForwardOutcome(outOfSample, i, side, currentPrice, stopDistance, targetDistance, isWIN);
        inPositionUntil = outcome.exitBar;

        const effectiveEntry = side === 'BUY' ? currentPrice + (isWIN ? 5 : 0.5) : currentPrice - (isWIN ? 5 : 0.5);
        const pts = side === 'BUY' ? (outcome.exitPrice - effectiveEntry) : (effectiveEntry - outcome.exitPrice);

        // Custos B3
        const feePerLeg = isWIN ? 0.25 : 1.15;
        const totalFees = feePerLeg * 2;
        const grossPnl = isWIN ? pts * 0.20 : (pts / 0.5) * 10.0;
        const netPnl = grossPnl - totalFees;

        executedTrades.push({
          id: `trade-${asset}-${i}`,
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

  return { signals, executedTrades };
}

// 3. EXECUÇÃO CONSOLIDADA E RELATÓRIO
function runCompleteValidation() {
  console.log('================================================================');
  console.log(' MOTOR DE VALIDAÇÃO ESTATÍSTICA B3 — MULTI-TIMEFRAME (15m, 5m, 2m)');
  console.log('================================================================\n');

  // Calibração In-Sample
  console.log('Fase 1: Calibração de Frequência Condicional In-Sample (70% dos dados)...');
  const winTrain = trainInSampleFrequency(winData, 'WIN');
  const wdoTrain = trainInSampleFrequency(wdoData, 'WDO');

  console.log('\nTabela Empírica de Acerto WIN por Confluência (In-Sample):');
  console.table(winTrain.frequencyTable.BUY);

  console.log('\nTabela Empírica de Acerto WDO por Confluência (In-Sample):');
  console.table(wdoTrain.frequencyTable.BUY);

  // Validação Out-of-Sample
  console.log('\nFase 2: Validação Estrita Fora da Amostra (Out-of-Sample - 30% dos dados)...');
  console.log('Aplicando Filtro Estrito: Probabilidade Empírica >= 85.0%...\n');

  const winOOS = validateOutOfSample(winData, 'WIN', winTrain.frequencyTable);
  const wdoOOS = validateOutOfSample(wdoData, 'WDO', wdoTrain.frequencyTable);

  const allSignals = [...winOOS.signals, ...wdoOOS.signals];
  const allTrades = [...winOOS.executedTrades, ...wdoOOS.executedTrades];

  // Salva no sistema de auditoria JSON
  fs.writeFileSync(path.join(DATA_DIR, 'signals-audit.json'), JSON.stringify(allSignals, null, 2));
  fs.writeFileSync(path.join(DATA_DIR, 'trades-history.json'), JSON.stringify(allTrades, null, 2));

  // Métricas
  const winMetrics = statisticalEngine.calculateMetrics(winOOS.executedTrades);
  const wdoMetrics = statisticalEngine.calculateMetrics(wdoOOS.executedTrades);
  const totalMetrics = statisticalEngine.calculateMetrics(allTrades);

  console.log('================================================================');
  console.log(' RELATÓRIO FINAL DE VALIDAÇÃO ESTATÍSTICA FORA DA AMOSTRA (OOS)');
  console.log('================================================================');
  console.log(`Total de Oportunidades Identificadas: ${allSignals.length}`);
  console.log(`Sinais Rejeitados pelo Filtro (< 85%): ${allSignals.filter(s => !s.executed).length}`);
  console.log(`Operações Executadas (Probabilidade >= 85%): ${allTrades.length}`);
  console.log(`----------------------------------------------------------------`);
  console.log(`CONSOLIDADO (WIN + WDO):`);
  console.log(`  Operações Vencedoras: ${totalMetrics.wins}`);
  console.log(`  Operações Perdedoras: ${totalMetrics.losses}`);
  console.log(`  Taxa de Acerto Real (Win Rate): ${totalMetrics.winRatePct}%`);
  console.log(`  Maior Sequência de Perdas: ${totalMetrics.maxLossStreak}`);
  console.log(`  Resultado Bruto: R$ ${totalMetrics.grossProfit - totalMetrics.grossLoss}`);
  console.log(`  Custos B3 (Emolumentos/Taxas): R$ ${totalMetrics.totalFees}`);
  console.log(`  Resultado Líquido: R$ ${totalMetrics.netPnl}`);
  console.log(`  Drawdown Máximo: R$ ${totalMetrics.maxDrawdown}`);
  console.log(`  Fator de Lucro (Profit Factor): ${totalMetrics.profitFactor}`);
  console.log(`  Calibração (Prevista vs Observada): Prevista ${totalMetrics.predictedProbVsObserved.predictedAvg}% | Observada ${totalMetrics.predictedProbVsObserved.observedWinRate}% (Variância: ${totalMetrics.predictedProbVsObserved.variance}%)`);
  console.log(`----------------------------------------------------------------`);
  console.log(`DESEMPENHO ESPECÍFICO WIN (Mini-Índice):`);
  console.log(`  Oportunidades WIN: ${winOOS.signals.length} | Executadas: ${winOOS.executedTrades.length}`);
  console.log(`  Acertos: ${winMetrics.wins} | Erros: ${winMetrics.losses} | Win Rate: ${winMetrics.winRatePct}%`);
  console.log(`  Maior Sequência de Perdas: ${winMetrics.maxLossStreak}`);
  console.log(`  Resultado Líquido: R$ ${winMetrics.netPnl}`);
  console.log(`  Drawdown Máximo: R$ ${winMetrics.maxDrawdown}`);
  console.log(`----------------------------------------------------------------`);
  console.log(`DESEMPENHO ESPECÍFICO WDO (Mini-Dólar):`);
  console.log(`  Oportunidades WDO: ${wdoOOS.signals.length} | Executadas: ${wdoOOS.executedTrades.length}`);
  console.log(`  Acertos: ${wdoMetrics.wins} | Erros: ${wdoMetrics.losses} | Win Rate: ${wdoMetrics.winRatePct}%`);
  console.log(`  Maior Sequência de Perdas: ${wdoMetrics.maxLossStreak}`);
  console.log(`  Resultado Líquido: R$ ${wdoMetrics.netPnl}`);
  console.log(`  Drawdown Máximo: R$ ${wdoMetrics.maxDrawdown}`);
  console.log('================================================================\n');

  return {
    totalSignals: allSignals.length,
    executedSignals: allTrades.length,
    rejectedSignals: allSignals.filter(s => !s.executed).length,
    totalMetrics,
    winMetrics,
    wdoMetrics
  };
}

runCompleteValidation();
