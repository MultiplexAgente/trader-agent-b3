/**
 * train-trading-academy.js
 * Laboratório de Treinamento Histórico & Teste Cego (Zero Data Leakage) — Trading Academy AI (WIN & WDO)
 *
 * Usa os candles reais da B3 (data/candles-1m-wdo-real.json e data/candles-1m-win-real.json):
 * 1. Agrega em candles de 5M (execução) e 15M (contexto macro intradiário) em ordem estritamente cronológica.
 * 2. Separa 70% Treinamento Histórico e 30% Teste Cego (Out-of-Sample) sem vazamento futuro.
 * 3. Avalia 5 setups institucionais (VWAP_EMA_PULLBACK, CBC_FLIP_PULLBACK, OPENING_DRIVE_CONTINUATION,
 *    FAILED_BREAKOUT_SWEEP e STRETCHED_CHASE_TRAP como controle negativo).
 * 4. Calcula Win Rate, Expectativa Matemática, Profit Factor, Drawdown Máximo, Desempenho por Horário e Regime.
 * 5. Gera data/trading-academy-knowledge.json consumido em tempo real pelo GPT-4o.
 */

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const OUT_FILE = path.join(DATA_DIR, 'trading-academy-knowledge.json');

function aggregateCandles(candles1m, tfMinutes) {
  const buckets = new Map();
  const msStep = tfMinutes * 60 * 1000;
  for (const c of candles1m) {
    const ts = Number(c.timestamp || 0);
    if (!ts || !(c.open > 0) || !(c.close > 0)) continue;
    const bTs = Math.floor(ts / msStep) * msStep;
    const dayKey = String(c.localTime || c.time || '').slice(0, 10);
    const key = `${dayKey}_${bTs}`;
    if (!buckets.has(key)) {
      buckets.set(key, {
        timestamp: bTs,
        dayKey,
        localTime: c.localTime || c.time,
        hour: Number(String(c.localTime || c.time || '').slice(11, 13)) || 0,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: Number(c.volume || 0),
        buyerVolume: Number(c.buyerVolume || 0),
        sellerVolume: Number(c.sellerVolume || 0),
        delta: Number(c.delta || 0)
      });
    } else {
      const b = buckets.get(key);
      b.high = Math.max(b.high, c.high);
      b.low = Math.min(b.low, c.low);
      b.close = c.close;
      b.volume += Number(c.volume || 0);
      b.buyerVolume += Number(c.buyerVolume || 0);
      b.sellerVolume += Number(c.sellerVolume || 0);
      b.delta += Number(c.delta || 0);
    }
  }
  return Array.from(buckets.values()).sort((a, b) => a.timestamp - b.timestamp);
}

function enrichIndicators(bars) {
  let ema9 = null, ema21 = null, ema200 = null;
  let dayKey = null, cumPV = 0, cumV = 0, cumDelta = 0;
  let orHigh = -Infinity, orLow = Infinity;
  const k9 = 2 / (9 + 1), k21 = 2 / (21 + 1), k200 = 2 / (200 + 1);
  const trList = [], gainList = [], lossList = [];

  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const prev = i > 0 ? bars[i - 1] : null;
    if (b.dayKey !== dayKey) {
      dayKey = b.dayKey;
      cumPV = 0; cumV = 0; cumDelta = 0;
      orHigh = -Infinity; orLow = Infinity;
    }
    const tp = (b.high + b.low + b.close) / 3;
    const vol = Math.max(1, b.volume);
    cumPV += tp * vol;
    cumV += vol;
    cumDelta += b.delta;
    b.vwap = cumPV / cumV;
    b.cumDelta = cumDelta;

    // Opening Range (09:00 - 09:30)
    const hhmm = String(b.localTime || '').slice(11, 16);
    if (hhmm >= '09:00' && hhmm < '09:30') {
      orHigh = Math.max(orHigh, b.high);
      orLow = Math.min(orLow, b.low);
    }
    b.orHigh = Number.isFinite(orHigh) ? orHigh : null;
    b.orLow = Number.isFinite(orLow) ? orLow : null;

    ema9 = ema9 === null ? b.close : (b.close * k9 + ema9 * (1 - k9));
    ema21 = ema21 === null ? b.close : (b.close * k21 + ema21 * (1 - k21));
    ema200 = ema200 === null ? b.close : (b.close * k200 + ema200 * (1 - k200));
    b.ema9 = ema9;
    b.ema21 = ema21;
    b.ema200 = ema200;

    // ATR 14
    const tr = prev
      ? Math.max(b.high - b.low, Math.abs(b.high - prev.close), Math.abs(b.low - prev.close))
      : (b.high - b.low);
    trList.push(tr);
    if (trList.length > 14) trList.shift();
    b.atr = trList.reduce((s, x) => s + x, 0) / trList.length;

    // RSI 9
    const chg = prev ? (b.close - prev.close) : 0;
    gainList.push(chg > 0 ? chg : 0);
    lossList.push(chg < 0 ? -chg : 0);
    if (gainList.length > 9) { gainList.shift(); lossList.shift(); }
    const avgG = gainList.reduce((s, x) => s + x, 0) / gainList.length;
    const avgL = lossList.reduce((s, x) => s + x, 0) / lossList.length;
    b.rsi = avgL === 0 ? 100 : (100 - (100 / (1 + (avgG / avgL))));

    // Aggression %
    const totFlow = b.buyerVolume + b.sellerVolume;
    b.buyPct = totFlow > 0 ? (b.buyerVolume / totFlow) * 100 : 50;

    // CBC (Candle-by-Candle) Flip
    if (prev) {
      b.cbcFlipBull = b.close > prev.high;
      b.cbcFlipBear = b.close < prev.low;
    } else {
      b.cbcFlipBull = false;
      b.cbcFlipBear = false;
    }

    // Regime
    const emaSpread = Math.abs(b.ema9 - b.ema21);
    b.regime = emaSpread >= b.atr * 0.35
      ? (b.ema9 > b.ema21 ? 'TENDENCIA_ALTA' : 'TENDENCIA_BAIXA')
      : 'LATERAL';
  }
  return bars;
}

