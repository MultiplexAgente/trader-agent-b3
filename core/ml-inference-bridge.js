/**
 * ml-inference-bridge.js
 * Ponte persistente de inferência Machine Learning (LightGBM + XGBoost + CatBoost)
 * conectada em tempo real (~5ms) ao Motor Decisório do Trader Agent B3.
 */

const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const VENV_PY = path.join(ROOT, '.venv', 'Scripts', 'python.exe');
const SCRIPT_PATH = path.join(ROOT, 'ml', 'live_predictor.py');

class MlInferenceBridge {
  constructor() {
    this.proc = null;
    this.ready = false;
    this.modelsLoaded = [];
    this.pending = [];
    this.buffer = '';
    this.lastPrediction = null;
  }

  start() {
    if (this.proc) return true;
    const pyExe = fs.existsSync(VENV_PY) ? VENV_PY : 'python';
    if (!fs.existsSync(SCRIPT_PATH)) return false;

    try {
      this.proc = spawn(pyExe, [SCRIPT_PATH], {
        cwd: ROOT,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true
      });
      this.proc.stdout.on('data', (chunk) => {
        this.buffer += chunk.toString('utf8');
        let idx;
        while ((idx = this.buffer.indexOf('\n')) >= 0) {
          const line = this.buffer.slice(0, idx).trim();
          this.buffer = this.buffer.slice(idx + 1);
          if (!line) continue;
          try {
            const msg = JSON.parse(line);
            if (msg.ready) {
              this.ready = true;
              this.modelsLoaded = msg.modelsLoaded || [];
            } else if (this.pending.length > 0) {
              const p = this.pending.shift();
              clearTimeout(p.timer);
              p.resolve(msg);
            }
          } catch { /* ignore malformed line */ }
        }
      });
      this.proc.on('exit', () => {
        this.proc = null;
        this.ready = false;
        while (this.pending.length > 0) {
          const p = this.pending.shift();
          clearTimeout(p.timer);
          p.resolve({ ok: false, available: false, error: 'WORKER_EXITED' });
        }
      });
      return true;
    } catch {
      this.proc = null;
      return false;
    }
  }

