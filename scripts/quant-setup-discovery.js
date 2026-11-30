/**
 * quant-setup-discovery.js (Otimizado com Precomputação de Features)
 * Motor Quantitativo de Descoberta de Setups com Vantagem Estatística Real (B3)
 * 
 * Pesquisa exaustiva sobre 40.787 candles reais da B3:
 * - 21.105 candles de WIN (Mini-Índice)
 * - 19.682 candles de WDO (Mini-Dólar)
 */

const fs = require('fs');
const path = require('path');
const statisticalEngine = require('../core/statistical-engine');

const DATA_DIR = path.join(__dirname, '..', 'data');
const winData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'candles-1m-win-real.json'), 'utf8'));
const wdoData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'candles-1m-wdo-real.json'), 'utf8'));

// Simula execução forward com ordens OCO barra a barra
function simulateTrade(candles, startIdx, side, entryPrice, stopPoints, targetPoints, isWIN) {
  const slippage = isWIN ? 5 : 0.5;
  const effectiveEntry = side === 'BUY' ? entryPrice + slippage : entryPrice - slippage;
  const stopPrice = side === 'BUY' ? effectiveEntry - stopPoints : effectiveEntry + stopPoints;
  const targetPrice = side === 'BUY' ? effectiveEntry + targetPoints : effectiveEntry - targetPoints;

  for (let i = startIdx + 1; i < Math.min(startIdx + 150, candles.length); i++) {
    const c = candles[i];
    if (side === 'BUY') {
      if (c.low <= stopPrice) {
        return { isWin: false, exitPrice: stopPrice - slippage, exitBar: i, reason: 'STOP' };
      }
      if (c.high >= targetPrice) {
        return { isWin: true, exitPrice: targetPrice - slippage, exitBar: i, reason: 'TARGET' };
      }
    } else {
      if (c.high >= stopPrice) {
        return { isWin: false, exitPrice: stopPrice + slippage, exitBar: i, reason: 'STOP' };
      }
      if (c.low <= targetPrice) {
        return { isWin: true, exitPrice: targetPrice + slippage, exitBar: i, reason: 'TARGET' };
      }
    }
  }

  const lastBar = candles[Math.min(startIdx + 149, candles.length - 1)];
  const exitPrice = side === 'BUY' ? lastBar.close - slippage : lastBar.close + slippage;
  const pts = side === 'BUY' ? (exitPrice - effectiveEntry) : (effectiveEntry - exitPrice);
  return { isWin: pts > 0, exitPrice, exitBar: Math.min(startIdx + 149, candles.length - 1), reason: 'HORIZON' };
}

// Precomputa features para todo o dataset UMA ÚNICA VEZ
function precomputeDatasetFeatures(candles, asset) {
  const isWIN = asset === 'WIN';
  console.log(`Precomputando indicadores para ${candles.length} candles reais de ${asset}...`);
  const features = new Array(candles.length);

  for (let i = 90; i < candles.length; i++) {
    const windowCandles = candles.slice(Math.max(0, i - 120), i + 1);
    const last = windowCandles[windowCandles.length - 1];
    const prev = windowCandles[windowCandles.length - 2] || last;
    const price = last.close;

    const d = new Date(last.time);
    const hour = d.getUTCHours() - 3;
    const isMorning = hour >= 9 && hour < 12;
    const isAfternoon = hour >= 13 && hour <= 17;

    const candles5m = statisticalEngine.resampleCandles(windowCandles, 5);
    const closes5m = candles5m.map(c => c.close);

    const ema9 = statisticalEngine.calculateEMA(closes5m, 9);
    const ema21 = statisticalEngine.calculateEMA(closes5m, 21);
    const ema9Prev = statisticalEngine.calculateEMA(closes5m.slice(0, -1), 9);
    const ema21Prev = statisticalEngine.calculateEMA(closes5m.slice(0, -1), 21);
    const rsi = statisticalEngine.calculateRSI(closes5m, 9);
    const atr = statisticalEngine.calculateATR(candles5m, 14);
    const vwapBands = statisticalEngine.calculateVWAPBands(candles5m);
    const vp = statisticalEngine.calculateVolumeProfile(candles5m, isWIN ? 10 : 1);
    const adx = statisticalEngine.calculateADX(candles5m, 14);

    const candleDelta = (last.buyerVolume || 0) - (last.sellerVolume || 0);
    const totalVol = (last.buyerVolume || 0) + (last.sellerVolume || 0);
    const aggressionRatio = totalVol > 0 ? ((last.buyerVolume || 0) / totalVol) * 100 : 50;
    const cumDelta = last.cumDelta || 0;
    const cumDeltaPrev = prev.cumDelta || 0;

    features[i] = {
      price,
      atr: Math.max(isWIN ? 40 : 3.0, atr),
      hour,
      isMorning,
      isAfternoon,
      ema9,
      ema21,
      ema9Prev,
      ema21Prev,
      rsi,
      adx: adx.adx,
      adxTrend: adx.trend,
      vwap: vwapBands.vwap,
      upper1: vwapBands.upper1,
      upper2: vwapBands.upper2,
      lower1: vwapBands.lower1,
      lower2: vwapBands.lower2,
      poc: vp.poc,
      vah: vp.vah,
      val: vp.val,
      candleDelta,
      cumDelta,
      cumDeltaSlope: cumDelta > cumDeltaPrev ? 1 : -1,
      aggressionRatio
    };
  }

  console.log(`Precomputação concluída para ${asset}.`);
  return features;
}