function detectSignals(bars, idx, isWdo) {
  if (idx < 25) return [];
  const b = bars[idx];
  const prev = bars[idx - 1];
  const prev2 = bars[idx - 2];
  if (b.dayKey !== prev.dayKey) return [];

  const maxPullbackDist = isWdo ? 3.5 : 130;
  const stretchDist = isWdo ? 6.0 : 220;
  const signals = [];

  // 1. VWAP_EMA_PULLBACK (Pullback na EMA 9/21/VWAP a favor da tendência com retomada + Delta)
  if (b.close > b.vwap && b.ema9 > b.ema21 && b.close > b.open && b.delta > 0) {
    const touchedZone = (b.low <= b.ema9 + (isWdo ? 1.0 : 40) || prev.low <= prev.ema9 + (isWdo ? 1.0 : 40));
    const notStretched = (b.close - b.ema9) <= maxPullbackDist && b.rsi < 78;
    if (touchedZone && notStretched) {
      signals.push({ setup: 'VWAP_EMA_PULLBACK', side: 'BUY' });
    }
  }
  if (b.close < b.vwap && b.ema9 < b.ema21 && b.close < b.open && b.delta < 0) {
    const touchedZone = (b.high >= b.ema9 - (isWdo ? 1.0 : 40) || prev.high >= prev.ema9 - (isWdo ? 1.0 : 40));
    const notStretched = (b.ema9 - b.close) <= maxPullbackDist && b.rsi > 22;
    if (touchedZone && notStretched) {
      signals.push({ setup: 'VWAP_EMA_PULLBACK', side: 'SELL' });
    }
  }

  // 2. CBC_FLIP_PULLBACK (Candle-by-Candle Flip no candle anterior + pullback no corpo e retomada)
  if (prev.cbcFlipBull && b.low <= prev.close && b.low >= prev.open && b.close > b.open && b.delta > 0 && b.close > b.ema21) {
    signals.push({ setup: 'CBC_FLIP_PULLBACK', side: 'BUY' });
  }
  if (prev.cbcFlipBear && b.high >= prev.close && b.high <= prev.open && b.close < b.open && b.delta < 0 && b.close < b.ema21) {
    signals.push({ setup: 'CBC_FLIP_PULLBACK', side: 'SELL' });
  }

  // 3. OPENING_DRIVE_CONTINUATION (09:30 - 11:30 rompendo Opening Range com Delta alinhado)
  if (b.hour >= 9 && b.hour <= 11 && b.orHigh && b.orLow) {
    if (b.close > b.orHigh && b.close > b.vwap && b.ema9 > b.ema21 && b.delta > 0 && (b.close - b.ema9) <= maxPullbackDist) {
      signals.push({ setup: 'OPENING_DRIVE_CONTINUATION', side: 'BUY' });
    }
    if (b.close < b.orLow && b.close < b.vwap && b.ema9 < b.ema21 && b.delta < 0 && (b.ema9 - b.close) <= maxPullbackDist) {
      signals.push({ setup: 'OPENING_DRIVE_CONTINUATION', side: 'SELL' });
    }
  }

  // 4. FAILED_BREAKOUT_SWEEP (Varredura de topo/fundo dos últimos 6 candles com rejeição e virada de Delta)
  const recent6 = bars.slice(idx - 6, idx);
  const max6 = Math.max(...recent6.map(x => x.high));
  const min6 = Math.min(...recent6.map(x => x.low));
  if (b.high > max6 && b.close < max6 && b.close < b.open && b.delta < 0) {
    signals.push({ setup: 'FAILED_BREAKOUT_SWEEP', side: 'SELL' });
  }
  if (b.low < min6 && b.close > min6 && b.close > b.open && b.delta > 0) {
    signals.push({ setup: 'FAILED_BREAKOUT_SWEEP', side: 'BUY' });
  }

  // 5. STRETCHED_CHASE_TRAP (Controle NEGATIVO: perseguição esticada longe da EMA 9)
  if ((b.close - b.ema9) > stretchDist && b.close > b.open && b.rsi >= 75) {
    signals.push({ setup: 'STRETCHED_CHASE_TRAP', side: 'BUY' });
  }
  if ((b.ema9 - b.close) > stretchDist && b.close < b.open && b.rsi <= 25) {
    signals.push({ setup: 'STRETCHED_CHASE_TRAP', side: 'SELL' });
  }

  return signals;
}

