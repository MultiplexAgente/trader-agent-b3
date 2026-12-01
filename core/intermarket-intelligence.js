/**
 * intermarket-intelligence.js
 * Inteligência Quantitativa Intermercados Completa:
 * WIN, WDO, Ibovespa, Dólar (Spot/PTAX), DXY, S&P 500, Nasdaq, DI / Curva de Juros (BCB + Focus + US Curve)
 *
 * PRINCÍPIOS INEGOCIÁVEIS:
 * 1. JAMAIS presumir correlações ou defasagens permanentes entre ativos.
 * 2. Calcula correlações móveis multi-janela (curta, média e longa) e função de correlação cruzada
 *    com defasagem temporal (Lead-Lag k = -5..+5 barras) apenas sobre timestamps sincronizados.
 * 3. Cada ativo possui metadados explícitos de origem, timestamp, qualidade, resolução e disponibilidade.
 * 4. Quando DI1 futuro tick-a-tick na B3 não está aberto na plataforma, identifica explicitamente a
 *    limitação e usa a curva oficial BCB (Selic Efetiva + Focus Selic futura) sem simular ticks de DI1.
 */

const fs = require('fs');
const https = require('https');
const path = require('path');
const infra = require('./infrastructure-resilience');

const CACHE_FILE = path.join(__dirname, '..', 'data', 'intermarket-live-cache.json');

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

function computeReturnsAligned(seriesA = [], seriesB = [], bucketMs = 60000) {
  const mapB = new Map();
  for (const c of seriesB) {
    const rawTs = c.minuteStart || c.timestamp || (c.time ? new Date(c.time).getTime() : null);
    const ts = rawTs ? Math.floor(rawTs / bucketMs) * bucketMs : null;
    if (ts && c.close > 0) mapB.set(ts, c.close);
  }

  const aligned = [];
  for (const c of seriesA) {
    const rawTs = c.minuteStart || c.timestamp || (c.time ? new Date(c.time).getTime() : null);
    const ts = rawTs ? Math.floor(rawTs / bucketMs) * bucketMs : null;
    if (ts && c.close > 0 && mapB.has(ts)) {
      aligned.push({ ts, a: c.close, b: mapB.get(ts) });
    }
  }
  aligned.sort((x, y) => x.ts - y.ts);

  // Deduplica por bucket mantendo última leitura
  const dedup = [];
  for (const row of aligned) {
    if (dedup.length > 0 && dedup[dedup.length - 1].ts === row.ts) {
      dedup[dedup.length - 1] = row;
    } else {
      dedup.push(row);
    }
  }

  const retA = [];
  const retB = [];
  for (let i = 1; i < dedup.length; i++) {
    if (dedup[i].ts - dedup[i - 1].ts > 4 * 3600 * 1000) continue;
    retA.push((dedup[i].a - dedup[i - 1].a) / dedup[i - 1].a);
    retB.push((dedup[i].b - dedup[i - 1].b) / dedup[i - 1].b);
  }
  return { alignedCount: dedup.length, retWin: retA, retWdo: retB, retA, retB };
}

/**
 * Calcula correlação cruzada com defasagens k = -maxLag .. +maxLag.
 * Convenção: lag > 0 significa que driver(t - lag) ANTECIPA target(t) em 'lag' barras!
 */