  predict({ ativo = 'WDO', features = {} }, timeoutMs = 1500) {
    if (!this.proc) this.start();
    if (!this.proc || !this.proc.stdin.writable) {
      return Promise.resolve({ ok: false, available: false, error: 'WORKER_UNAVAILABLE' });
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        const i = this.pending.findIndex(x => x.resolve === resolve);
        if (i >= 0) this.pending.splice(i, 1);
        resolve({ ok: false, available: false, error: 'TIMEOUT' });
      }, timeoutMs);
      this.pending.push({ resolve, timer });
      try {
        this.proc.stdin.write(JSON.stringify({ ativo, features }) + '\n');
      } catch (e) {
        clearTimeout(timer);
        this.pending.pop();
        resolve({ ok: false, available: false, error: e.message });
      }
    }).then((res) => {
      if (res && res.available) this.lastPrediction = res;
      return res;
    });
  }

  buildFeatureVector({ ativo = 'WDO', price = 0, indicators = {}, orderflow = {}, candles = [], zoneReport = null, patternRes = null, hourBrt = 10 }) {
    const isWdo = ativo === 'WDO';
    const atr = Math.max(isWdo ? 1.5 : 40, Number(indicators.atr || (isWdo ? 4 : 120)));
    const vwap = Number(indicators.vwap || price);
    const ema9 = Number(indicators.ema9 || price);
    const ema21 = Number(indicators.ema21 || price);
    const ema200 = Number(indicators.ema200 || price);

    const curr = (candles && candles.length > 0) ? candles[candles.length - 1] : {};
    const cOpen = Number(curr.open || price);
    const cClose = Number(curr.close || price);
    const cHigh = Number(curr.high || Math.max(cOpen, cClose));
    const cLow = Number(curr.low || Math.min(cOpen, cClose));
    const rng = Math.max(0.01, cHigh - cLow);
    const body = Math.abs(cClose - cOpen);
    const upperWick = Math.max(0, cHigh - Math.max(cOpen, cClose));
    const lowerWick = Math.max(0, Math.min(cOpen, cClose) - cLow);

    const pat = (patternRes && patternRes.pattern) || 'NONE';
    const aggrBuy = Number(orderflow.aggressionBuyPct ?? 50);
    const deltaRatio = (aggrBuy - 50) / 50.0;

    // Paridade matemática EXATA com ml/train_institutional_pattern_ml.py:
    //  - atr = EWM(span=14, adjust=False) de TR, clip(lower=1.0 WDO / 30.0 WIN)
    //  - atr_ma = rolling(30, min_periods=5).mean(atr), clip(lower=1.0) -> atr_ratio = atr / atr_ma
    //  - ema9_slope_atr = (ema9[t] - ema9[t-3]) / atr
    //  - ema21_slope_atr = (ema21[t] - ema21[t-3]) / atr
    //  - vol_ratio = vol[t] / rolling(20, min_periods=5).mean(vol).clip(lower=1.0)
    let atrRatio = 1.0;
    let volRatio = 1.0;
    let ema9SlopeAtr = 0.0;
    let ema21SlopeAtr = 0.0;
    let calcAtrSeries = [];

    if (Array.isArray(candles) && candles.length >= 2) {
      const alphaAtr = 2.0 / (14.0 + 1.0);
      const alphaE9 = 2.0 / (9.0 + 1.0);
      const alphaE21 = 2.0 / (21.0 + 1.0);
      const minAtrFloor = isWdo ? 1.0 : 30.0;

      const e9Arr = [];
      const e21Arr = [];
      const volArr = [];

      let curAtr = 0;
      let curE9 = Number(candles[0].close || price);
      let curE21 = Number(candles[0].close || price);

      for (let i = 0; i < candles.length; i++) {
        const cur = candles[i];
        const h = Number(cur.high || cur.close || price);
        const l = Number(cur.low || cur.close || price);
        const cl = Number(cur.close || price);
        const prevCl = i === 0 ? cl : Number(candles[i - 1].close || cl);
        const tr = Math.max(h - l, Math.abs(h - prevCl), Math.abs(l - prevCl));

        if (i === 0) {
          curAtr = Math.max(minAtrFloor, tr);
          curE9 = cl;
          curE21 = cl;
        } else {
          curAtr = Math.max(minAtrFloor, alphaAtr * tr + (1.0 - alphaAtr) * curAtr);
          curE9 = alphaE9 * cl + (1.0 - alphaE9) * curE9;
          curE21 = alphaE21 * cl + (1.0 - alphaE21) * curE21;
        }
        calcAtrSeries.push(curAtr);
        e9Arr.push(curE9);
        e21Arr.push(curE21);
        volArr.push(Math.max(0, Number(cur.volume || 0)));
      }

      const lastIdx = candles.length - 1;
      const lastAtr = calcAtrSeries[lastIdx] || atr;

      if (calcAtrSeries.length >= 5) {
        const atrWin = calcAtrSeries.slice(-30);
        const atrMa = Math.max(1.0, atrWin.reduce((a, b) => a + b, 0) / atrWin.length);
        atrRatio = lastAtr / atrMa;
      }
      if (volArr.length >= 5 && volArr[lastIdx] > 0) {
        const volWin = volArr.slice(-20);
        const volMa = Math.max(1.0, volWin.reduce((a, b) => a + b, 0) / volWin.length);
        volRatio = volArr[lastIdx] / volMa;
      }
      if (e9Arr.length >= 4 && lastAtr > 0) {
        ema9SlopeAtr = (e9Arr[lastIdx] - e9Arr[lastIdx - 3]) / lastAtr;
        ema21SlopeAtr = (e21Arr[lastIdx] - e21Arr[lastIdx - 3]) / lastAtr;
      }
    }

    const hasEma200 = Number(indicators.ema200 || 0) > 0;

    return {
      dist_vwap_atr: (price - vwap) / atr,
      ema9_ema21_spread_atr: (ema9 - ema21) / atr,
      dist_ema9_atr: (price - ema9) / atr,
      dist_ema21_atr: (price - ema21) / atr,
      dist_ema200_atr: hasEma200 ? (price - Number(indicators.ema200)) / atr : 0.0,
      ema9_slope_atr: Number(ema9SlopeAtr.toFixed(6)),
      ema21_slope_atr: Number(ema21SlopeAtr.toFixed(6)),
      adx: Number(indicators.adx ?? 20),
      di_diff: Number(indicators.diPlus || 0) - Number(indicators.diMinus || 0),
      rsi9: Number(indicators.rsi ?? 50),
      stoch_rsi: Math.max(0, Math.min(1, Number(indicators.rsi ?? 50) / 100.0)),
      atr_ratio: Number(atrRatio.toFixed(6)),
      body_ratio: body / rng,
      upper_wick_ratio: upperWick / rng,
      lower_wick_ratio: lowerWick / rng,
      candle_dir: Math.sign(cClose - cOpen),
      is_engulfing_bull: pat === 'ENGULFING_BULL' ? 1.0 : 0.0,
      is_engulfing_bear: pat === 'ENGULFING_BEAR' ? 1.0 : 0.0,
      is_pin_bar_bull: pat === 'PIN_BAR_REJECTION_BULL' ? 1.0 : 0.0,
      is_pin_bar_bear: pat === 'PIN_BAR_REJECTION_BEAR' ? 1.0 : 0.0,
      delta_ratio: deltaRatio,
      cum_delta_slope_norm: Math.max(-1, Math.min(1, Number(orderflow.recentDeltaChange || 0) / 1000.0)),
      dist_support_atr: (zoneReport && zoneReport.distSupportPts != null) ? (zoneReport.distSupportPts / atr) : 1.5,
      dist_resistance_atr: (zoneReport && zoneReport.distResistancePts != null) ? (zoneReport.distResistancePts / atr) : 1.5,
      support_rej_rate: (zoneReport && zoneReport.nearestSupport) ? (zoneReport.nearestSupport.rejectionRatePct / 100.0) : 0.5,
      resistance_rej_rate: (zoneReport && zoneReport.nearestResistance) ? (zoneReport.nearestResistance.rejectionRatePct / 100.0) : 0.5,
      hour_brt: Number(hourBrt || 10),
      vol_ratio: Number(volRatio.toFixed(6))
    };
  }
}

module.exports = new MlInferenceBridge();
