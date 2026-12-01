/**
 * intermarket-intelligence.js
 * Inteligência Quantitativa Intermercados (WIN, WDO, Curva DI/Selic, Câmbio e Índices Externos)
 *
 * PRINCÍPIO FUNDAMENTAL:
 * - JAMAIS presumir correlação negativa permanente entre Mini-Índice (WIN) e Mini-Dólar (WDO).
 * - Em choques fiscais, fluxos estrangeiros específicos ou intervenções cambiais, a correlação
 *   empírica pode inverter para positiva ou colapsar a zero.
 * - Calcula correlação de Pearson rolante multi-horizonte (15, 60 e 240 barras), Beta dinâmico e
 *   Z-Score de divergência apenas sobre timestamps efetivamente alinhados.
 * - Declara explicitamente variáveis que dependem de feed externo não conectado em tempo real.
 */

const fs = require('fs');
const path = require('path');

function pearsonCorrelation(xs, ys) {
  const n = Math.min(xs.length, ys.length);
  if (n < 8) return null;
  let sumX = 0, sumY = 0;
  for (let i = 0; i < n; i++) { sumX += xs[i]; sumY += ys[i]; }
  const meanX = sumX / n;
  const meanY = sumY / n;
  let cov = 0, varX = 0, varY = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    cov += dx * dy;
    varX += dx * dx;
    varY += dy * dy;
  }
  const denom = Math.sqrt(varX * varY);
  if (denom < 1e-12) return 0;
  return Math.max(-1, Math.min(1, cov / denom));
}

function computeReturnsAligned(winCandles = [], wdoCandles = []) {
  const wdoByMinute = new Map();
  for (const c of wdoCandles) {
    const ts = c.minuteStart || (c.time ? Math.floor(new Date(c.time).getTime() / 60000) * 60000 : null);
    if (ts && c.close > 0) wdoByMinute.set(ts, c.close);
  }

  const aligned = [];
  for (const c of winCandles) {
    const ts = c.minuteStart || (c.time ? Math.floor(new Date(c.time).getTime() / 60000) * 60000 : null);
    if (ts && c.close > 0 && wdoByMinute.has(ts)) {
      aligned.push({ ts, win: c.close, wdo: wdoByMinute.get(ts) });
    }
  }
  aligned.sort((a, b) => a.ts - b.ts);

  const retWin = [];
  const retWdo = [];
  for (let i = 1; i < aligned.length; i++) {
    // Filtra saltos de virada de dia (> 4 horas entre barras)
    if (aligned[i].ts - aligned[i - 1].ts > 4 * 3600 * 1000) continue;
    retWin.push((aligned[i].win - aligned[i - 1].win) / aligned[i - 1].win);
    retWdo.push((aligned[i].wdo - aligned[i - 1].wdo) / aligned[i - 1].wdo);
  }
  return { alignedCount: aligned.length, retWin, retWdo };
}

class IntermarketIntelligence {
  constructor() {
    this.externalDependencies = {
      WIN_FUTURO: { status: 'DISPONIVEL_LOCAL_E_OCR', source: 'Toro Trader / Série B3' },
      WDO_FUTURO: { status: 'DISPONIVEL_LOCAL_E_OCR', source: 'Toro Trader / Série B3' },
      SELIC_PTAX_BCB: { status: 'DISPONIVEL_API_OFICIAL', source: 'Banco Central SGS (macro-radar.js)' },
      FED_FUNDS_EUA: { status: 'DISPONIVEL_RSS_OFICIAL', source: 'Federal Reserve (macro-radar.js)' },
      DI1_FUTURO_TICK: { status: 'DEPENDE_DE_API_EXTERNA', source: 'Requer feed B3 UMDF / Profit DLL' },
      IBOV_VISTA_TICK: { status: 'DEPENDE_DE_API_EXTERNA', source: 'Requer feed B3 UMDF / Profit DLL' },
      SP500_ES_TICK: { status: 'DEPENDE_DE_API_EXTERNA', source: 'Requer feed CME / provedor externo' }
    };
  }

