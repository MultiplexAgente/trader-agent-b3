/**
 * train-candlestick-patterns.js
 * Treina o PatternLearningAI com dados históricos reais de 1M reamostrados para 5M (WIN e WDO)
 * na janela 09:00–13:00 BRT, calculando Win Rate, Expectância e Peso/Pausa por (Ativo, Padrão, Regime).
 */
const fs = require('fs');
const path = require('path');
const { PatternLearningAI } = require('../core/pattern-learning-ai');
const { MarketRegimeAI } = require('../core/market-regime-ai');

function resample5m(candles1m) {
  const buckets = new Map();
  for (const c of candles1m) {
    const ts = Number(c.timestamp || 0);
    if (!ts) continue;
    const bTs = Math.floor(ts / 300000) * 300000;
    const existing = buckets.get(bTs);
    if (!existing) {
      buckets.set(bTs, {
        timestamp: bTs,
        time: c.time || c.localTime || '',
        open: Number(c.open),
        high: Number(c.high),
        low: Number(c.low),
        close: Number(c.close),
        volume: Number(c.volume || 0),
        delta: Number(c.delta || 0)
      });
    } else {
      existing.high = Math.max(existing.high, Number(c.high));
      existing.low = Math.min(existing.low, Number(c.low));
      existing.close = Number(c.close);
      existing.volume += Number(c.volume || 0);
      existing.delta += Number(c.delta || 0);
    }
  }
  return Array.from(buckets.values()).sort((a, b) => a.timestamp - b.timestamp);
}

function getBrtHour(ts) {
  const d = new Date(ts);
  const brtStr = d.toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hour12: false });
  return Number(brtStr);
}

function getBrtDay(ts) {
  const d = new Date(ts);
  return d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
}

function evaluateAsset(ativo, filePath, patternAI, regimeAI) {
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  const bars = resample5m(raw);
  const isWdo = ativo === 'WDO';
  const tpPts = isWdo ? 5.0 : 200;
  const slPts = isWdo ? 5.0 : 200;

  let ema9 = bars[0].close;
  let ema21 = bars[0].close;
  let atr = isWdo ? 4.0 : 120;
  let vwapNum = 0;
  let vwapDen = 0;
  let lastDay = '';

  const statsOut = {};
  const addOutcome = (key, pnl) => {
    if (!statsOut[key]) {
      statsOut[key] = { trades: 0, wins: 0, losses: 0, netPts: 0, winRatePct: 0, expectancyPts: 0, weightDelta: 0, paused: false };
    }
    const s = statsOut[key];
    s.trades++;
    if (pnl > 0) s.wins++;
    else s.losses++;
    s.netPts = Number((s.netPts + pnl).toFixed(2));
    s.winRatePct = Number(((s.wins / s.trades) * 100).toFixed(1));
    s.expectancyPts = Number((s.netPts / s.trades).toFixed(2));
  };

  for (let i = 10; i < bars.length - 13; i++) {
    const b = bars[i];
    const prev = bars[i - 1];
    const day = getBrtDay(b.timestamp);
    if (day !== lastDay) {
      lastDay = day;
      vwapNum = 0;
      vwapDen = 0;
    }
    const tp = (b.high + b.low + b.close) / 3;
    vwapNum += tp * Math.max(1, b.volume);
    vwapDen += Math.max(1, b.volume);
    const vwap = vwapDen > 0 ? vwapNum / vwapDen : b.close;

    ema9 = ema9 + (2 / 10) * (b.close - ema9);
    ema21 = ema21 + (2 / 22) * (b.close - ema21);
    const tr = Math.max(b.high - b.low, Math.abs(b.high - prev.close), Math.abs(b.low - prev.close));
    atr = atr + (1 / 14) * (tr - atr);

    const hr = getBrtHour(b.timestamp);
    if (hr < 9 || hr >= 13) continue;

    const window = bars.slice(i - 8, i + 1);
    const pat = patternAI.detect({ ativo, candles: window, currentPrice: b.close, vwap, ema9, ema21, atr });
    if (!pat || pat.pattern === 'NONE' || (pat.side !== 'BUY' && pat.side !== 'SELL')) continue;

    const reg = regimeAI.classify({
      ativo,
      price: b.close,
      vwap,
      ema9,
      ema21,
      atr,
      avgAtr: atr,
      adx: 24,
      cumDeltaSlope: b.delta,
      volume: b.volume
    });

    const entry = b.close;
    let outcome = 0;
    for (let j = i + 1; j <= i + 12; j++) {
      const f = bars[j];
      if (pat.side === 'BUY') {
        if (f.low <= entry - slPts) { outcome = -slPts; break; }
        if (f.high >= entry + tpPts) { outcome = tpPts; break; }
      } else {
        if (f.high >= entry + slPts) { outcome = -slPts; break; }
        if (f.low <= entry - tpPts) { outcome = tpPts; break; }
      }
    }
    if (outcome === 0) {
      const lastF = bars[i + 12];
      outcome = pat.side === 'BUY' ? (lastF.close - entry) : (entry - lastF.close);
    }

    addOutcome(`${ativo}::${pat.pattern}::${reg.regime}`, outcome);
    addOutcome(`${ativo}::${pat.pattern}::ALL`, outcome);
  }

  for (const s of Object.values(statsOut)) {
    if (s.trades >= 5) {
      if (s.winRatePct >= 56 && s.expectancyPts > 0) {
        s.weightDelta = 15;
        s.paused = false;
      } else if (s.winRatePct >= 50 && s.expectancyPts >= 0) {
        s.weightDelta = 6;
        s.paused = false;
      } else if (s.trades >= 10 && s.winRatePct < 35 && s.expectancyPts < 0) {
        s.weightDelta = -25;
        s.paused = true;
      } else {
        s.weightDelta = -10;
        s.paused = false;
      }
    }
  }

  return { bars5m: bars.length, statsOut };
}

