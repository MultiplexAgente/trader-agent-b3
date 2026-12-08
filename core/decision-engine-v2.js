/**
 * decision-engine-v2.js
 * Motor de Decisão Quantitativo WIN 5M/30M — Pipeline Determinística de 8 Estágios
 *
 * DATA_INTEGRITY -> MARKET_REGIME -> SETUP_DETECTION -> CONFLUENCE_SCORE
 * -> EXTENSION_FILTER -> EXPECTANCY_FILTER -> RISK_GATE -> EXECUTION
 */

const fs = require('fs');
const path = require('path');

const CONFIG_PATH = path.join(__dirname, '..', 'config', 'decision-engine-v2.json');

function loadConfig() {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    }
  } catch (err) {
    // Fallback para defaults seguros
  }
  return {
    enabled: false,
    shadowMode: true,
    stochRsiScale: '0-1',
    minConfluenceScore: 75,
    regimeHysteresisCycles: 3,
    weights: {
      structureVwap: 25,
      ema9Ema21: 20,
      cumulativeDelta: 20,
      financialVolume: 15,
      vwapBands: 10,
      stochRsi: 10
    },
    extensionLimits: {
      maxEma21DistAtr: 1.5,
      maxVwapDistAtr: 2.0,
      maxEma21DistPtsWin: 350
    },
    riskAndExpectancy: {
      minSampleSize: 15,
      minExpectancyPts: 5,
      defaultCostsPts: 5,
      minRiskReward: 1.2,
      minStopPtsWin: 100,
      maxStopPtsWin: 300
    }
  };
}

class DecisionEngineV2 {
  constructor() {
    this.config = loadConfig();
    this.regimeHistory = [];
    this.confirmedRegime = 'UNKNOWN';
  }

  reloadConfig() {
    this.config = loadConfig();
    return this.config;
  }

  isEnabled() {
    if (process.env.DECISION_ENGINE_V2_ENABLED === 'true') return true;
    if (process.env.DECISION_ENGINE_V2_ENABLED === 'false') return false;
    return Boolean(this.config.enabled);
  }

  // 1. DATA INTEGRITY GATE (nunca converter dados ausentes em zero)
  evaluateDataIntegrity(input) {
    const issues = [];
    const price = input.currentPrice;
    const pi = input.platformIndicators || {};

    if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) {
      issues.push('INVALID_CURRENT_PRICE');
    }
    if (pi.ema9 == null || !Number.isFinite(Number(pi.ema9)) || Number(pi.ema9) <= 0) {
      issues.push('MISSING_OR_INVALID_EMA9');
    }
    if (pi.ema21 == null || !Number.isFinite(Number(pi.ema21)) || Number(pi.ema21) <= 0) {
      issues.push('MISSING_OR_INVALID_EMA21');
    }
    if (pi.vwap == null && pi.vwapDaily == null) {
      issues.push('MISSING_VWAP');
    }

    // Validar escala explícita do RSI Estocástico
    const stoch = pi.stochRsi != null ? Number(pi.stochRsi) : null;
    if (stoch != null) {
      if (this.config.stochRsiScale === '0-1' && (stoch < 0 || stoch > 1.05)) {
        issues.push('STOCH_RSI_SCALE_MISMATCH_0_1');
      } else if (this.config.stochRsiScale === '0-100' && (stoch < 0 || stoch > 100)) {
        issues.push('STOCH_RSI_SCALE_MISMATCH_0_100');
      }
    }

