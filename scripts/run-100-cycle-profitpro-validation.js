/**
 * run-100-cycle-profitpro-validation.js
 * Executa 100 ciclos consecutivos reais de captura via LiveMarketFeed + Worker Persistente
 * contra o ProfitPro em execução, registrando latência, validação cruzada de preço,
 * integridade L1 do DOM, indicadores do gráfico, boleta/stop/PnL, T&T/corretoras e WIN/WDO.
 * 100% somente-leitura (zero ordens enviadas).
 */

const fs = require('fs');
const path = require('path');
const liveMarketFeed = require('../core/live-market-feed');

const OUT_FILE = path.join(__dirname, '..', 'data', 'validation-100-cycles-profitpro.json');
const TOTAL_CYCLES = 100;

(async () => {
  console.log(`[VALIDAÇÃO 100 CICLOS] Iniciando ${TOTAL_CYCLES} capturas consecutivas reais do ProfitPro...`);
  liveMarketFeed.reanchor();

  const records = [];
  let validCount = 0;
  let rejectedCount = 0;
  let priceValidatedCount = 0;
  let priceDivergenceCount = 0;
  let domL1ReadableCount = 0;
  let stopRecognizedCount = 0;
  const latencies = [];

  for (let i = 1; i <= TOTAL_CYCLES; i++) {
    const t0 = Date.now();
    const res = await liveMarketFeed.poll();
    const totalMs = Date.now() - t0;
    const snap = liveMarketFeed.lastSnapshot || {};
    const md = snap.marketData || {};
    const of = md.orderFlow || {};
    const pv = snap.priceValidation || {};
    const ps = snap.platformState || {};

    if (res.valid) validCount++; else rejectedCount++;
    if (pv.valid) priceValidatedCount++; else priceDivergenceCount++;
    if (of.domL1Readable) domL1ReadableCount++;
    if (ps.stopOffsetPts > 0) stopRecognizedCount++;
    if (snap.latencyMs > 0) latencies.push(snap.latencyMs);

    const rec = {
      cycle: i,
      timestamp: snap.capturedAt || new Date().toISOString(),
      sourceClock: ps.replayClock || of.domClock || '',
      latencyMs: snap.latencyMs || totalMs,
      totalPollMs: totalMs,
      valid: !!res.valid,
      rejectReason: res.valid ? null : res.reason,
      asset: ps.asset || '',
      candleClose: md.candle ? md.candle.close : 0,
      domLastPrice: of.domLastPrice || 0,
      priceDivergencePts: pv.divergencePts !== undefined ? pv.divergencePts : null,
      priceValid: !!pv.valid,
      priceStatus: pv.status || 'DESCONHECIDO',
      origin: pv.origin || 'PERSISTENT_MULTI_MDI',
      quality: pv.quality || (res.valid ? 'VALIDADO' : 'REJEITADO'),
      domAvailable: !!of.domAvailable,
      domL1Readable: !!of.domL1Readable,
      domL1Reason: of.domL1Reason || '',
      bestBid: of.bestBid ? `${of.bestBid.price}x${of.bestBid.qty}` : null,
      bestAsk: of.bestAsk ? `${of.bestAsk.price}x${of.bestAsk.qty}` : null,
      spreadPts: of.spreadPts !== undefined ? of.spreadPts : null,
      totalBidDepth: of.totalBidDepth || 0,
      totalAskDepth: of.totalAskDepth || 0,
      vwap: md.vwap || 0,
      sampleVwapCount: Array.isArray(md.sampleVwap) ? md.sampleVwap.length : 0,
      vwapBandsCount: Array.isArray(md.vwapBands) ? md.vwapBands.length : 0,
      ema9: md.ema9 || 0,
      ema21: md.ema21 || 0,
      atrUpper: md.atrUpper || 0,
      atrLower: md.atrLower || 0,
      cumDelta: md.cumulativeDeltaNumeric || 0,
      trBuyAgg: md.candleBuyAggression || 0,
      trSellAgg: md.candleSellAggression || 0,
      stochRsi: md.stochRsi !== undefined ? md.stochRsi : -1,
      finVol: md.financialVolume || 0,
      stopOffsetPts: ps.stopOffsetPts || 0,
      configuredOrderQty: ps.configuredOrderQty || 0,
      hasOpenPosition: !!ps.hasOpenPosition,
      dayPnlText: ps.dayPnlText || '',
      brokersCount: of.timesAndTradesTabs && Array.isArray(of.timesAndTradesTabs.brokersExtracted) ? of.timesAndTradesTabs.brokersExtracted.length : 0,
      vapLevelsCount: md.vapLevelsCount || 0,
      mdiWindowsCaptured: snap.mdiWindows || {}
    };

    records.push(rec);
    if (i % 10 === 0 || i === 1) {
      console.log(`Ciclo ${String(i).padStart(3, '0')}/${TOTAL_CYCLES} | latency=${rec.latencyMs}ms | close=${rec.candleClose} | dom=${rec.domLastPrice} | div=${rec.priceDivergencePts} | L1=${rec.domL1Readable} | stop=${rec.stopOffsetPts}`);
    }
  }

  liveMarketFeed.constructor.shutdownPersistentWorker ? null : null;
  const { shutdownPersistentWorker } = require('../core/live-market-feed');
  if (typeof shutdownPersistentWorker === 'function') shutdownPersistentWorker();

  latencies.sort((a, b) => a - b);
  const p50 = latencies.length ? latencies[Math.floor(latencies.length * 0.5)] : 0;
  const p95 = latencies.length ? latencies[Math.floor(latencies.length * 0.95)] : 0;
  const minMs = latencies.length ? latencies[0] : 0;
  const maxMs = latencies.length ? latencies[latencies.length - 1] : 0;
  const avgMs = latencies.length ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : 0;

  const summary = {
    executedAt: new Date().toISOString(),
    totalCycles: TOTAL_CYCLES,
    validSnapshots: validCount,
    rejectedSnapshots: rejectedCount,
    priceValidatedCount,
    priceDivergenceCount,
    domL1ReadableCount,
    stopRecognizedCount,
    simultaneousFeedStatus: liveMarketFeed.simultaneousFeedStatus,
    divergenceLogCount: (liveMarketFeed.divergenceLog || []).length,
    latencyStatsMs: { min: minMs, p50, avg: avgMs, p95, max: maxMs },
    cycles: records
  };

  fs.writeFileSync(OUT_FILE, JSON.stringify(summary, null, 2), 'utf8');
  console.log(`\n[RESUMO 100 CICLOS] Válidos=${validCount}/100 | Rejeitados=${rejectedCount}/100 | Preço Validado=${priceValidatedCount}/100 | L1 DOM Íntegro=${domL1ReadableCount}/100 | Stop Reconhecido=${stopRecognizedCount}/100`);
  console.log(`[LATÊNCIA] min=${minMs}ms | p50=${p50}ms | avg=${avgMs}ms | p95=${p95}ms | max=${maxMs}ms`);
  console.log(`[SIMULTÂNEO] ${JSON.stringify(liveMarketFeed.simultaneousFeedStatus)}`);
  console.log(`[ARQUIVO] ${OUT_FILE}`);
})();