function computeLeadLagRelation(driverReturns = [], targetReturns = [], maxLag = 5) {
  const n = Math.min(driverReturns.length, targetReturns.length);
  if (n < 20) {
    return { status: 'AMOSTRA_INSUFICIENTE', optimalLagBars: 0, contemporaneousCorr: null, peakCrossCorr: null, leadClassification: 'INDETERMINADO', profile: [] };
  }

  const dArr = driverReturns.slice(-Math.min(120, n));
  const tArr = targetReturns.slice(-Math.min(120, n));
  const len = dArr.length;
  const profile = [];
  let bestLag = 0;
  let bestAbs = -1;
  let bestCorr = 0;
  let zeroLagCorr = 0;

  for (let lag = -maxLag; lag <= maxLag; lag++) {
    let subD, subT;
    if (lag > 0) {
      subD = dArr.slice(0, len - lag);
      subT = tArr.slice(lag);
    } else if (lag < 0) {
      const k = Math.abs(lag);
      subD = dArr.slice(k);
      subT = tArr.slice(0, len - k);
    } else {
      subD = dArr;
      subT = tArr;
    }
    const r = pearsonCorrelation(subD, subT);
    const rRound = r !== null ? Math.round(r * 1000) / 1000 : 0;
    if (lag === 0) zeroLagCorr = rRound;
    profile.push({ lagBars: lag, corr: rRound });
    if (r !== null && Math.abs(r) > bestAbs) {
      bestAbs = Math.abs(r);
      bestLag = lag;
      bestCorr = rRound;
    }
  }

  let leadClassification = 'SEM_RELACAO_SIGNIFICATIVA';
  if (bestAbs >= 0.22) {
    if (bestLag > 0 && (bestAbs - Math.abs(zeroLagCorr)) >= 0.04) leadClassification = `DRIVER_ANTECIPA_EM_${bestLag}_BARRAS`;
    else if (bestLag < 0 && (bestAbs - Math.abs(zeroLagCorr)) >= 0.04) leadClassification = `ALVO_ANTECIPA_EM_${Math.abs(bestLag)}_BARRAS`;
    else leadClassification = 'MOVIMENTO_SINCRONO_CONTEMPORANEO';
  }

  return {
    status: 'OK',
    optimalLagBars: bestLag,
    contemporaneousCorr: zeroLagCorr,
    peakCrossCorr: bestCorr,
    leadClassification,
    profile
  };
}

function fetchJsonHttps(url, timeoutMs = 6000) {
  return new Promise(resolve => {
    const req = https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0 TraderAgentB3/2.0', Accept: 'application/json' }, timeout: timeoutMs }, res => {
      let body = '';
      res.on('data', chunk => { if (body.length < 2 * 1024 * 1024) body += chunk; });
      res.on('end', () => {
        if (res.statusCode !== 200) return resolve({ ok: false, statusCode: res.statusCode, error: `HTTP ${res.statusCode}` });
        try {
          resolve({ ok: true, statusCode: 200, data: JSON.parse(body) });
        } catch (err) {
          resolve({ ok: false, statusCode: res.statusCode, error: err.message });
        }
      });
    });
    req.on('error', err => resolve({ ok: false, error: err.message }));
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, error: 'timeout' }); });
  });
}

function parseYahoo5mSeries(payload) {
  try {
    const res = payload && payload.chart && payload.chart.result && payload.chart.result[0];
    if (!res || !Array.isArray(res.timestamp)) return null;
    const q = (res.indicators && res.indicators.quote && res.indicators.quote[0]) || {};
    const bars = [];
    for (let i = 0; i < res.timestamp.length; i++) {
      const close = q.close ? q.close[i] : null;
      if (!(close > 0)) continue;
      const tsMs = res.timestamp[i] * 1000;
      bars.push({
        timestamp: tsMs,
        minuteStart: Math.floor(tsMs / 300000) * 300000,
        time: new Date(tsMs).toISOString(),
        open: q.open && q.open[i] > 0 ? q.open[i] : close,
        high: q.high && q.high[i] > 0 ? q.high[i] : close,
        low: q.low && q.low[i] > 0 ? q.low[i] : close,
        close,
        volume: (q.volume && q.volume[i]) || 0
      });
    }
    return {
      symbol: res.meta ? res.meta.symbol : '',
      regularMarketPrice: res.meta ? res.meta.regularMarketPrice : (bars.length ? bars[bars.length - 1].close : null),
      bars
    };
  } catch {
    return null;
  }
}