function main() {
  const patternAI = new PatternLearningAI();
  const regimeAI = new MarketRegimeAI();
  const memPath = path.join(__dirname, '..', 'data', 'pattern-learning-memory.json');

  const winRes = evaluateAsset('WIN', path.join(__dirname, '..', 'data', 'candles-1m-win-real.json'), patternAI, regimeAI);
  const wdoRes = evaluateAsset('WDO', path.join(__dirname, '..', 'data', 'candles-1m-wdo-real.json'), patternAI, regimeAI);

  const mergedStats = { ...winRes.statsOut, ...wdoRes.statsOut };
  const totalTrades = Object.entries(mergedStats)
    .filter(([k]) => k.endsWith('::ALL'))
    .reduce((acc, [, v]) => acc + v.trades, 0);

  const payload = {
    updatedAt: new Date().toISOString(),
    totalLearnedTrades: totalTrades,
    trainedOnHistorical5M: true,
    stats: mergedStats,
    recentPatterns: []
  };
  fs.writeFileSync(memPath, JSON.stringify(payload, null, 2), 'utf8');

  console.log(`WIN 5M bars: ${winRes.bars5m} | WDO 5M bars: ${wdoRes.bars5m} | Total Pattern Samples: ${totalTrades}`);
  console.log('\n=== TOP PADRÕES DE CANDLE (WIN 5M | 09:00–13:00) ===');
  Object.entries(winRes.statsOut)
    .filter(([k, v]) => k.endsWith('::ALL') && v.trades >= 5)
    .sort((a, b) => b[1].winRatePct - a[1].winRatePct)
    .forEach(([k, v]) => {
      console.log(`${k.padEnd(40)} N=${String(v.trades).padStart(4)} | WR=${String(v.winRatePct).padStart(5)}% | Exp=${String(v.expectancyPts).padStart(6)} pts | Peso=${v.weightDelta} | Paused=${v.paused}`);
    });

  console.log('\n=== TOP PADRÕES DE CANDLE (WDO 5M | 09:00–13:00) ===');
  Object.entries(wdoRes.statsOut)
    .filter(([k, v]) => k.endsWith('::ALL') && v.trades >= 5)
    .sort((a, b) => b[1].winRatePct - a[1].winRatePct)
    .forEach(([k, v]) => {
      console.log(`${k.padEnd(40)} N=${String(v.trades).padStart(4)} | WR=${String(v.winRatePct).padStart(5)}% | Exp=${String(v.expectancyPts).padStart(6)} pts | Peso=${v.weightDelta} | Paused=${v.paused}`);
    });
}

main();