function simulateTrade(bars, entryIdx, side, isWdo) {
  const stopPts = isWdo ? 6.0 : 250;
  const targetPts = isWdo ? 10.0 : 400;
  const slippagePts = isWdo ? 0.5 : 15; // custo real + slippage B3
  const entryBar = bars[entryIdx];
  const entryPx = entryBar.close;

  // Avalia apenas candles FUTUROS do mesmo dia (até 12 barras = 1 hora)
  for (let j = entryIdx + 1; j < Math.min(bars.length, entryIdx + 13); j++) {
    const f = bars[j];
    if (f.dayKey !== entryBar.dayKey) {
      const raw = side === 'BUY' ? (bars[j - 1].close - entryPx) : (entryPx - bars[j - 1].close);
      return Number((raw - slippagePts).toFixed(2));
    }
    if (side === 'BUY') {
      if (f.low <= entryPx - stopPts) return Number((-stopPts - slippagePts).toFixed(2));
      if (f.high >= entryPx + targetPts) return Number((targetPts - slippagePts).toFixed(2));
    } else {
      if (f.high >= entryPx + stopPts) return Number((-stopPts - slippagePts).toFixed(2));
      if (f.low <= entryPx - targetPts) return Number((targetPts - slippagePts).toFixed(2));
    }
  }
  const last = bars[Math.min(bars.length - 1, entryIdx + 12)];
  const raw = side === 'BUY' ? (last.close - entryPx) : (entryPx - last.close);
  return Number((raw - slippagePts).toFixed(2));
}

function summarizeTrades(trades) {
  if (!trades.length) return { count: 0, winRatePct: 0, expectancyPts: 0, profitFactor: 0, netPts: 0, maxDrawdownPts: 0 };
  let wins = 0, grossWin = 0, grossLoss = 0, equity = 0, peak = 0, maxDd = 0;
  for (const t of trades) {
    if (t.pnlPts > 0) { wins++; grossWin += t.pnlPts; }
    else { grossLoss += Math.abs(t.pnlPts); }
    equity += t.pnlPts;
    if (equity > peak) peak = equity;
    const dd = peak - equity;
    if (dd > maxDd) maxDd = dd;
  }
  const pf = grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(2)) : (grossWin > 0 ? 9.99 : 0);
  return {
    count: trades.length,
    winRatePct: Number(((wins / trades.length) * 100).toFixed(1)),
    expectancyPts: Number((equity / trades.length).toFixed(2)),
    profitFactor: pf,
    netPts: Number(equity.toFixed(2)),
    maxDrawdownPts: Number(maxDd.toFixed(2))
  };
}