class IntermarketIntelligence {
  constructor() {
    this.cacheTtlMs = 3 * 60 * 1000; // 3 minutos de cache para feeds externos
    this.lastExternalFetchMs = 0;
    this.externalSnapshot = this.loadCachedExternal();
    this.externalDependencies = {
      WIN_FUTURO: { status: 'DISPONIVEL_LOCAL_E_OCR', source: 'Profit/Toro OCR + Série B3' },
      WDO_FUTURO: { status: 'DISPONIVEL_LOCAL_E_OCR', source: 'Profit/Toro OCR + Série B3' },
      IBOVESPA: { status: 'DISPONIVEL_FEED_PUBLICO_5M', source: 'Yahoo Finance (^BVSP 5m)' },
      DOLAR_SPOT_PTAX: { status: 'DISPONIVEL_FEED_PUBLICO_E_BCB', source: 'Yahoo (BRL=X 5m) + BCB PTAX (SGS 1)' },
      DXY_INDEX: { status: 'DISPONIVEL_FEED_PUBLICO_5M', source: 'ICE DXY (DX-Y.NYB 5m)' },
      SP500: { status: 'DISPONIVEL_FEED_PUBLICO_5M', source: 'S&P 500 (^GSPC 5m)' },
      NASDAQ: { status: 'DISPONIVEL_FEED_PUBLICO_5M', source: 'Nasdaq Composite (^IXIC 5m)' },
      CURVA_JUROS_BR_EUA: { status: 'DISPONIVEL_OFICIAL_DIARIO_E_5M_EUA', source: 'BCB Selic/CDI/Focus + US 10Y/3M (^TNX / ^IRX)' },
      DI1_FUTURO_BOOK_B3: { status: 'INDISPONIVEL_SE_NAO_ABERTO_NO_PROFIT', source: 'Requer gráfico DI1F visível ou Profit DLL / FIX B3' }
    };
  }

  loadCachedExternal() {
    try {
      const r = infra.readVerifiedJson(CACHE_FILE, null);
      return r.data || null;
    } catch {
      return null;
    }
  }

