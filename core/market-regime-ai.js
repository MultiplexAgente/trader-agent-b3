/**
 * market-regime-ai.js
 * Classificador de Regimes de Mercado independente para WIN e WDO.
 * Regimes: TENDENCIA_ALTA, TENDENCIA_BAIXA, LATERALIZACAO, ALTA_VOLATILIDADE,
 * BAIXA_VOLATILIDADE, COMPRESSAO, EXPANSAO, REVERSAO, MERCADO_IRREGULAR, AUSENCIA_OPORTUNIDADE.
 */

class MarketRegimeAI {
  constructor() {
    this.metricsByAssetRegime = { WIN: {}, WDO: {} };
  }

  classify({ ativo = 'WDO', price = 0, vwap = 0, ema9 = 0, ema21 = 0, ema200 = 0, atr = 0, avgAtr = 0, adx = 20, diPlus = null, diMinus = null, rsi = 50, cumDeltaSlope = 0, volume = 0 }) {
    const isWdo = ativo === 'WDO';
    const safeAtr = Number(atr || (isWdo ? 4.0 : 120));
    const safeAvgAtr = Number(avgAtr || safeAtr);
    const volRatio = safeAvgAtr > 0 ? safeAtr / safeAvgAtr : 1.0;
    const emaSpread = (ema9 && ema21) ? (ema9 - ema21) : 0;
    const absSpread = Math.abs(emaSpread);
    const hasDi = Number.isFinite(Number(diPlus)) && Number.isFinite(Number(diMinus)) && (Number(diPlus) > 0 || Number(diMinus) > 0);
    const diBull = !hasDi || Number(diPlus) >= Number(diMinus);
    const diBear = !hasDi || Number(diMinus) >= Number(diPlus);

    let regime = 'AUSENCIA_OPORTUNIDADE';
    let volatilityState = 'NORMAL';
    let confidence = 0.65;

    if (volRatio >= 1.6) volatilityState = 'ALTA_VOLATILIDADE';
    else if (volRatio <= 0.6) volatilityState = 'BAIXA_VOLATILIDADE';

    const hasVwap = Number(vwap) > 0;
    const aboveVwap = !hasVwap || price >= vwap;
    const belowVwap = !hasVwap || price <= vwap;
    const hasAdx = Number.isFinite(Number(adx)) && Number(adx) > 0;
    const safeAdx = hasAdx ? Number(adx) : 20;
    // Se o OCR não ler o ADX (adx null/0), usa o afastamento real entre EMA9 e EMA21 (>= 0.45 ATR) + preço alinhado
    const adxTrendOk = hasAdx ? (safeAdx >= 18) : (absSpread >= safeAtr * 0.45);
    const strongEmaAlignmentBull = ema9 > 0 && ema21 > 0 && ema9 > ema21 && price > ema9 && absSpread >= safeAtr * 0.55;
    const strongEmaAlignmentBear = ema9 > 0 && ema21 > 0 && ema9 < ema21 && price < ema9 && absSpread >= safeAtr * 0.55;

    if (!(price > 0) || volume < 0) {
      regime = 'MERCADO_IRREGULAR';
      confidence = 0.9;
    } else if (volRatio >= 1.8 && hasAdx && safeAdx < 18) {
      regime = 'ALTA_VOLATILIDADE';
      confidence = 0.8;
    } else if (volRatio <= 0.55 && absSpread < safeAtr * 0.25) {
      regime = 'COMPRESSAO';
      confidence = 0.78;
    } else if (volRatio >= 1.4 && hasAdx && safeAdx >= 22) {
      regime = 'EXPANSAO';
      confidence = 0.76;
    } else if (hasAdx && safeAdx < 18 && absSpread < safeAtr * 0.35) {
      regime = 'LATERALIZACAO';
      confidence = 0.82;
    } else if (ema9 > ema21 && aboveVwap && (rsi >= 78 && cumDeltaSlope < 0)) {
      regime = 'REVERSAO';
      confidence = 0.72;
    } else if (ema9 < ema21 && belowVwap && (rsi <= 22 && cumDeltaSlope > 0)) {
      regime = 'REVERSAO';
      confidence = 0.72;
    } else if (ema9 > ema21 && aboveVwap && (adxTrendOk || strongEmaAlignmentBull) && diBull && (!(ema9 > 0) || price >= ema9 - safeAtr * 0.25)) {
      regime = 'TENDENCIA_ALTA';
      confidence = Math.min(0.95, 0.65 + Math.max(0, safeAdx - 18) * 0.015);
    } else if (ema9 < ema21 && belowVwap && (adxTrendOk || strongEmaAlignmentBear) && diBear && (!(ema9 > 0) || price <= ema9 + safeAtr * 0.25)) {
      regime = 'TENDENCIA_BAIXA';
      confidence = Math.min(0.95, 0.65 + Math.max(0, safeAdx - 18) * 0.015);
    } else if ((hasVwap && ema9 > 0 && ((price < vwap && price < ema9) || (price > vwap && price > ema9)) && safeAdx >= 18) ||
               (ema9 > 0 && ((ema9 > ema21 && price < ema9 - safeAtr * 0.25) || (ema9 < ema21 && price > ema9 + safeAtr * 0.25)))) {
      // Virada limpa de preço rompendo VWAP + EMA9 ou perdendo EMA9 com folga antes do cruzamento atrasado da EMA9/EMA21
      regime = 'REVERSAO';
      confidence = Math.min(0.88, 0.68 + Math.max(0, safeAdx - 18) * 0.01);
    } else if (volatilityState === 'BAIXA_VOLATILIDADE') {
      regime = 'BAIXA_VOLATILIDADE';
      confidence = 0.7;
    }

    return {
      ativo,
      regime,
      volatilityState,
      confidence: Number(confidence.toFixed(2)),
      features: { volRatio: Number(volRatio.toFixed(2)), emaSpread: Number(emaSpread.toFixed(2)), adx, rsi, cumDeltaSlope }
    };
  }

  recordOutcomeForRegime(ativo, regime, setup, netPts) {
    const a = ativo === 'WIN' ? 'WIN' : 'WDO';
    const key = `${regime}::${setup}`;
    if (!this.metricsByAssetRegime[a][key]) {
      this.metricsByAssetRegime[a][key] = { regime, setup, trades: 0, wins: 0, netPts: 0 };
    }
    const s = this.metricsByAssetRegime[a][key];
    s.trades++;
    if (netPts > 0) s.wins++;
    s.netPts = Number((s.netPts + netPts).toFixed(2));
    s.winRatePct = Number(((s.wins / s.trades) * 100).toFixed(1));
    return s;
  }

  getRegimeMetrics(ativo = null) {
    return ativo ? (this.metricsByAssetRegime[ativo] || {}) : this.metricsByAssetRegime;
  }
}

module.exports = { MarketRegimeAI };
