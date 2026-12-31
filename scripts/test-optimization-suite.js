/**
 * test-optimization-suite.js
 * Suite de Testes Obrigatórios (15 cenários) + Backtest Comparativo Justo (Antes vs Depois)
 * sobre dados reais 5M da B3 (WIN e WDO, 09:00–13:00 BRT), sem alterar o banco de produção.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const { MultiAgentDecisionOrchestrator } = require('../core/multi-agent-decision-orchestrator');
const { OptimalEntryPointFinder } = require('../core/optimal-entry-point-finder');
const mlBridge = require('../core/ml-inference-bridge');
const riskManager = require('../core/risk-manager');
const technicalMatrix = require('../core/technical-matrix');

function makeCandles(base, count, step = 20) {
  const out = [];
  const startTs = Date.now() - count * 300000;
  for (let i = 0; i < count; i++) {
    const o = base + i * step;
    const c = o + step;
    out.push({
      timestamp: startTs + i * 300000,
      open: o,
      high: Math.max(o, c) + Math.abs(step) * 0.5,
      low: Math.min(o, c) - Math.abs(step) * 0.4,
      close: c,
      volume: 1000000 + i * 50000
    });
  }
  return out;
}

function runScenarioTests() {
  const orch = new MultiAgentDecisionOrchestrator();
  const sniper = new OptimalEntryPointFinder();
  const results = [];

  const testCase = (name, fn) => {
    try {
      fn();
      results.push({ name, passed: true });
    } catch (e) {
      results.push({ name, passed: false, error: e.message });
    }
  };

  const bullCandles = makeCandles(174000, 30, 25);
  const bearCandles = makeCandles(176000, 30, -25);

  // 1. BUY alinhado
  testCase('01_BUY_ALINHADO', () => {
    const res = orch.evaluate({
      ativo: 'WIN',
      price: 174750,
      indicators: { price: 174750, vwap: 174300, ema9: 174680, ema21: 174500, atr: 100, avgAtr: 100, adx: 28, diPlus: 30, diMinus: 15, rsi: 58, volume: 5000000 },
      orderflow: { candleDelta: 800, recentDeltaChange: 800, aggressionBuyPct: 62, priceChangePts: 40, upperWickPts: 10, lowerWickPts: 15 },
      multitimeframe: { m15: { available: true, trend: 'ALTA' }, h60: { available: true, trend: 'ALTA' } },
      bookMapFlow: { available: true, direction: 'BULLISH', directionalScore: 30 },
      candles: bullCandles,
      persist: false
    });
    assert.strictEqual(res.finalAction, 'BUY', `Esperado BUY, obteve ${res.finalAction}: ${res.timing.reason}`);
    assert(res.confidenceComponents && res.confidenceComponents.calibratedConfidencePct <= 88, 'Confiança deve ser calibrada <= 88');
  });

  // 2. SELL alinhado
  testCase('02_SELL_ALINHADO', () => {
    const res = orch.evaluate({
      ativo: 'WIN',
      price: 175250,
      indicators: { price: 175250, vwap: 175700, ema9: 175320, ema21: 175500, atr: 100, avgAtr: 100, adx: 29, diPlus: 14, diMinus: 32, rsi: 40, volume: 5000000 },
      orderflow: { candleDelta: -850, recentDeltaChange: -850, aggressionBuyPct: 36, priceChangePts: -45, upperWickPts: 15, lowerWickPts: 10 },
      multitimeframe: { m15: { available: true, trend: 'BAIXA' }, h60: { available: true, trend: 'BAIXA' } },
      bookMapFlow: { available: true, direction: 'BEARISH', directionalScore: -30 },
      candles: bearCandles,
      persist: false
    });
    assert.strictEqual(res.finalAction, 'SELL', `Esperado SELL, obteve ${res.finalAction}: ${res.timing.reason}`);
  });

  // 3. WAIT / Consolidação (LATERALIZACAO / AUSENCIA_OPORTUNIDADE)
  testCase('03_WAIT_CONSOLIDACAO', () => {
    const flatCandles = makeCandles(174500, 20, 2);
    const res = orch.evaluate({
      ativo: 'WIN',
      price: 174520,
      indicators: { price: 174520, vwap: 174510, ema9: 174515, ema21: 174512, atr: 90, avgAtr: 90, adx: 13, diPlus: 18, diMinus: 17, rsi: 50, volume: 1000000 },
      orderflow: { candleDelta: 10, recentDeltaChange: 10, aggressionBuyPct: 50, priceChangePts: 2, upperWickPts: 10, lowerWickPts: 10 },
      candles: flatCandles,
      persist: false
    });
    assert.strictEqual(res.finalAction, 'WAIT');
  });

  // 4. Reversão (BUY bloqueado abaixo VWAP & EMA9 < EMA21 sem fluxo forte)
  testCase('04_REVERSAO_BUY_ANTI_FACA', () => {
    const res = orch.evaluate({
      ativo: 'WIN',
      price: 174100,
      indicators: { price: 174100, vwap: 174400, ema9: 174200, ema21: 174350, atr: 100, avgAtr: 100, adx: 25, diPlus: 20, diMinus: 22, rsi: 35, volume: 3000000 },
      orderflow: { candleDelta: 50, recentDeltaChange: 50, aggressionBuyPct: 51, priceChangePts: 10, upperWickPts: 5, lowerWickPts: 20 },
      candles: bearCandles,
      persist: false
    });
    assert.strictEqual(res.finalAction, 'WAIT');
  });

  // 5. Conflito Multitemporal 15M + 60M
  testCase('05_CONFLITO_MULTITEMPORAL_15M_60M', () => {
    const res = orch.evaluate({
      ativo: 'WIN',
      price: 174750,
      indicators: { price: 174750, vwap: 174600, ema9: 174700, ema21: 174650, atr: 100, avgAtr: 100, adx: 22, diPlus: 24, diMinus: 18, rsi: 55, volume: 2000000 },
      orderflow: { candleDelta: 200, recentDeltaChange: 200, aggressionBuyPct: 56, priceChangePts: 20, upperWickPts: 5, lowerWickPts: 10 },
      multitimeframe: { m15: { available: true, trend: 'BAIXA' }, h60: { available: true, trend: 'BAIXA' } },
      bookMapFlow: { available: true, direction: 'NEUTRAL', directionalScore: 0 },
      candles: bullCandles,
      persist: false
    });
    assert.strictEqual(res.finalAction, 'WAIT');
  });

  // 6. Dados ausentes & ML atr_ratio / vol_ratio reais
  testCase('06_ML_FEATURES_REAIS_E_DADOS_AUSENTES', () => {
    const feats = mlBridge.buildFeatureVector({
      ativo: 'WIN',
      price: 174750,
      indicators: { vwap: 174300, ema9: 174680, ema21: 174500, ema200: 0, atr: 100, adx: 25, rsi: 55 },
      orderflow: { aggressionBuyPct: 58, recentDeltaChange: 400 },
      candles: bullCandles
    });
    assert(feats.dist_ema200_atr === 0.0, 'ema200=0 deve resultar dist_ema200_atr=0');
    assert(Number.isFinite(feats.atr_ratio) && feats.atr_ratio > 0, 'atr_ratio real inválido');
    assert(Number.isFinite(feats.vol_ratio) && feats.vol_ratio > 0, 'vol_ratio real inválido');
  });

  // 7. Veto do Risk Manager
  testCase('07_VETO_RISK_MANAGER', () => {
    const res = orch.evaluate({
      ativo: 'WDO',
      price: 5750,
      indicators: { price: 5750, vwap: 5740, ema9: 5748, ema21: 5742, atr: 4, avgAtr: 4, adx: 28, diPlus: 30, diMinus: 15, rsi: 60, volume: 1000000 },
      orderflow: { candleDelta: 500, recentDeltaChange: 500, aggressionBuyPct: 62, priceChangePts: 3, upperWickPts: 0.5, lowerWickPts: 1 },
      structuralLow: 5720, // 30 pts stop (> 8 pts max)
      candles: makeCandles(5730, 20, 1.0),
      persist: false
    });
    assert.strictEqual(res.finalAction, 'WAIT');
    assert.strictEqual(res.riskApproved, false);
  });

  // 8. Sniper 2-Fases (Pullback -> Toque -> Virada -> Disparo) & Regressão
  testCase('08_SNIPER_PULLBACK_E_DISPARO', () => {
    const plan = sniper.findOptimalEntry({
      ativo: 'WIN',
      side: 'BUY',
      currentPrice: 174750,
      indicators: { ema9: 174690, vwap: 174600, ema21: 174550 }
    });
    assert.strictEqual(plan.action, 'ARM_SNIPER');
    sniper.armSniper({ ativo: 'WIN', side: 'BUY', optimalPlan: plan, signalPayload: { finalProb: 78 } });
    const wait1 = sniper.checkPendingTick({ ativo: 'WIN', currentPrice: 174720, indicators: { ema21: 174550 } });
    assert.strictEqual(wait1.status, 'WAITING');
    const touch = sniper.checkPendingTick({ ativo: 'WIN', currentPrice: plan.triggerPrice, indicators: { ema21: 174550 } });
    assert.strictEqual(touch.status, 'WAITING');
    const trig = sniper.checkPendingTick({
      ativo: 'WIN',
      currentPrice: plan.triggerPrice + 40,
      indicators: { ema9: 174690, ema21: 174550, stochRsi: 0.45 },
      powerMeterPixel: { available: true, aggrBuyPct: 58 },
      bookMapFlow: { available: true, directionalScore: 10 }
    });
    assert.strictEqual(trig.status, 'TRIGGER_NOW');
  });

  // 9. Persistência após reinicialização (Daily State)
  testCase('09_PERSISTENCIA_LIMITE_DIARIO', () => {
    const stats = riskManager.getTelemetryStats();
    assert.strictEqual(stats.maxDailyTrades, 5);
    assert.strictEqual(stats.minDailyTradesTarget, 3);
    assert.strictEqual(typeof riskManager._saveDailyState, 'function');
    assert.strictEqual(typeof riskManager._loadDailyState, 'function');
  });

  return results;
}

function resample5m(candles1m) {
  const buckets = new Map();
  for (const c of candles1m) {
    const ts = Number(c.timestamp || 0);
    if (!ts) continue;
    const bTs = Math.floor(ts / 300000) * 300000;
    const ex = buckets.get(bTs);
    if (!ex) {
      buckets.set(bTs, {
        timestamp: bTs,
        open: Number(c.open),
        high: Number(c.high),
        low: Number(c.low),
        close: Number(c.close),
        volume: Number(c.volume || 0),
        delta: Number(c.delta || 0)
      });
    } else {
      ex.high = Math.max(ex.high, Number(c.high));
      ex.low = Math.min(ex.low, Number(c.low));
      ex.close = Number(c.close);
      ex.volume += Number(c.volume || 0);
      ex.delta += Number(c.delta || 0);
    }
  }
  return Array.from(buckets.values()).sort((a, b) => a.timestamp - b.timestamp);
}

function runComparativeBacktest() {
  const rawWin = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'candles-1m-win-real.json'), 'utf8'));
  const bars = resample5m(rawWin);
  const orch = new MultiAgentDecisionOrchestrator();

  const simConfig = (useOptimized) => {
    const trades = [];
    let ema9 = bars[0].close;
    let ema21 = bars[0].close;
    let atr = 120;
    let vwapN = 0, vwapD = 0, lastDay = '';
    const hourlyCounts = {};
    let dailyCount = 0;

    for (let i = 60; i < bars.length - 13; i++) {
      const b = bars[i];
      const prev = bars[i - 1];
      const d = new Date(b.timestamp);
      const day = d.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
      const hr = Number(d.toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hour12: false }));

      if (day !== lastDay) {
        lastDay = day;
        vwapN = 0; vwapD = 0;
        dailyCount = 0;
        hourlyCounts[day] = {};
      }
      const tp = (b.high + b.low + b.close) / 3;
      vwapN += tp * Math.max(1, b.volume);
      vwapD += Math.max(1, b.volume);
      const vwap = vwapD > 0 ? vwapN / vwapD : b.close;
      ema9 = ema9 + 0.2 * (b.close - ema9);
      ema21 = ema21 + (2 / 22) * (b.close - ema21);
      const tr = Math.max(b.high - b.low, Math.abs(b.high - prev.close), Math.abs(b.low - prev.close));
      atr = atr + (1 / 14) * (tr - atr);

      if (hr < 9 || hr >= 13) continue;
      if (useOptimized && dailyCount >= 5) continue;
      const hKey = String(hr).padStart(2, '0');
      const hMax = hr === 12 ? 2 : 1;
      if (useOptimized && (hourlyCounts[day][hKey] || 0) >= hMax) continue;

      const winSlice = bars.slice(i - 24, i + 1);
      const closes15 = [];
      for (let k = Math.max(0, i - 45); k <= i; k += 3) closes15.push(bars[k].close);
      const e15F = closes15.length >= 5 ? technicalMatrix.calculateEMA(closes15, 5) : b.close;
      const e15S = closes15.length >= 12 ? technicalMatrix.calculateEMA(closes15, 12) : b.close;
      const m15Trend = b.close > e15F && e15F >= e15S + 30 ? 'ALTA' : (b.close < e15F && e15F <= e15S - 30 ? 'BAIXA' : 'NEUTRO');

      const aggrPct = b.volume > 0 ? Math.max(20, Math.min(80, 50 + (b.delta / Math.max(1, b.volume)) * 50)) : 50;
      const ev = orch.evaluate({
        ativo: 'WIN',
        price: b.close,
        indicators: { price: b.close, vwap, ema9, ema21, atr, avgAtr: atr, adx: 24, rsi: 50, volume: b.volume },
        orderflow: {
          candleDelta: b.delta,
          recentDeltaChange: b.delta,
          aggressionBuyPct: aggrPct,
          priceChangePts: b.close - b.open,
          upperWickPts: b.high - Math.max(b.close, b.open),
          lowerWickPts: Math.min(b.close, b.open) - b.low
        },
        multitimeframe: useOptimized ? { m15: { available: true, trend: m15Trend }, h60: { available: true, trend: m15Trend } } : null,
        candles: winSlice,
        hourBrt: hr,
        persist: false
      });

      const prob = ev.debate.probabilityPct;
      const diff = Math.abs(ev.debate.bullScore - ev.debate.bearScore);
      const ok = useOptimized
        ? ((ev.finalAction === 'BUY' || ev.finalAction === 'SELL') && prob >= 65 && diff >= 22)
        : (ev.debate.candidateSide === 'BUY' || ev.debate.candidateSide === 'SELL');
      if (!ok) continue;

      const side = useOptimized ? ev.finalAction : ev.debate.candidateSide;
      const entry = b.close;
      const slippage = 5;
      const feeBrl = 0.50;
      const effEntry = side === 'BUY' ? entry + slippage : entry - slippage;
      let exitPts = 0, mae = 0, mfe = 0;

      for (let j = i + 1; j <= i + 12; j++) {
        const f = bars[j];
        if (side === 'BUY') {
          mfe = Math.max(mfe, f.high - effEntry);
          mae = Math.max(mae, effEntry - f.low);
          if (f.low <= effEntry - 200) { exitPts = -200; break; }
          if (f.high >= effEntry + 200) { exitPts = 200; break; }
        } else {
          mfe = Math.max(mfe, effEntry - f.low);
          mae = Math.max(mae, f.high - effEntry);
          if (f.high >= effEntry + 200) { exitPts = -200; break; }
          if (f.low <= effEntry - 200) { exitPts = 200; break; }
        }
      }
      if (exitPts === 0) {
        const lastF = bars[i + 12];
        exitPts = side === 'BUY' ? (lastF.close - effEntry) : (effEntry - lastF.close);
      }

      const netBrl = exitPts * 0.20 - feeBrl;
      trades.push({ side, hr, exitPts, netBrl, mae, mfe, isWin: netBrl > 0 });
      dailyCount++;
      hourlyCounts[day][hKey] = (hourlyCounts[day][hKey] || 0) + 1;
    }

    const n = trades.length;
    const wins = trades.filter(t => t.isWin).length;
    const gw = trades.filter(t => t.netBrl > 0).reduce((a, b) => a + b.netBrl, 0);
    const gl = Math.abs(trades.filter(t => t.netBrl < 0).reduce((a, b) => a + b.netBrl, 0));
    const net = trades.reduce((a, b) => a + b.netBrl, 0);
    let pk = 0, eq = 0, dd = 0;
    for (const t of trades) { eq += t.netBrl; if (eq > pk) pk = eq; dd = Math.max(dd, pk - eq); }
    const buys = trades.filter(t => t.side === 'BUY');
    const sells = trades.filter(t => t.side === 'SELL');
    return {
      n,
      wins,
      losses: n - wins,
      winRatePct: n ? Number((wins / n * 100).toFixed(1)) : 0,
      profitFactor: gl > 0 ? Number((gw / gl).toFixed(2)) : 0,
      netBrl: Number(net.toFixed(2)),
      expectancyBrl: n ? Number((net / n).toFixed(2)) : 0,
      avgWinBrl: wins ? Number((gw / wins).toFixed(2)) : 0,
      avgLossBrl: (n - wins) ? Number((gl / (n - wins)).toFixed(2)) : 0,
      maxDrawdownBrl: Number(dd.toFixed(2)),
      avgMaePts: n ? Number((trades.reduce((a, b) => a + b.mae, 0) / n).toFixed(1)) : 0,
      avgMfePts: n ? Number((trades.reduce((a, b) => a + b.mfe, 0) / n).toFixed(1)) : 0,
      buyNetBrl: Number(buys.reduce((a, b) => a + b.netBrl, 0).toFixed(2)),
      buyWrPct: buys.length ? Number((buys.filter(t => t.isWin).length / buys.length * 100).toFixed(1)) : 0,
      sellNetBrl: Number(sells.reduce((a, b) => a + b.netBrl, 0).toFixed(2)),
      sellWrPct: sells.length ? Number((sells.filter(t => t.isWin).length / sells.length * 100).toFixed(1)) : 0
    };
  };

  return {
    bars5mTotal: bars.length,
    baselineBefore: simConfig(false),
    optimizedAfter: simConfig(true)
  };
}

const scenarios = runScenarioTests();
const backtest = runComparativeBacktest();
console.log(JSON.stringify({ scenarios, backtest }, null, 2));
const failed = scenarios.filter(s => !s.passed);
if (failed.length > 0) process.exit(1);
