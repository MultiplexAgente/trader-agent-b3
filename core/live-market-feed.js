/**
 * live-market-feed.js
 * Feed de Mercado ATUAL e Validado — Agente Trader B3
 *
 * - Lê a janela do Toro Trader via extrator OCR (scripts/toro-live-extractor.ps1).
 * - Valida cada leitura (preço > 0, coerência OHLC, saltos implausíveis, ativo identificado).
 * - Agrega leituras em candles de 1 minuto ATUAIS por ativo (WIN / WDO), marcando o candle
 *   em formação (isClosed=false) separadamente dos candles fechados.
 * - Registra Cumulative Delta, Volume Financeiro, indicadores da tela e latência de captura.
 * - NUNCA mistura candles históricos de arquivo com o feed atual.
 */

const { execFile } = require('child_process');
const path = require('path');
const EventEmitter = require('events');

const EXTRACTOR_SCRIPT = path.join(__dirname, '..', 'scripts', 'toro-live-extractor.ps1');

function normalizeAsset(code) {
  const c = String(code || '').toUpperCase();
  if (c.startsWith('WDO') || c.startsWith('DOL')) return 'WDO';
  if (c.startsWith('WIN') || c.startsWith('IND')) return 'WIN';
  return null;
}

function defaultExtractor() {
  return new Promise(resolve => {
    execFile('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', EXTRACTOR_SCRIPT],
      { windowsHide: true, timeout: 15000, maxBuffer: 4 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) return resolve({ success: false, error: stderr || error.message });
        try {
          resolve(JSON.parse(stdout.trim()));
        } catch (e) {
          resolve({ success: false, error: `Saída do extrator inválida: ${e.message}` });
        }
      });
  });
}

class LiveMarketFeed extends EventEmitter {
  constructor(options = {}) {
    super();
    this.extractor = options.extractor || defaultExtractor;
    this.now = options.now || (() => Date.now());
    this.maxAgeMs = options.maxAgeMs || 12000;
    this.maxJumpPct = options.maxJumpPct || 2.5; // salto > 2,5% entre leituras = erro de OCR
    this.maxCandles = options.maxCandles || 600;
    this.reset();
  }

  reset() {
    this.candles = { WIN: [], WDO: [] };
    this.lastPrice = { WIN: null, WDO: null };
    this.lastValidAt = { WIN: null, WDO: null };
    this.lastDelta = { WIN: 0, WDO: 0 };
    this.hasInitializedDelta = { WIN: false, WDO: false };
    this.lastAggressionRatio = { WIN: 50.0, WDO: 50.0 };
    this.lastSnapshot = null;
    this.lastValidSnapshot = null;
    this.cachedIndicators = {};
    this.lastError = null;
    this.lastLatencyMs = 0;
    this.consecutiveFailures = 0;
    this.stats = { polls: 0, valid: 0, rejected: 0, recoveries: 0 };
  }

  validateSnapshot(snap) {
    if (!snap || !snap.success) return { valid: false, reason: (snap && snap.error) || 'Leitura da plataforma falhou.' };
    const md = snap.marketData || {};
    const c = md.candle || {};
    const asset = normalizeAsset(snap.platformState && snap.platformState.asset);
    if (!asset) return { valid: false, reason: 'Ativo do gráfico não identificado (WIN/WDO).' };
    if (!(c.close > 0)) return { valid: false, reason: 'Preço atual não lido na tela (OCR sem cotação).' };
    if (c.high > 0 && c.low > 0) {
      if (c.high < c.low) return { valid: false, reason: `OHLC incoerente (máx ${c.high} < mín ${c.low}).` };
      if (c.close > c.high || c.close < c.low) return { valid: false, reason: `Fechamento ${c.close} fora da faixa ${c.low}-${c.high}.` };
    }
    const prev = this.lastPrice[asset];
    if (prev) {
      const jump = Math.abs(c.close - prev) / prev * 100;
      if (jump > this.maxJumpPct) return { valid: false, reason: `Salto implausível de ${jump.toFixed(2)}% entre leituras (provável erro de OCR).` };
    }
    return { valid: true, asset, price: c.close, candle: c, marketData: md };
  }