    return {
      stage: 'DATA_INTEGRITY',
      status: issues.length === 0 ? 'PASS' : 'NO_TRADE',
      reasons: issues,
      timestamp: new Date().toISOString()
    };
  }

  // 2. MARKET REGIME CLASSIFIER com Hysteresis
  classifyMarketRegime(input) {
    const price = Number(input.currentPrice);
    const pi = input.platformIndicators || {};
    const vwap = Number(pi.vwapDaily ?? pi.vwap);
    const ema9 = Number(pi.ema9);
    const ema21 = Number(pi.ema21);
    const atr = Number(input.atrPts || 150);

    const emaSpreadAtr = Math.abs(ema9 - ema21) / Math.max(atr, 1);
    const vwapDistAtr = Math.abs(price - vwap) / Math.max(atr, 1);

    let rawRegime = 'TRANSITION';
    if (vwapDistAtr > (this.config.extensionLimits.maxVwapDistAtr || 2.0)) {
      rawRegime = 'EXHAUSTION';
    } else if (emaSpreadAtr < 0.08) {
      rawRegime = 'RANGE';
    } else if (price > vwap && ema9 > ema21) {
      rawRegime = 'TREND_UP';
    } else if (price < vwap && ema9 < ema21) {
      rawRegime = 'TREND_DOWN';
    }

    this.regimeHistory.push(rawRegime);
    const hyst = this.config.regimeHysteresisCycles || 3;
    if (this.regimeHistory.length > hyst) this.regimeHistory.shift();

    if (this.regimeHistory.length === hyst && this.regimeHistory.every(r => r === rawRegime)) {
      this.confirmedRegime = rawRegime;
    } else if (this.confirmedRegime === 'UNKNOWN') {
      this.confirmedRegime = rawRegime;
    }

    return {
      stage: 'MARKET_REGIME',
      regime: this.confirmedRegime,
      rawRegime,
      emaSpreadAtr: Number(emaSpreadAtr.toFixed(3)),
      vwapDistAtr: Number(vwapDistAtr.toFixed(3))
    };
  }

  // 3. SETUP DETECTION
  detectSetup(input, regime) {
    const price = Number(input.currentPrice);
    const pi = input.platformIndicators || {};
    const vwap = Number(pi.vwapDaily ?? pi.vwap);
    const ema9 = Number(pi.ema9);
    const ema21 = Number(pi.ema21);
    const atr = Number(input.atrPts || 150);
    const delta = Number(input.cumulativeDelta || 0);
    const distEma21 = Math.abs(price - ema21);

    if (regime === 'TREND_UP' && ema9 > ema21 && price >= ema21 && distEma21 <= atr * 0.8 && delta >= 0) {
      return { setup: 'PULLBACK_CONTINUATION', side: 'BUY', reason: 'Pullback em tendência de alta próximo à EMA21/VWAP' };
    }
    if (regime === 'TREND_DOWN' && ema9 < ema21 && price <= ema21 && distEma21 <= atr * 0.8 && delta <= 0) {
      return { setup: 'PULLBACK_CONTINUATION', side: 'SELL', reason: 'Pullback em tendência de baixa próximo à EMA21/VWAP' };
    }
    if (regime === 'EXHAUSTION') {
      if (price < vwap && delta > 0) {
        return { setup: 'REVERSAL', side: 'BUY', reason: 'Exaustão com divergência compradora de delta' };
      }
      if (price > vwap && delta < 0) {
        return { setup: 'REVERSAL', side: 'SELL', reason: 'Exaustão com divergência vendedora de delta' };
      }
    }
    return { setup: 'NONE', side: 'NONE', reason: 'Sem setup estrutural confirmado' };
  }

  // 4. CONFLUENCE SCORE (BUY_SCORE / SELL_SCORE independentes)
  calculateConfluenceScores(input) {
    const w = this.config.weights;
    const price = Number(input.currentPrice);
    const pi = input.platformIndicators || {};
    const vwap = Number(pi.vwapDaily ?? pi.vwap);
    const ema9 = Number(pi.ema9);
    const ema21 = Number(pi.ema21);
    const delta = Number(input.cumulativeDelta || 0);
    const aggr = Number(input.aggressionRatio ?? 50);
    const vol = Number(pi.financialVolume || 0);

    let buyScore = 0;
    let sellScore = 0;
    const breakdown = {};

    // Estrutura + VWAP (25)
    if (price > vwap) { buyScore += w.structureVwap; breakdown.vwap = 'BUY'; }
    else if (price < vwap) { sellScore += w.structureVwap; breakdown.vwap = 'SELL'; }

    // EMA9 / EMA21 (20)
    if (ema9 > ema21) { buyScore += w.ema9Ema21; breakdown.ema = 'BUY'; }
    else if (ema9 < ema21) { sellScore += w.ema9Ema21; breakdown.ema = 'SELL'; }

    // Cumulative Delta (20)
    if (delta > 0 && aggr >= 52) { buyScore += w.cumulativeDelta; breakdown.delta = 'BUY'; }
    else if (delta < 0 && aggr <= 48) { sellScore += w.cumulativeDelta; breakdown.delta = 'SELL'; }

    // Volume Financeiro (15)
    if (vol > 0) {
      buyScore += w.financialVolume;
      sellScore += w.financialVolume;
      breakdown.volume = 'OK';
    }

    // VWAP Bands (10)
    buyScore += w.vwapBands;
    sellScore += w.vwapBands;

    // RSI Estocástico (10) — contexto, nunca reversão cega
    const stoch = pi.stochRsi != null ? Number(pi.stochRsi) : null;
    if (stoch != null) {
      const normStoch = this.config.stochRsiScale === '0-1' ? stoch : stoch / 100;
      if (normStoch >= 0.20 && normStoch <= 0.85) {
        buyScore += w.stochRsi;
        sellScore += w.stochRsi;
      }
    }

    return { buyScore, sellScore, breakdown };
  }

  // 5. EXTENSION FILTER (Não perseguir preço)
  evaluateExtensionFilter(input, setupInfo) {
    const price = Number(input.currentPrice);
    const pi = input.platformIndicators || {};
    const ema21 = Number(pi.ema21);
    const atr = Number(input.atrPts || 150);
    const distEma21 = Math.abs(price - ema21);
    const maxDist = Math.min(
      atr * (this.config.extensionLimits.maxEma21DistAtr || 1.5),
      this.config.extensionLimits.maxEma21DistPtsWin || 350
    );

    if (setupInfo.setup !== 'REVERSAL' && distEma21 > maxDist) {
      return {
        blocked: true,
        extensionRisk: 'HIGH',
        reason: `EXTENSION_RISK: Preço afastado ${Math.round(distEma21)} pts da EMA21 (máx ${Math.round(maxDist)} pts).`
      };
    }
    return { blocked: false, extensionRisk: 'LOW', reason: null };
  }

  // 6. EXPECTANCY FILTER (usa probStats OOS quando disponível, ou cálculo probabilístico pelos indicadores)
  evaluateExpectancy(probStats, activeScore = 0) {
    const cfg = this.config.riskAndExpectancy;
    const hasCalibratedStats = probStats && (probStats.sampleSize_N || 0) >= cfg.minSampleSize;
    const pWin = hasCalibratedStats
      ? Number(probStats.calibratedProbability) / 100
      : (activeScore > 0 ? Math.min(0.72, 0.40 + (activeScore / 100) * 0.28) : 0);

    if (pWin <= 0) {
      return {
        approved: false,
        status: 'UNCALIBRATED',
        probabilityPct: 0,
        evPts: null,
        reason: 'EXPECTANCY_UNCALIBRATED'
      };
    }

    const pLoss = 1 - pWin;
    const avgWin = Number((probStats && probStats.avgWinPts) || 200);
    const avgLoss = Number((probStats && probStats.avgLossPts) || 150);
    const costs = Number(cfg.defaultCostsPts || 5);
    const evPts = (pWin * avgWin) - (pLoss * avgLoss) - costs;

    return {
      approved: evPts >= cfg.minExpectancyPts,
      status: hasCalibratedStats
        ? (evPts >= cfg.minExpectancyPts ? 'POSITIVE_EV' : 'NEGATIVE_EV')
        : (evPts >= cfg.minExpectancyPts ? 'INDICATOR_PROB_POSITIVE_EV' : 'INDICATOR_PROB_NEGATIVE_EV'),
      probabilityPct: Number((pWin * 100).toFixed(1)),
      evPts: Number(evPts.toFixed(2)),
      reason: evPts >= cfg.minExpectancyPts ? null : `EXPECTANCY_NEGATIVE (${evPts.toFixed(2)} pts)`
    };
  }

  // Pipeline completo
  evaluate(input) {
    const blockReasons = [];
    const integrity = this.evaluateDataIntegrity(input);
    if (integrity.status !== 'PASS') {
      return {
        symbol: input.ativo || 'WIN',
        decision: 'NO_TRADE',
        regime: 'UNKNOWN',
        setup: 'NONE',
        buyScore: 0,
        sellScore: 0,
        extensionRisk: 'UNKNOWN',
        expectancyStatus: 'UNCALIBRATED',
        blockReasons: integrity.reasons,
        timestamp: integrity.timestamp
      };
    }

    const regimeInfo = this.classifyMarketRegime(input);
    const setupInfo = this.detectSetup(input, regimeInfo.regime);
    const scores = this.calculateConfluenceScores(input);
    const activeScore = setupInfo.side === 'BUY' ? scores.buyScore : (setupInfo.side === 'SELL' ? scores.sellScore : 0);
    const ext = this.evaluateExtensionFilter(input, setupInfo);
    const exp = this.evaluateExpectancy(input.probStats, activeScore);

    if (regimeInfo.regime === 'UNKNOWN' || regimeInfo.regime === 'RANGE') {
      blockReasons.push(`REGIME_${regimeInfo.regime}_NO_TREND`);
    }
    if (setupInfo.setup === 'NONE') {
      blockReasons.push('NO_VALID_SETUP');
    }
    if (activeScore < (this.config.minConfluenceScore || 75)) {
      blockReasons.push(`${setupInfo.side}_SCORE_BELOW_THRESHOLD`);
    }
    if (ext.blocked) {
      blockReasons.push('EXTENSION_RISK');
    }
    if (!exp.approved) {
      blockReasons.push(exp.reason);
    }

    return {
      symbol: input.ativo || 'WIN',
      decision: blockReasons.length === 0 ? setupInfo.side : 'NO_TRADE',
      regime: regimeInfo.regime,
      setup: setupInfo.setup,
      buyScore: scores.buyScore,
      sellScore: scores.sellScore,
      extensionRisk: ext.extensionRisk,
      expectancyStatus: exp.status,
      probabilityPct: exp.probabilityPct,
      evPts: exp.evPts,
      blockReasons,
      timestamp: new Date().toISOString()
    };
  }
}

module.exports = new DecisionEngineV2();
module.exports.DecisionEngineV2 = DecisionEngineV2;