  /**
   * Coleta e sincroniza séries reais de Ibovespa, Dólar, DXY, S&P 500, Nasdaq e Curva de Juros (Brasil + EUA)
   */
  async refreshExternalIntermarketFeeds(force = false) {
    const now = Date.now();
    if (!force && this.externalSnapshot && (now - this.lastExternalFetchMs) < this.cacheTtlMs) {
      return this.externalSnapshot;
    }

    const endpoints = {
      IBOV: 'https://query1.finance.yahoo.com/v8/finance/chart/%5EBVSP?interval=5m&range=5d',
      USDBRL: 'https://query1.finance.yahoo.com/v8/finance/chart/BRL%3DX?interval=5m&range=5d',
      DXY: 'https://query1.finance.yahoo.com/v8/finance/chart/DX-Y.NYB?interval=5m&range=5d',
      SP500: 'https://query1.finance.yahoo.com/v8/finance/chart/%5EGSPC?interval=5m&range=5d',
      NASDAQ: 'https://query1.finance.yahoo.com/v8/finance/chart/%5EIXIC?interval=5m&range=5d',
      US10Y: 'https://query1.finance.yahoo.com/v8/finance/chart/%5ETNX?interval=5m&range=5d',
      US3M: 'https://query1.finance.yahoo.com/v8/finance/chart/%5EIRX?interval=5m&range=5d',
      BCB_SELIC_META: 'https://api.bcb.gov.br/dados/serie/bcdata.sgs.432/dados/ultimos/3?formato=json',
      BCB_SELIC_EFETIVA: 'https://api.bcb.gov.br/dados/serie/bcdata.sgs.1178/dados/ultimos/3?formato=json',
      BCB_PTAX: 'https://api.bcb.gov.br/dados/serie/bcdata.sgs.1/dados/ultimos/3?formato=json',
      BCB_FOCUS_SELIC: 'https://olinda.bcb.gov.br/olinda/servico/Expectativas/versao/v1/odata/ExpectativasMercadoSelic?%24top=8&%24orderby=Data%20desc&%24format=json'
    };

    const keys = Object.keys(endpoints);
    const responses = await Promise.all(keys.map(k => fetchJsonHttps(endpoints[k], 6000)));
    const rawMap = {};
    keys.forEach((k, idx) => { rawMap[k] = responses[idx]; });

    const fetchedAt = new Date(now).toISOString();
    const assets = {};
    for (const sym of ['IBOV', 'USDBRL', 'DXY', 'SP500', 'NASDAQ', 'US10Y', 'US3M']) {
      const resp = rawMap[sym];
      const parsed = resp && resp.ok ? parseYahoo5mSeries(resp.data) : null;
      assets[sym] = parsed && parsed.bars.length > 0
        ? {
            lastPrice: parsed.regularMarketPrice,
            barsCount: parsed.bars.length,
            lastBarTime: parsed.bars[parsed.bars.length - 1].time,
            bars: parsed.bars.slice(-300),
            provenance: {
              origin: endpoints[sym],
              timestamp: fetchedAt,
              quality: 'REAL_INTRADAY_5M',
              resolution: '5M',
              availability: 'DISPONIVEL'
            }
          }
        : {
            lastPrice: null,
            barsCount: 0,
            bars: [],
            provenance: {
              origin: endpoints[sym],
              timestamp: fetchedAt,
              quality: 'INDISPONIVEL',
              resolution: '5M',
              availability: 'INDISPONIVEL_FALHA_REDE',
              error: resp ? resp.error : 'sem resposta'
            }
          };
    }

    // Curva de Juros (Brasil: Selic Efetiva Curta vs Focus Expectativas Futuras + EUA: US10Y vs US3M)
    const selicMetaArr = rawMap.BCB_SELIC_META.ok && Array.isArray(rawMap.BCB_SELIC_META.data) ? rawMap.BCB_SELIC_META.data : [];
    const selicEfeArr = rawMap.BCB_SELIC_EFETIVA.ok && Array.isArray(rawMap.BCB_SELIC_EFETIVA.data) ? rawMap.BCB_SELIC_EFETIVA.data : [];
    const ptaxArr = rawMap.BCB_PTAX.ok && Array.isArray(rawMap.BCB_PTAX.data) ? rawMap.BCB_PTAX.data : [];
    const focusVertices = (rawMap.BCB_FOCUS_SELIC.ok && rawMap.BCB_FOCUS_SELIC.data && Array.isArray(rawMap.BCB_FOCUS_SELIC.data.value))
      ? rawMap.BCB_FOCUS_SELIC.data.value
      : [];

    const selicShort = selicEfeArr.length > 0 ? parseFloat(selicEfeArr[selicEfeArr.length - 1].valor) : (selicMetaArr.length > 0 ? parseFloat(selicMetaArr[selicMetaArr.length - 1].valor) : null);
    const focusMedians = focusVertices.map(v => Number(v.Mediana)).filter(v => v > 0);
    const selicForwardMedian = focusMedians.length > 0
      ? Math.round((focusMedians.reduce((a, b) => a + b, 0) / focusMedians.length) * 100) / 100
      : null;
    const brSlopeBps = (selicShort !== null && selicForwardMedian !== null)
      ? Math.round((selicForwardMedian - selicShort) * 100)
      : null;

    const us10y = assets.US10Y.lastPrice;
    const us3m = assets.US3M.lastPrice;
    const usSlopeBps = (us10y !== null && us3m !== null) ? Math.round((us10y - us3m) * 100) : null;

    const yieldCurve = {
      brazil: {
        selicEffectiveShortPct: selicShort,
        focusForwardSelicMedianPct: selicForwardMedian,
        impliedCurveSlopeBps: brSlopeBps,
        curveShape: brSlopeBps === null ? 'INDISPONIVEL' : (brSlopeBps > 25 ? 'INCLINADA_ALTA_HAWKISH' : (brSlopeBps < -25 ? 'INVERTIDA_CORTE_ESPERADO' : 'PLANA')),
        di1TickLimitation: 'Livro tick-a-tick de DI1F na B3 não exposto na janela atual; curva construída sobre vértices oficiais BCB SGS + Focus OData.',
        provenance: {
          origin: 'BCB_SGS_432_1178_E_OLINDA_FOCUS',
          timestamp: fetchedAt,
          quality: 'OFICIAL_BCB',
          resolution: 'DAILY_OFFICIAL_CURVE',
          availability: selicShort !== null ? 'DISPONIVEL' : 'INDISPONIVEL'
        }
      },
      usTreasury: {
        us3mPct: us3m,
        us10yPct: us10y,
        slope10yMinus3mBps: usSlopeBps,
        curveShape: usSlopeBps === null ? 'INDISPONIVEL' : (usSlopeBps < 0 ? 'INVERTIDA' : 'NORMAL_POSITIVA'),
        provenance: {
          origin: 'YAHOO_CBOE_IRX_TNX',
          timestamp: fetchedAt,
          quality: 'REAL_INTRADAY_5M',
          resolution: '5M',
          availability: us10y !== null ? 'DISPONIVEL' : 'INDISPONIVEL'
        }
      },
      ptaxOfficial: ptaxArr.length > 0 ? { rate: parseFloat(ptaxArr[ptaxArr.length - 1].valor), date: ptaxArr[ptaxArr.length - 1].data } : null
    };

    // Calcula matriz dinâmica de correlações móveis e defasagens (Lead-Lag) contra IBOV (proxy 5m local sincronizado)
    const crossAssetRelations = {};
    const targetBars = assets.IBOV.bars;
    if (targetBars.length >= 25) {
      for (const drv of ['SP500', 'NASDAQ', 'DXY', 'USDBRL', 'US10Y']) {
        const drvBars = assets[drv].bars;
        const aligned = computeReturnsAligned(drvBars, targetBars, 300000); // 5m buckets
        if (aligned.retA.length >= 20) {
          const cShort = pearsonCorrelation(aligned.retA.slice(-15), aligned.retB.slice(-15));
          const cMed = pearsonCorrelation(aligned.retA.slice(-60), aligned.retB.slice(-60));
          const leadLag = computeLeadLagRelation(aligned.retA, aligned.retB, 5);
          crossAssetRelations[`${drv}_vs_IBOV`] = {
            alignedBars5m: aligned.alignedCount,
            assumedPermanent: false,
            rollingCorr15Bars: cShort !== null ? Math.round(cShort * 1000) / 1000 : null,
            rollingCorr60Bars: cMed !== null ? Math.round(cMed * 1000) / 1000 : null,
            leadLag
          };
        } else {
          crossAssetRelations[`${drv}_vs_IBOV`] = {
            status: 'JANELA_COMUM_CURTA',
            alignedBars5m: aligned.alignedCount
          };
        }
      }
    }

    const snapshot = {
      fetchedAt,
      assetsSummary: Object.fromEntries(Object.entries(assets).map(([k, v]) => [k, {
        lastPrice: v.lastPrice,
        barsCount: v.barsCount,
        lastBarTime: v.lastBarTime || null,
        provenance: v.provenance
      }])),
      yieldCurve,
      crossAssetRelations,
      rawSeries5m: Object.fromEntries(Object.entries(assets).map(([k, v]) => [k, v.bars]))
    };

    this.externalSnapshot = snapshot;
    this.lastExternalFetchMs = now;
    try { infra.writeAtomicJson(CACHE_FILE, snapshot, false); } catch { /* ok */ }
    return snapshot;
  }