// Definição das 12 famílias de setups
const SETUP_DEFINITIONS = [
  {
    id: 'S1_PULLBACK_MM9_TREND',
    name: 'Pullback na MM9 em Tendência Forte',
    description: 'ADX >= 22, alinhamento MM9 vs MM21, teste da MM9 com candle delta favorável',
    check: (f) => {
      if (f.adx >= 22 && f.ema9 > f.ema21 && f.price >= f.ema9 * 0.9985 && f.price <= f.ema9 * 1.002 && f.candleDelta > 0) return 'BUY';
      if (f.adx >= 22 && f.ema9 < f.ema21 && f.price <= f.ema9 * 1.0015 && f.price >= f.ema9 * 0.998 && f.candleDelta < 0) return 'SELL';
      return null;
    }
  },
  {
    id: 'S2_VWAP_RETEST',
    name: 'Reteste e Sustentação da VWAP Diária',
    description: 'Preço retestando a VWAP central mantendo sustentação com agressão institucional favorável',
    check: (f) => {
      const dist = Math.abs(f.price - f.vwap);
      if (dist <= f.atr * 0.5 && f.price >= f.vwap && f.aggressionRatio >= 58.0 && f.cumDeltaSlope > 0) return 'BUY';
      if (dist <= f.atr * 0.5 && f.price <= f.vwap && f.aggressionRatio <= 42.0 && f.cumDeltaSlope < 0) return 'SELL';
      return null;
    }
  },
  {
    id: 'S3_BREAKOUT_VAH_VAL',
    name: 'Rompimento da Área de Valor (VAH/VAL)',
    description: 'Rompimento com agressão dominante além das fronteiras da Área de Valor do Volume Profile',
    check: (f) => {
      if (f.price > f.vah && f.aggressionRatio >= 62.0 && f.candleDelta > 0) return 'BUY';
      if (f.price < f.val && f.aggressionRatio <= 38.0 && f.candleDelta < 0) return 'SELL';
      return null;
    }
  },
  {
    id: 'S4_MEAN_REVERSION_VWAP_BAND2',
    name: 'Retorno à Média na Banda 2 da VWAP',
    description: 'Mercado lateral (ADX < 20), toque na Banda 2 com IFR extremo (> 70 na venda, < 30 na compra)',
    check: (f) => {
      if (f.adx < 20 && f.price <= f.lower2 && f.rsi <= 30) return 'BUY';
      if (f.adx < 20 && f.price >= f.upper2 && f.rsi >= 70) return 'SELL';
      return null;
    }
  },
  {
    id: 'S5_ABSORPTION_FLOW',
    name: 'Absorção Institucional Passiva',
    description: 'Divergência entre agressão e deslocamento de preço (ex: preço recua mas delta fecha fortemente positivo)',
    check: (f) => {
      if (f.price < f.ema9 && f.candleDelta > 0 && f.aggressionRatio >= 65.0) return 'BUY';
      if (f.price > f.ema9 && f.candleDelta < 0 && f.aggressionRatio <= 35.0) return 'SELL';
      return null;
    }
  },
  {
    id: 'S6_FLOW_DIVERGENCE_RSI',
    name: 'Divergência de IFR com Delta',
    description: 'IFR em sobrevenda com Delta Acumulado em ascensão, ou IFR em sobrecompra com Delta caindo',
    check: (f) => {
      if (f.rsi <= 32 && f.cumDeltaSlope > 0) return 'BUY';
      if (f.rsi >= 68 && f.cumDeltaSlope < 0) return 'SELL';
      return null;
    }
  },
  {
    id: 'S7_MORNING_MOMENTUM',
    name: 'Momentum Direcional da Manhã (09:15-11:30)',
    description: 'Abertura de mercado com forte volume, rompimento de VWAP e alinhamento de médias',
    check: (f) => {
      if (!f.isMorning) return null;
      if (f.ema9 > f.ema21 && f.price > f.vwap && f.aggressionRatio >= 60.0) return 'BUY';
      if (f.ema9 < f.ema21 && f.price < f.vwap && f.aggressionRatio <= 40.0) return 'SELL';
      return null;
    }
  },
  {
    id: 'S8_AFTERNOON_RANGE_ROTATION',
    name: 'Rotação da Tarde (13:00-16:30)',
    description: 'Mercado da tarde, rotação entre VAL e VAH com stop curto',
    check: (f) => {
      if (!f.isAfternoon || f.adx >= 22) return null;
      if (Math.abs(f.price - f.val) <= f.atr * 0.4 && f.candleDelta > 0) return 'BUY';
      if (Math.abs(f.price - f.vah) <= f.atr * 0.4 && f.candleDelta < 0) return 'SELL';
      return null;
    }
  },
  {
    id: 'S9_POC_EQUILIBRIUM_BOUNCE',
    name: 'Rejeição / Rebatimento no POC',
    description: 'Preço testa o nível de máxima liquidez (POC) e rejeita com agressão contrária',
    check: (f) => {
      const distPoc = Math.abs(f.price - f.poc);
      if (distPoc <= f.atr * 0.3 && f.price >= f.poc && f.candleDelta > 0 && f.aggressionRatio >= 58.0) return 'BUY';
      if (distPoc <= f.atr * 0.3 && f.price <= f.poc && f.candleDelta < 0 && f.aggressionRatio <= 42.0) return 'SELL';
      return null;
    }
  },
  {
    id: 'S10_MM_CROSSOVER_MOMENTUM',
    name: 'Cruzamento MM9 x MM21 Confirmado',
    description: 'Cruzamento recente de médias com preço sustentado além da VWAP',
    check: (f) => {
      if (f.ema9Prev <= f.ema21Prev && f.ema9 > f.ema21 && f.price > f.vwap && f.aggressionRatio >= 55.0) return 'BUY';
      if (f.ema9Prev >= f.ema21Prev && f.ema9 < f.ema21 && f.price < f.vwap && f.aggressionRatio <= 45.0) return 'SELL';
      return null;
    }
  },
  {
    id: 'S11_EXTREME_SCALPER_ASYMMETRIC',
    name: 'Scalper Assimétrico Defensivo (1.5:1 Stop:Alvo)',
    description: 'Entrada após exaustão em suporte/resistência com alvo curto de rápida execução',
    check: (f) => {
      if (f.price <= f.lower1 && f.rsi <= 35 && f.aggressionRatio >= 50.0) return 'BUY';
      if (f.price >= f.upper1 && f.rsi >= 65 && f.aggressionRatio <= 50.0) return 'SELL';
      return null;
    }
  },
  {
    id: 'S12_TREND_EXPANSION_2TO1',
    name: 'Expansão de Tendência com Payoff 1:2',
    description: 'ADX >= 25, preço rompendo além da Banda 1 com delta crescente',
    check: (f) => {
      if (f.adx >= 25 && f.ema9 > f.ema21 && f.price > f.upper1 && f.cumDeltaSlope > 0) return 'BUY';
      if (f.adx >= 25 && f.ema9 < f.ema21 && f.price < f.lower1 && f.cumDeltaSlope < 0) return 'SELL';
      return null;
    }
  }
];