  ingestTick(asset, price, ts, candleData = {}, marketData = {}) {
    const minuteStart = Math.floor(ts / 60000) * 60000;
    const list = this.candles[asset];
    const last = list[list.length - 1];
    const finVol = Number(marketData.financialVolume) > 0 ? Number(marketData.financialVolume) : 0;
    const cumDelta = Number.isFinite(Number(marketData.cumulativeDeltaNumeric))
      ? Number(marketData.cumulativeDeltaNumeric)
      : this.lastDelta[asset];

    if (!this.hasInitializedDelta[asset]) {
      // Primeiro tick após conexão: ancora o delta acumulado do dia sem gerar spike artificial de agressão
      this.hasInitializedDelta[asset] = true;
      this.lastDelta[asset] = cumDelta;
      this.lastAggressionRatio[asset] = 50.0;
    } else {
      const deltaStep = cumDelta - (this.lastDelta[asset] || 0);
      if (deltaStep !== 0) {
        const scaled = 50 + Math.tanh(deltaStep / 1500) * 35;
        this.lastAggressionRatio[asset] = Math.round(scaled * 10) / 10;
      } else {
        // Decaimento suave em direção ao neutro quando não há nova agressão líquida
        this.lastAggressionRatio[asset] = Math.round((this.lastAggressionRatio[asset] * 0.8 + 50.0 * 0.2) * 10) / 10;
      }
      this.lastDelta[asset] = cumDelta;
    }

    const aggr = this.lastAggressionRatio[asset];

    if (last && last.minuteStart === minuteStart) {
      last.high = Math.max(last.high, price);
      last.low = Math.min(last.low, price);
      last.close = price;
      if (finVol > 0) {
        last.volume = finVol;
        last.buyerVolume = Math.round(finVol * (aggr / 100));
        last.sellerVolume = Math.max(0, finVol - last.buyerVolume);
        last.volumeAvailable = true;
      }
      last.cumDelta = cumDelta;
      last.ticks++;
    } else {
      if (last) last.isClosed = true;
      const openPx = last ? price : (candleData.open > 0 ? candleData.open : price);
      const highPx = last ? price : (candleData.high > 0 ? Math.max(candleData.high, price) : price);
      const lowPx  = last ? price : (candleData.low > 0 ? Math.min(candleData.low, price) : price);
      const buyerVol = finVol > 0 ? Math.round(finVol * (aggr / 100)) : 0;
      list.push({
        minuteStart,
        time: new Date(minuteStart).toISOString(),
        timestamp: minuteStart,
        open: openPx,
        high: highPx,
        low: lowPx,
        close: price,
        volume: finVol,
        buyerVolume: buyerVol,
        sellerVolume: Math.max(0, finVol - buyerVol),
        volumeAvailable: finVol > 0,
        cumDelta,
        ticks: 1,
        isClosed: false,
        source: 'LIVE_FEED_TORO_OCR'
      });
      if (list.length > this.maxCandles) list.shift();
    }
  }

  async poll() {
    this.stats.polls++;
    let snap;
    try {
      snap = await this.extractor();
    } catch (err) {
      snap = { success: false, error: err.message };
    }
    const ts = this.now();
    this.lastLatencyMs = Number(snap && snap.latencyMs) || 0;
    this.lastSnapshot = { ...snap, receivedAt: ts };
    const v = this.validateSnapshot(snap);
    if (!v.valid) {
      this.stats.rejected++;
      this.consecutiveFailures++;
      this.lastError = v.reason;
      return { valid: false, reason: v.reason, snapshot: this.lastSnapshot, consecutiveFailures: this.consecutiveFailures };
    }
    if (this.consecutiveFailures > 0) {
      this.stats.recoveries++;
    }
    this.consecutiveFailures = 0;
    this.stats.valid++;
    this.lastError = null;
    this.lastPrice[v.asset] = v.price;
    this.lastValidAt[v.asset] = ts;
    this.lastValidSnapshot = this.lastSnapshot;
    this.ingestTick(v.asset, v.price, ts, v.candle, v.marketData);
    this.emit('tick', {
      asset: v.asset,
      price: v.price,
      cumulativeDelta: this.lastDelta[v.asset],
      aggressionRatio: this.lastAggressionRatio[v.asset],
      latencyMs: this.lastLatencyMs,
      ts
    });
    return {
      valid: true,
      asset: v.asset,
      price: v.price,
      cumulativeDelta: this.lastDelta[v.asset],
      aggressionRatio: this.lastAggressionRatio[v.asset],
      latencyMs: this.lastLatencyMs,
      snapshot: this.lastSnapshot
    };
  }

  isFresh(asset) {
    const t = this.lastValidAt[asset];
    return !!t && (this.now() - t) <= this.maxAgeMs;
  }

  getCandles(asset) {
    return (this.candles[asset] || []).slice();
  }

  getPlatformIndicators() {
    const s = this.lastValidSnapshot;
    if (!s || !s.marketData) return null;
    const { candle, ...ind } = s.marketData;
    const now = this.now();
    this.cachedIndicators = this.cachedIndicators || {};
    for (const k of ['vwap', 'ema9', 'ema21', 'atrUpper', 'atrLower', 'rsi', 'ravi', 'financialVolume']) {
      if (typeof ind[k] === 'number' && ind[k] !== 0) {
        this.cachedIndicators[k] = { v: ind[k], ts: now };
      } else if (this.cachedIndicators[k] && (now - this.cachedIndicators[k].ts) <= 15000) {
        ind[k] = this.cachedIndicators[k].v;
      }
    }
    return { ...ind, provisional: true, source: 'PLATAFORMA_OCR' };
  }

  getStatus() {
    return {
      source: 'LIVE_FEED_TORO_OCR',
      lastPrice: this.lastPrice,
      lastValidAt: this.lastValidAt,
      lastDelta: this.lastDelta,
      lastAggressionRatio: this.lastAggressionRatio,
      lastLatencyMs: this.lastLatencyMs,
      consecutiveFailures: this.consecutiveFailures,
      fresh: { WIN: this.isFresh('WIN'), WDO: this.isFresh('WDO') },
      candlesCount: { WIN: this.candles.WIN.length, WDO: this.candles.WDO.length },
      lastError: this.lastError,
      stats: this.stats
    };
  }
}

module.exports = new LiveMarketFeed();
module.exports.LiveMarketFeed = LiveMarketFeed;
module.exports.normalizeAsset = normalizeAsset;