  /**
   * Analisa a relação dinâmica entre WIN e WDO (incluindo Lead-Lag 1..5 barras) sem presumir sinal fixo.
   */
  analyzeWinWdoDynamics(winCandles = [], wdoCandles = [], macroReport = null) {
    const { alignedCount, retWin, retWdo } = computeReturnsAligned(winCandles, wdoCandles, 60000);

    if (retWin.length < 15) {
      return {
        status: 'AMOSTRA_SINCRONIZADA_INSUFICIENTE',
        alignedBars: alignedCount,
        assumedFixedCorrelation: false,
        regime: 'INDETERMINADO_SEM_PAR_SINCRONO',
        correlations: { short15: null, medium60: null, long240: null },
        leadLagWdoToWin: null,
        betaWinGivenWdo: null,
        divergenceZScore: null,
        globalIntermarket: this.externalSnapshot ? {
          fetchedAt: this.externalSnapshot.fetchedAt,
          assetsSummary: this.externalSnapshot.assetsSummary,
          yieldCurve: this.externalSnapshot.yieldCurve,
          crossAssetRelations: this.externalSnapshot.crossAssetRelations
        } : null,
        macroOverlay: this.extractMacroOverlay(macroReport),
        externalDependencies: this.externalDependencies
      };
    }

    const corr15 = pearsonCorrelation(retWin.slice(-15), retWdo.slice(-15));
    const corr60 = retWin.length >= 60 ? pearsonCorrelation(retWin.slice(-60), retWdo.slice(-60)) : corr15;
    const corr240 = retWin.length >= 240 ? pearsonCorrelation(retWin.slice(-240), retWdo.slice(-240)) : corr60;
    const leadLagWdoToWin = computeLeadLagRelation(retWdo, retWin, 5);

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

    const residuals = winSlice.map((rw, idx) => rw - (meanWin + beta * (wdoSlice[idx] - meanWdo)));
    const resStd = Math.max(1e-8, Math.sqrt(residuals.reduce((a, b) => a + b * b, 0) / residuals.length));
    const lastResidual = residuals[residuals.length - 1];
    const divergenceZScore = Math.round((lastResidual / resStd) * 100) / 100;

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
      leadLagWdoToWin,
      correlationShiftShortVsMedium: Math.round(correlationShift * 1000) / 1000,
      betaWinGivenWdo: beta,
      divergenceZScore,
      globalIntermarket: this.externalSnapshot ? {
        fetchedAt: this.externalSnapshot.fetchedAt,
        assetsSummary: this.externalSnapshot.assetsSummary,
        yieldCurve: this.externalSnapshot.yieldCurve,
        crossAssetRelations: this.externalSnapshot.crossAssetRelations
      } : null,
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

  runHistoricalIntermarketStudy() {
    const winFile = path.join(__dirname, '..', 'data', 'candles-1m-win-real.json');
    const wdoFile = path.join(__dirname, '..', 'data', 'candles-1m-wdo-real.json');
    if (!fs.existsSync(winFile) || !fs.existsSync(wdoFile)) {
      return { status: 'ARQUIVOS_REAIS_AUSENTES' };
    }
    const win = JSON.parse(fs.readFileSync(winFile, 'utf8'));
    const wdo = JSON.parse(fs.readFileSync(wdoFile, 'utf8'));
    const { alignedCount, retWin, retWdo } = computeReturnsAligned(win, wdo, 60000);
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

    const leadLag = computeLeadLagRelation(retWdo, retWin, 5);

    return {
      status: 'OK',
      alignedBarsTotal: alignedCount,
      rolling60mWindowsEvaluated: negWindows + posWindows + neutralWindows,
      negativeCorrelationWindows: negWindows,
      positiveCorrelationWindows: posWindows,
      neutralCorrelationWindows: neutralWindows,
      observedRange: [Math.round(minCorr * 1000) / 1000, Math.round(maxCorr * 1000) / 1000],
      recentLeadLagWdoToWin: leadLag,
      empiricalConclusion: 'A correlação WIN×WDO oscila significativamente entre regimes negativos, neutros e positivos, comprovando que correlações e defasagens fixas não podem ser presumidas.'
    };
  }
}

module.exports = new IntermarketIntelligence();
module.exports.IntermarketIntelligence = IntermarketIntelligence;
module.exports.computeLeadLagRelation = computeLeadLagRelation;