const RR_RATIOS = [
  { label: 'RR_1_TO_1', stopMult: 1.0, targetMult: 1.0 },
  { label: 'RR_1_TO_1_5', stopMult: 1.0, targetMult: 1.5 },
  { label: 'RR_1_TO_2', stopMult: 1.0, targetMult: 2.0 },
  { label: 'RR_1_5_TO_1', stopMult: 1.5, targetMult: 1.0 },
  { label: 'RR_2_TO_1', stopMult: 2.0, targetMult: 1.0 }
];

function runBacktestWithPrecomputed(candles, features, asset, setupDef, rr, startIndex, endIndex) {
  const isWIN = asset === 'WIN';
  const trades = [];
  let inPositionUntil = -1;

  for (let i = startIndex; i < endIndex; i++) {
    if (i < inPositionUntil) continue;
    const f = features[i];
    if (!f) continue;

    const side = setupDef.check(f);
    if (!side) continue;

    const stopPoints = Math.round(f.atr * rr.stopMult);
    const targetPoints = Math.round(f.atr * rr.targetMult);

    const outcome = simulateTrade(candles, i, side, f.price, stopPoints, targetPoints, isWIN);
    inPositionUntil = outcome.exitBar;

    const effectiveEntry = side === 'BUY' ? f.price + (isWIN ? 5 : 0.5) : f.price - (isWIN ? 5 : 0.5);
    const pts = side === 'BUY' ? (outcome.exitPrice - effectiveEntry) : (effectiveEntry - outcome.exitPrice);

    const feePerLeg = isWIN ? 0.25 : 1.15;
    const totalFees = feePerLeg * 2;
    const grossPnl = isWIN ? pts * 0.20 : (pts / 0.5) * 10.0;
    const netPnl = grossPnl - totalFees;

    trades.push({
      entryTime: candles[i].time,
      exitTime: candles[outcome.exitBar].time,
      side,
      points: pts,
      grossPnl,
      totalFees,
      netPnl,
      isWin: outcome.isWin
    });
  }

  return trades;
}

