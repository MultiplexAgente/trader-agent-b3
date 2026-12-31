/**
 * test-corrections-regression.js
 * Bateria completa de regressão + paridade Python/JS do ML + persistência em reinicialização
 * + validação OOS 100% livre de leakage (sem modificar banco de produção ou modelos).
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const { MultiAgentDecisionOrchestrator } = require('../core/multi-agent-decision-orchestrator');
const { OptimalEntryPointFinder } = require('../core/optimal-entry-point-finder');
const mlBridge = require('../core/ml-inference-bridge');
const technicalMatrix = require('../core/technical-matrix');

const DAILY_STATE_PATH = path.join(__dirname, '..', 'data', 'daily-session-state.json');

function makeCandles(base, count, step = 20, startTs = 1796040000000) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const o = base + i * step;
    const c = o + step;
    out.push({
      timestamp: startTs + i * 300000,
      open: o,
      high: Math.max(o, c) + Math.abs(step) * 0.6 + (i % 3) * 5,
      low: Math.min(o, c) - Math.abs(step) * 0.4 - (i % 2) * 5,
      close: c,
      volume: 1000000 + (i % 5) * 250000
    });
  }
  return out;
}

// Reproduz exatamente buildTfContext de core/engine.js para teste unitário isolado
function buildTfContextClosedOnly(barsList, bucketMinutes, ativo = 'WIN') {
  if (!Array.isArray(barsList) || barsList.length < 6) {
    return { available: false, trend: 'NEUTRO', barCount: 0, closedOnly: true, reason: 'INSUFFICIENT_HISTORY' };
  }
  const bucketMs = bucketMinutes * 60 * 1000;
  const validDated = barsList
    .map(c => ({
      ts: Number(c.timestamp || c.ts || 0),
      open: Number(c.open || c.close || 0),
      high: Number(c.high || c.close || 0),
      low: Number(c.low || c.close || 0),
      close: Number(c.close || 0)
    }))
    .filter(c => c.ts > 0 && c.close > 0)
    .sort((a, b) => a.ts - b.ts);
  if (validDated.length < 6) {
    return { available: false, trend: 'NEUTRO', barCount: 0, closedOnly: true, reason: 'NO_VALID_TIMESTAMPS' };
  }
  const latestTs = validDated[validDated.length - 1].ts;
  const currentOpenBucket = Math.floor(latestTs / bucketMs) * bucketMs;
  const mapTf = new Map();
  for (const c of validDated) {
    const key = Math.floor(c.ts / bucketMs) * bucketMs;
    if (key >= currentOpenBucket) continue;
    const prev = mapTf.get(key);
    if (!prev) mapTf.set(key, { timestamp: key, open: c.open, high: c.high, low: c.low, close: c.close });
    else {
      prev.high = Math.max(prev.high, c.high);
      prev.low = Math.min(prev.low, c.low);
      prev.close = c.close;
    }
  }
  const agg = Array.from(mapTf.values()).sort((a, b) => a.timestamp - b.timestamp);
  const minBarsReq = bucketMinutes >= 60 ? 2 : 3;
  if (agg.length < minBarsReq) {
    return { available: false, trend: 'NEUTRO', barCount: agg.length, closedOnly: true, reason: 'INSUFFICIENT_CLOSED_BARS' };
  }
  const closesTf = agg.map(x => x.close);
  const eFast = technicalMatrix.calculateEMA(closesTf, Math.min(5, closesTf.length));
  const eSlow = technicalMatrix.calculateEMA(closesTf, Math.min(12, closesTf.length));
  const lastTf = agg[agg.length - 1];
  const minSepTf = ativo === 'WDO' ? 0.8 : 30;
  let trend = 'NEUTRO';
  if (lastTf.close > eFast && eFast >= eSlow + minSepTf) trend = 'ALTA';
  else if (lastTf.close < eFast && eFast <= eSlow - minSepTf) trend = 'BAIXA';
  else if (lastTf.close > eSlow + minSepTf) trend = 'ALTA';
  else if (lastTf.close < eSlow - minSepTf) trend = 'BAIXA';
  return { available: true, trend, barCount: agg.length, closedOnly: true, lastClosedTimestamp: lastTf.timestamp, lastClose: lastTf.close };
}

function testRestartPersistence() {
  const prevExists = fs.existsSync(DAILY_STATE_PATH);
  const prevBackup = prevExists ? fs.readFileSync(DAILY_STATE_PATH, 'utf8') : null;
  try {
    if (fs.existsSync(DAILY_STATE_PATH)) fs.unlinkSync(DAILY_STATE_PATH);

    const runStep = (jsCode) => execFileSync(process.execPath, ['-e', jsCode], { cwd: path.join(__dirname, '..'), encoding: 'utf8' });

    // Operação 1 (WIN às 09h)
    runStep(`const rm = require('./core/risk-manager'); rm.openPosition({ side:'BUY', ativo:'WIN', entryPrice:174000, marketHour:9 });`);
    let st1 = JSON.parse(runStep(`const rm = require('./core/risk-manager'); console.log(JSON.stringify(rm.getTelemetryStats()));`));
    assert.strictEqual(st1.totalTrades, 1, 'Após 1ª operação e reinício, totalTrades deve ser 1');
    assert.strictEqual(st1.hourlyCountsGlobal.counts['09'], 1, 'Após 1ª operação, cota 09h deve ser 1');

    // Operação 2 (WDO às 10h — global soma WIN + WDO!)
    runStep(`const rm = require('./core/risk-manager'); rm.lastTradeTime = 0; rm.openPosition({ side:'SELL', ativo:'WDO', entryPrice:5750, marketHour:10 });`);
    let st2 = JSON.parse(runStep(`const rm = require('./core/risk-manager'); console.log(JSON.stringify(rm.getTelemetryStats()));`));
    assert.strictEqual(st2.totalTrades, 2, 'Após 2ª operação (WDO) e reinício, totalTrades global deve ser 2');
    assert.strictEqual(st2.maxTradesReached, false);

    // Operações 3, 4 e 5
    runStep(`const rm = require('./core/risk-manager'); rm.lastTradeTime = 0; rm.openPosition({ side:'BUY', ativo:'WIN', entryPrice:174100, marketHour:11 });`);
    runStep(`const rm = require('./core/risk-manager'); rm.lastTradeTime = 0; rm.openPosition({ side:'SELL', ativo:'WIN', entryPrice:174200, marketHour:12 });`);
    runStep(`const rm = require('./core/risk-manager'); rm.lastTradeTime = 0; rm.openPosition({ side:'BUY', ativo:'WDO', entryPrice:5745, marketHour:12 });`);
    let st5 = JSON.parse(runStep(`const rm = require('./core/risk-manager'); console.log(JSON.stringify(rm.getTelemetryStats()));`));
    assert.strictEqual(st5.totalTrades, 5, 'Após 5ª operação e reinício, totalTrades global deve ser 5');
    assert.strictEqual(st5.maxTradesReached, true, 'Após 5ª operação e reinício, maxTradesReached deve ser true');
    assert.strictEqual(st5.hourlyCountsGlobal.counts['12'], 2, 'Cota global das 12h deve ser 2');

    return { passed: true, after1: st1.totalTrades, after2: st2.totalTrades, after5: st5.totalTrades, maxTradesReached: st5.maxTradesReached };
  } finally {
    if (prevBackup !== null) fs.writeFileSync(DAILY_STATE_PATH, prevBackup, 'utf8');
    else if (fs.existsSync(DAILY_STATE_PATH)) fs.unlinkSync(DAILY_STATE_PATH);
  }
}

function testMlParity() {
  const bars = makeCandles(174000, 45, 30);
  const jsFeats = mlBridge.buildFeatureVector({
    ativo: 'WIN',
    price: bars[bars.length - 1].close,
    indicators: { vwap: 174500, ema9: 175100, ema21: 174900, ema200: 174000, atr: 80, adx: 25, rsi: 55 },
    orderflow: { aggressionBuyPct: 60, recentDeltaChange: 500 },
    candles: bars
  });

  const pyExe = path.join(__dirname, '..', '.venv', 'Scripts', 'python.exe');
  const pyCode = `
import json, sys, pandas as pd, numpy as np
bars = json.loads(sys.stdin.read())
d = pd.DataFrame(bars)
h, l, c, v = d['high'], d['low'], d['close'], d['volume']
pc = c.shift(1).fillna(c)
tr = pd.concat([(h-l), (h-pc).abs(), (l-pc).abs()], axis=1).max(axis=1)
atr = tr.ewm(span=14, adjust=False).mean().clip(lower=30.0)
atr_ma = atr.rolling(30, min_periods=5).mean().clip(lower=1.0)
atr_ratio = float((atr / atr_ma).iloc[-1])
e9 = c.ewm(span=9, adjust=False).mean()
e21 = c.ewm(span=21, adjust=False).mean()
ema9_slope = float(((e9 - e9.shift(3)).fillna(0.0) / atr).iloc[-1])
ema21_slope = float(((e21 - e21.shift(3)).fillna(0.0) / atr).iloc[-1])
vol_ratio = float((v / v.rolling(20, min_periods=5).mean().clip(lower=1.0)).iloc[-1])
print(json.dumps({'atr_ratio': atr_ratio, 'ema9_slope_atr': ema9_slope, 'ema21_slope_atr': ema21_slope, 'vol_ratio': vol_ratio}))
`;
  const pyOut = JSON.parse(execFileSync(pyExe, ['-c', pyCode], { input: JSON.stringify(bars), encoding: 'utf8' }));
  const diffs = {
    atr_ratio: Math.abs(jsFeats.atr_ratio - pyOut.atr_ratio),
    ema9_slope_atr: Math.abs(jsFeats.ema9_slope_atr - pyOut.ema9_slope_atr),
    ema21_slope_atr: Math.abs(jsFeats.ema21_slope_atr - pyOut.ema21_slope_atr),
    vol_ratio: Math.abs(jsFeats.vol_ratio - pyOut.vol_ratio)
  };
  assert(diffs.atr_ratio < 1e-4, `atr_ratio diff=${diffs.atr_ratio}`);
  assert(diffs.ema9_slope_atr < 1e-4, `ema9_slope_atr diff=${diffs.ema9_slope_atr}`);
  assert(diffs.ema21_slope_atr < 1e-4, `ema21_slope_atr diff=${diffs.ema21_slope_atr}`);
  assert(diffs.vol_ratio < 1e-4, `vol_ratio diff=${diffs.vol_ratio}`);
  return { passed: true, js: { atr_ratio: jsFeats.atr_ratio, ema9_slope_atr: jsFeats.ema9_slope_atr, ema21_slope_atr: jsFeats.ema21_slope_atr, vol_ratio: jsFeats.vol_ratio }, py: pyOut, maxDiff: Math.max(...Object.values(diffs)) };
}

function testMultitemporalEdgeCases() {
  // Alinha início exatamente em 09:00 UTC-3 (12:00 UTC)
  const baseTs = Date.UTC(2026, 10, 10, 12, 0, 0);
  // 15 barras de 5M (09:00..10:10) -> 60M tem apenas 1 hora fechada (09:00) e 10:00 ainda aberta!
  const earlyBars = makeCandles(174000, 15, 15, baseTs);
  const early15 = buildTfContextClosedOnly(earlyBars, 15, 'WIN');
  const early60 = buildTfContextClosedOnly(earlyBars, 60, 'WIN');
  assert.strictEqual(early15.available, true, '15M deve ter >= 3 barras fechadas às 10:10');
  assert.strictEqual(early15.lastClosedTimestamp < Math.floor(earlyBars[earlyBars.length - 1].timestamp / 900000) * 900000, true, '15M nunca deve incluir candle aberto');
  assert.strictEqual(early60.available, false, '60M no início do pregão com <2h fechadas deve ser indisponível');
  assert.strictEqual(early60.reason, 'INSUFFICIENT_CLOSED_BARS');

  // 30 barras de 5M (09:00..11:25) -> 60M tem 2 horas fechadas (09h e 10h) e 11h aberta excluída
  const midBars = makeCandles(174000, 30, 15, baseTs);
  const mid60 = buildTfContextClosedOnly(midBars, 60, 'WIN');
  assert.strictEqual(mid60.available, true);
  assert.strictEqual(mid60.barCount, 2, '60M deve contar apenas as 2 horas fechadas (09h e 10h), excluindo 11h aberta');

  // Timestamps desalinhados / ausentes
  const badBars = [{ timestamp: 0, close: 174000 }, { timestamp: null, close: 174100 }];
  const badCtx = buildTfContextClosedOnly(badBars, 15, 'WIN');
  assert.strictEqual(badCtx.available, false);

  return { passed: true, early15Bars: early15.barCount, early60Available: early60.available, mid60ClosedBars: mid60.barCount };
}

function testLeakageFreeOOS(ativo, filePath, pointVal, tp, sl, slip, fee) {
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  const buckets = new Map();
  for (const c of raw) {
    const ts = Number(c.timestamp || 0);
    if (!ts) continue;
    const bTs = Math.floor(ts / 300000) * 300000;
    const ex = buckets.get(bTs);
    if (!ex) buckets.set(bTs, { timestamp: bTs, open: +c.open, high: +c.high, low: +c.low, close: +c.close, volume: +(c.volume || 0), delta: +(c.delta || 0) });
    else { ex.high = Math.max(ex.high, +c.high); ex.low = Math.min(ex.low, +c.low); ex.close = +c.close; ex.volume += +(c.volume || 0); ex.delta += +(c.delta || 0); }
  }
  const bars = Array.from(buckets.values()).sort((a, b) => a.timestamp - b.timestamp);
  const splitTrain = Math.floor(bars.length * 0.70);
  const splitVal = Math.floor(bars.length * 0.85);

  const orch = new MultiAgentDecisionOrchestrator();
  // ZERA qualquer edge pré-treinado para eliminar 100% do leakage do PatternLearningAI na validação!
  orch.patternAI.getLearnedEdge = () => ({ sampleSize: 0, winRatePct: null, expectancyPts: 0, weightDelta: 0, paused: false });

  let ema9 = bars[0].close, ema21 = bars[0].close, atr = ativo === 'WDO' ? 4 : 120, vwapN = 0, vwapD = 0, lastDay = '';
  const hourly = {}; let dailyCount = 0;
  const trades = [];

  for (let i = 60; i < bars.length - 13; i++) {
    const b = bars[i], prev = bars[i - 1];
    const d = new Date(b.timestamp);
    const day = d.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    const hr = Number(d.toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hour12: false }));
    if (day !== lastDay) { lastDay = day; vwapN = 0; vwapD = 0; dailyCount = 0; hourly[day] = {}; }
    const mkt = (b.high + b.low + b.close) / 3;
    vwapN += mkt * Math.max(1, b.volume); vwapD += Math.max(1, b.volume);
    const vwap = vwapD > 0 ? vwapN / vwapD : b.close;
    ema9 = ema9 + 0.2 * (b.close - ema9); ema21 = ema21 + (2 / 22) * (b.close - ema21);
    const tr = Math.max(b.high - b.low, Math.abs(b.high - prev.close), Math.abs(b.low - prev.close));
    atr = atr + (1 / 14) * (tr - atr);

    if (hr < 9 || hr >= 13) continue;
    if (dailyCount >= 5) continue;
    const hk = String(hr).padStart(2, '0');
    if ((hourly[day][hk] || 0) >= (hr === 12 ? 2 : 1)) continue;

    const winSlice = bars.slice(i - 24, i + 1);
    const m15 = buildTfContextClosedOnly(bars.slice(Math.max(0, i - 60), i + 1), 15, ativo);
    const h60 = buildTfContextClosedOnly(bars.slice(Math.max(0, i - 180), i + 1), 60, ativo);
    const aggr = b.volume > 0 ? Math.max(20, Math.min(80, 50 + (b.delta / Math.max(1, b.volume)) * 50)) : 50;

    const ev = orch.evaluate({
      ativo,
      price: b.close,
      indicators: { price: b.close, vwap, ema9, ema21, atr, avgAtr: atr, adx: 24, rsi: 50, volume: b.volume },
      orderflow: { candleDelta: b.delta, recentDeltaChange: b.delta, aggressionBuyPct: aggr, priceChangePts: b.close - b.open, upperWickPts: b.high - Math.max(b.close, b.open), lowerWickPts: Math.min(b.close, b.open) - b.low },
      multitimeframe: { m15, h60 },
      candles: winSlice,
      hourBrt: hr,
      persist: false
    });
    const prob = ev.debate.probabilityPct, diff = Math.abs(ev.debate.bullScore - ev.debate.bearScore);
    if (!((ev.finalAction === 'BUY' || ev.finalAction === 'SELL') && prob >= 65 && diff >= 22)) continue;

    const side = ev.finalAction, eff = side === 'BUY' ? b.close + slip : b.close - slip;
    let pts = 0, mae = 0, mfe = 0;
    for (let j = i + 1; j <= i + 12; j++) {
      const f = bars[j];
      if (side === 'BUY') { mfe = Math.max(mfe, f.high - eff); mae = Math.max(mae, eff - f.low); if (f.low <= eff - sl) { pts = -sl; break; } if (f.high >= eff + tp) { pts = tp; break; } }
      else { mfe = Math.max(mfe, eff - f.low); mae = Math.max(mae, f.high - eff); if (f.high >= eff + sl) { pts = -sl; break; } if (f.low <= eff - tp) { pts = tp; break; } }
    }
    if (pts === 0) { const lf = bars[i + 12]; pts = side === 'BUY' ? lf.close - eff : eff - lf.close; }
    const net = pts * pointVal - fee;
    const split = i < splitTrain ? 'TRAIN' : (i < splitVal ? 'VAL' : 'OOS');
    trades.push({ split, hr, side, pts, net, mae, mfe, win: net > 0 });
    dailyCount++; hourly[day][hk] = (hourly[day][hk] || 0) + 1;
  }

  const agg = (arr) => {
    const n = arr.length, w = arr.filter(x => x.win).length, gw = arr.filter(x => x.net > 0).reduce((a, b) => a + b.net, 0), gl = Math.abs(arr.filter(x => x.net < 0).reduce((a, b) => a + b.net, 0)), net = arr.reduce((a, b) => a + b.net, 0);
    let pk = 0, eq = 0, dd = 0; for (const t of arr) { eq += t.net; if (eq > pk) pk = eq; dd = Math.max(dd, pk - eq); }
    return { n, w, l: n - w, wr: n ? +(w / n * 100).toFixed(1) : 0, pf: gl ? +(gw / gl).toFixed(2) : (gw ? 999 : 0), net: +net.toFixed(2), exp: n ? +(net / n).toFixed(2) : 0, avgW: w ? +(gw / w).toFixed(2) : 0, avgL: (n - w) ? +(gl / (n - w)).toFixed(2) : 0, dd: +dd.toFixed(2), mae: n ? +(arr.reduce((a, b) => a + b.mae, 0) / n).toFixed(1) : 0, mfe: n ? +(arr.reduce((a, b) => a + b.mfe, 0) / n).toFixed(1) : 0 };
  };
  const by = (fn) => Object.fromEntries(Object.entries(trades.reduce((m, t) => { const k = fn(t); (m[k] = m[k] || []).push(t); return m; }, {})).map(([k, v]) => [k, agg(v)]));
  return { overall: agg(trades), bySplit: by(t => t.split), bySide: by(t => t.side), byHour: by(t => String(t.hr).padStart(2, '0')) };
}

const out = {
  persistenceRestart: testRestartPersistence(),
  mlParity: testMlParity(),
  multitemporalClosedOnly: testMultitemporalEdgeCases(),
  leakageFreeValidation: {
    WIN: testLeakageFreeOOS('WIN', path.join(__dirname, '..', 'data', 'candles-1m-win-real.json'), 0.20, 200, 200, 5, 0.50),
    WDO: testLeakageFreeOOS('WDO', path.join(__dirname, '..', 'data', 'candles-1m-wdo-real.json'), 10.0, 5.0, 5.0, 0.5, 1.50)
  }
};
console.log(JSON.stringify(out, null, 2));