function evaluateAsset(ativo, filename) {
  const fullPath = path.join(DATA_DIR, filename);
  if (!fs.existsSync(fullPath)) return null;
  const raw1m = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
  const bars5m = enrichIndicators(aggregateCandles(raw1m, 5));
  const splitIdx = Math.floor(bars5m.length * 0.70); // 70% treino cronológico | 30% teste cego
  const isWdo = ativo === 'WDO';

  const bySetupTrain = {};
  const bySetupBlind = {};
  const byHourBlind = {};
  const byRegimeBlind = {};

  const lastTradeBarBySetup = {};
  for (let i = 25; i < bars5m.length - 1; i++) {
    const sigs = detectSignals(bars5m, i, isWdo);
    const isBlind = i >= splitIdx;
    for (const s of sigs) {
      // Evita sobreposição no mesmo setup dentro de 4 barras (20 min)
      if (lastTradeBarBySetup[s.setup] != null && (i - lastTradeBarBySetup[s.setup]) < 4) continue;
      lastTradeBarBySetup[s.setup] = i;

      const pnlPts = simulateTrade(bars5m, i, s.side, isWdo);
      const rec = { setup: s.setup, side: s.side, hour: bars5m[i].hour, regime: bars5m[i].regime, pnlPts };
      const targetMap = isBlind ? bySetupBlind : bySetupTrain;
      if (!targetMap[s.setup]) targetMap[s.setup] = [];
      targetMap[s.setup].push(rec);

      if (isBlind && s.setup !== 'STRETCHED_CHASE_TRAP') {
        const hk = `${String(bars5m[i].hour).padStart(2, '0')}h`;
        if (!byHourBlind[hk]) byHourBlind[hk] = [];
        byHourBlind[hk].push(rec);
        if (!byRegimeBlind[bars5m[i].regime]) byRegimeBlind[bars5m[i].regime] = [];
        byRegimeBlind[bars5m[i].regime].push(rec);
      }
    }
  }

  const setups = {};
  const allSetupNames = Array.from(new Set([...Object.keys(bySetupTrain), ...Object.keys(bySetupBlind)]));
  for (const name of allSetupNames) {
    const trainStats = summarizeTrades(bySetupTrain[name] || []);
    const blindStats = summarizeTrades(bySetupBlind[name] || []);
    const certified = name !== 'STRETCHED_CHASE_TRAP' && blindStats.count >= 5 && blindStats.profitFactor >= 1.05;
    setups[name] = {
      status: certified ? 'CERTIFICADO_APROVADO' : (name === 'STRETCHED_CHASE_TRAP' ? 'ARMADILHA_PROIBIDA' : 'CAUTELA_EXIGIR_CONFLUENCIA_EXTRA'),
      train70pct: trainStats,
      blindTest30pct: blindStats
    };
  }

  const hoursBlind = {};
  for (const hk of Object.keys(byHourBlind).sort()) {
    hoursBlind[hk] = summarizeTrades(byHourBlind[hk]);
  }
  const regimesBlind = {};
  for (const rk of Object.keys(byRegimeBlind)) {
    regimesBlind[rk] = summarizeTrades(byRegimeBlind[rk]);
  }

  return {
    ativo,
    sourceFile: filename,
    total1mCandles: raw1m.length,
    total5mBars: bars5m.length,
    trainPeriod: `${bars5m[0].dayKey} -> ${bars5m[splitIdx - 1].dayKey}`,
    blindTestPeriod: `${bars5m[splitIdx].dayKey} -> ${bars5m[bars5m.length - 1].dayKey}`,
    setups,
    hoursBlindTest: hoursBlind,
    regimesBlindTest: regimesBlind
  };
}

function main() {
  const report = {
    generatedAt: new Date().toISOString(),
    methodology: 'Trading Academy AI — Split Cronológico Estrito 70% Treino / 30% Teste Cego (Zero Data Leakage) com Custos e Slippage B3',
    assets: {
      WDO: evaluateAsset('WDO', 'candles-1m-wdo-real.json'),
      WIN: evaluateAsset('WIN', 'candles-1m-win-real.json')
    }
  };

  fs.writeFileSync(OUT_FILE, JSON.stringify(report, null, 2), 'utf8');
  console.log('TRADING ACADEMY AI CERTIFICATION COMPLETE ->', OUT_FILE);
  for (const k of ['WDO', 'WIN']) {
    const a = report.assets[k];
    if (!a) continue;
    console.log(`\n=== ${k} (${a.total1mCandles} candles 1M -> ${a.total5mBars} barras 5M | Blind: ${a.blindTestPeriod}) ===`);
    for (const [sName, sVal] of Object.entries(a.setups)) {
      const b = sVal.blindTest30pct;
      console.log(`  ${sName.padEnd(28)} | ${sVal.status.padEnd(32)} | Blind N=${String(b.count).padStart(3)} | WR=${b.winRatePct}% | PF=${b.profitFactor} | Exp=${b.expectancyPts} pts`);
    }
  }
}

main();