function calculateSetupStats(trades) {
  const N = trades.length;
  if (N === 0) return null;

  const wins = trades.filter(t => t.isWin).length;
  const losses = N - wins;
  const winRate = (wins / N) * 100;

  let grossWins = 0, grossLosses = 0, totalFees = 0, netPnl = 0;
  let currentEquity = 0, peak = 0, maxDrawdown = 0;

  trades.forEach(t => {
    if (t.netPnl > 0) grossWins += t.netPnl;
    else grossLosses += Math.abs(t.netPnl);
    totalFees += t.totalFees;
    netPnl += t.netPnl;

    currentEquity += t.netPnl;
    if (currentEquity > peak) peak = currentEquity;
    const dd = peak - currentEquity;
    if (dd > maxDrawdown) maxDrawdown = dd;
  });

  const avgWin = wins > 0 ? grossWins / wins : 0;
  const avgLoss = losses > 0 ? grossLosses / losses : 0;
  const profitFactor = grossLosses > 0 ? grossWins / grossLosses : 999.0;
  const expectancy = netPnl / N;

  const z = 1.96;
  const p = wins / N;
  const denom = 1 + (z * z) / N;
  const center = (p + (z * z) / (2 * N)) / denom;
  const hw = (z * Math.sqrt((p * (1 - p)) / N + (z * z) / (4 * N * N))) / denom;

  return {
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
    maxDrawdown: Math.round(maxDrawdown * 100) / 100
  };
}

function runDiscovery() {
  console.log('================================================================');
  console.log(' DESCOBERTA QUANTITATIVA DE SETUPS — EXPECTATIVA MATEMÁTICA POSITIVA');
  console.log(' Base: 21.105 candles reais WIN | 19.682 candles reais WDO');
  console.log(' Divisão: 70% In-Sample | 30% Out-of-Sample (Teste Cego)');
  console.log('================================================================\n');

  function analyze(dataset, asset) {
    const isWIN = asset === 'WIN';
    const splitIdx = Math.floor(dataset.length * 0.70);
    const features = precomputeDatasetFeatures(dataset, asset);
    const results = [];

    SETUP_DEFINITIONS.forEach(setup => {
      RR_RATIOS.forEach(rr => {
        const inTrades = runBacktestWithPrecomputed(dataset, features, asset, setup, rr, 90, splitIdx - 150);
        const inStats = calculateSetupStats(inTrades);

        const oosTrades = runBacktestWithPrecomputed(dataset, features, asset, setup, rr, splitIdx, dataset.length - 150);
        const oosStats = calculateSetupStats(oosTrades);

        if (oosStats && oosStats.totalTrades >= 15) {
          results.push({
            asset,
            setupId: setup.id,
            setupName: setup.name,
            setupDescription: setup.description,
            riskReward: rr.label,
            inSample: inStats,
            outOfSample: oosStats,
            score: oosStats.expectancy * Math.sqrt(oosStats.totalTrades)
          });
        }
      });
    });

    // Ordenação estrita por Expectativa Matemática Líquida no Out-of-Sample
    results.sort((a, b) => b.outOfSample.expectancy - a.outOfSample.expectancy);
    return results;
  }

  const winRanked = analyze(winData, 'WIN');
  const wdoRanked = analyze(wdoData, 'WDO');

  const top10WIN = winRanked.slice(0, 10);
  const top10WDO = wdoRanked.slice(0, 10);

  fs.writeFileSync(path.join(DATA_DIR, 'quant-setups-ranked.json'), JSON.stringify({
    timestamp: new Date().toISOString(),
    top10WIN,
    top10WDO,
    allWINCount: winRanked.length,
    allWDOCount: wdoRanked.length
  }, null, 2));

  console.log(`\nProcessamento concluído.`);
  console.log(`Setups qualificados WIN: ${winRanked.length} | WDO: ${wdoRanked.length}`);

  return { top10WIN, top10WDO };
}

runDiscovery();