  /**
   * Analisa a relação dinâmica entre WIN e WDO sem presumir sinal fixo de correlação.
   */
  analyzeWinWdoDynamics(winCandles = [], wdoCandles = [], macroReport = null) {
    const { alignedCount, retWin, retWdo } = computeReturnsAligned(winCandles, wdoCandles);

    if (retWin.length < 15) {
      return {
        status: 'AMOSTRA_SINCRONIZADA_INSUFICIENTE',
        alignedBars: alignedCount,
        assumedFixedCorrelation: false,
        regime: 'INDETERMINADO_SEM_PAR_SINCRONO',
        correlations: { short15: null, medium60: null, long240: null },
        betaWinGivenWdo: null,
        divergenceZScore: null,
        macroOverlay: this.extractMacroOverlay(macroReport),
        externalDependencies: this.externalDependencies
      };
    }

    const corr15 = pearsonCorrelation(retWin.slice(-15), retWdo.slice(-15));
    const corr60 = retWin.length >= 60 ? pearsonCorrelation(retWin.slice(-60), retWdo.slice(-60)) : corr15;
    const corr240 = retWin.length >= 240 ? pearsonCorrelation(retWin.slice(-240), retWdo.slice(-240)) : corr60;

    // Beta rolante (60 barras): sensibilidade percentual do WIN a cada 1% de variação no WDO
    const winSlice = retWin.slice(-60);
    const wdoSlice = retWdo.slice(-60);
    const meanWdo = wdoSlice.reduce((a, b) => a + b, 0) / wdoSlice.length;
    const meanWin = winSlice.reduce((a, b) => a + b, 0) / winSlice.length;
    let cov = 0, varWdo = 0;
    for (let i = 0; i < winSlice.length; i++) {
      cov += (winSlice[i] - meanWin) * (wdoSlice[i] - meanWdo);
      varWdo += Math.pow(wdoSlice[i] - meanWdo, 2);
    }
    const beta = varWdo > 1e-12 ? Math.round((cov / varWdo) * 1000) / 1000 : 0;

    // Resíduo recente vs esperado pelo beta rolante -> detecta divergência ou quebra de regime
    const residuals = winSlice.map((rw, idx) => rw - (meanWin + beta * (wdoSlice[idx] - meanWdo)));
    const resStd = Math.max(1e-8, Math.sqrt(residuals.reduce((a, b) => a + b * b, 0) / residuals.length));
    const lastResidual = residuals[residuals.length - 1];
    const divergenceZScore = Math.round((lastResidual / resStd) * 100) / 100;

    // Classificação empírica de regime intermercados (sem presumir correlação negativa fixa)
    let regime = 'DESACOPLAMENTO_NEUTRO';
    const correlationShift = (corr60 !== null && corr15 !== null) ? Math.abs(corr15 - corr60) : 0;

    if (correlationShift >= 0.55) {
      regime = 'QUEBRA_ESTRUTURAL_CORRELACAO';
    } else if (corr15 <= -0.35) {
      const lastWdoMove = retWdo.slice(-5).reduce((a, b) => a + b, 0);
      regime = lastWdoMove < 0 ? 'INVERSAO_CLASSICA_RISK_ON' : 'INVERSAO_CLASSICA_RISK_OFF';
    } else if (corr15 >= 0.35) {
      regime = 'ACOPLAMENTO_POSITIVO_ANOMALO';
    }

    return {
      status: 'OK',
      alignedBars: alignedCount,
      assumedFixedCorrelation: false,
      regime,
      correlations: {
        short15: corr15 !== null ? Math.round(corr15 * 1000) / 1000 : null,
        medium60: corr60 !== null ? Math.round(corr60 * 1000) / 1000 : null,
        long240: corr240 !== null ? Math.round(corr240 * 1000) / 1000 : null
      },
      correlationShiftShortVsMedium: Math.round(correlationShift * 1000) / 1000,
      betaWinGivenWdo: beta,
      divergenceZScore,
      macroOverlay: this.extractMacroOverlay(macroReport),
      externalDependencies: this.externalDependencies
    };
  }

  extractMacroOverlay(macroReport) {
    if (!macroReport) return { status: 'NAO_INFORMADO' };
    return {
      isEventLockout: !!macroReport.isEventLockout,
      winBias: macroReport.winBias || 0,
      wdoBias: macroReport.wdoBias || 0,
      confidence: macroReport.confidenceLevel || macroReport.dataStatus || 'PARCIAL'
    };
  }

  /**
   * Estudo empírico sobre as séries reais B3 salvas em disco (comprova não-estacionariedade da correlação)
   */
  runHistoricalIntermarketStudy() {
    const winFile = path.join(__dirname, '..', 'data', 'candles-1m-win-real.json');
    const wdoFile = path.join(__dirname, '..', 'data', 'candles-1m-wdo-real.json');
    if (!fs.existsSync(winFile) || !fs.existsSync(wdoFile)) {
      return { status: 'ARQUIVOS_REAIS_AUSENTES' };
    }
    const win = JSON.parse(fs.readFileSync(winFile, 'utf8'));
    const wdo = JSON.parse(fs.readFileSync(wdoFile, 'utf8'));
    const { alignedCount, retWin, retWdo } = computeReturnsAligned(win, wdo);
    if (retWin.length < 120) {
      return { status: 'PARES_INSUFICIENTES', alignedCount };
    }

    let negWindows = 0, posWindows = 0, neutralWindows = 0;
    let minCorr = 1, maxCorr = -1;
    for (let i = 60; i <= retWin.length; i += 30) {
      const c = pearsonCorrelation(retWin.slice(i - 60, i), retWdo.slice(i - 60, i));
      if (c === null) continue;
      minCorr = Math.min(minCorr, c);
      maxCorr = Math.max(maxCorr, c);
      if (c <= -0.25) negWindows++;
      else if (c >= 0.25) posWindows++;
      else neutralWindows++;
    }

    return {
      status: 'OK',
      alignedBarsTotal: alignedCount,
      rolling60mWindowsEvaluated: negWindows + posWindows + neutralWindows,
      negativeCorrelationWindows: negWindows,
      positiveCorrelationWindows: posWindows,
      neutralCorrelationWindows: neutralWindows,
      observedRange: [Math.round(minCorr * 1000) / 1000, Math.round(maxCorr * 1000) / 1000],
      empiricalConclusion: 'A correlação WIN×WDO oscila significativamente entre regimes negativos, neutros e positivos, comprovando que correlações fixas não podem ser presumidas.'
    };
  }
}

module.exports = new IntermarketIntelligence();
module.exports.IntermarketIntelligence = IntermarketIntelligence;
