/**
 * audit-profitpro-live-runner.js
 * Auditoria estritamente SOMENTE-LEITURA da integração em tempo real:
 * ProfitPro -> toro-live-extractor.ps1 -> live-market-feed.js -> Multitemporal (15M/5M/2M) -> 6 Núcleos de Inteligência.
 * PROIBIDO enviar ordens, alterar posições, stops, ambiente ou layout.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const liveMarketFeed = require('../core/live-market-feed');
const statisticalEngine = require('../core/statistical-engine');
const technicalMatrix = require('../core/technical-matrix');
const contextualAnalyzer = require('../core/contextual-technical-analyzer');
const strategyManager = require('../core/strategy-manager');
const decisionEngine = require('../core/decision-engine');
const marketPerceptionEngine = require('../core/market-perception-engine');
const aiGovernance = require('../core/ai-governance-registry');
const agentLearningMemory = require('../core/agent-learning-memory');
const intermarketIntelligence = require('../core/intermarket-intelligence');
const macroRadar = require('../core/macro-radar');
const riskManager = require('../core/risk-manager');
const safetyWatchdog = require('../core/safety-watchdog');
const environmentManager = require('../core/environment-manager');

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

function auditCandleSeries(candles, label) {
  if (!Array.isArray(candles) || candles.length === 0) {
    return { label, count: 0, closedCount: 0, formingCount: 0, duplicates: 0, outOfOrder: 0, gapsGreaterThanExpected: 0 };
  }
  let closedCount = 0;
  let formingCount = 0;
  let duplicates = 0;
  let outOfOrder = 0;
  let gaps = 0;
  const expectedStepMs = label === '15M' ? 900000 : (label === '5M' ? 300000 : (label === '2M' ? 120000 : 60000));

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    if (c.isClosed) closedCount++; else formingCount++;
    if (i > 0) {
      const tPrev = c.minuteStart ? candles[i - 1].minuteStart : new Date(candles[i - 1].time).getTime();
      const tCurr = c.minuteStart ? c.minuteStart : new Date(c.time).getTime();
      if (tCurr === tPrev) duplicates++;
      else if (tCurr < tPrev) outOfOrder++;
      else if ((tCurr - tPrev) > expectedStepMs * 1.5 && (tCurr - tPrev) < 3600000 * 6) gaps++;
    }
  }
  return {
    label,
    count: candles.length,
    closedCount,
    formingCount,
    duplicates,
    outOfOrder,
    intradayGaps: gaps,
    firstTime: candles[0].time,
    lastTime: candles[candles.length - 1].time,
    lastCandle: candles[candles.length - 1]
  };
}

(async () => {
  console.log('[AUDITORIA] 1/3 Executando probe Win32 / UIAutomation / InputDesktop...');
  const psProbePath = path.join(__dirname, 'audit-profitpro-live-visibility.ps1');
  const probeRaw = execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', psProbePath], {
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024
  });
  const win32Probe = JSON.parse(probeRaw.trim());

  console.log('[AUDITORIA] 2/3 Coletando 3 ciclos reais consecutivos do ProfitPro via liveMarketFeed.poll()...');
  const samples = [];
  for (let i = 0; i < 3; i++) {
    const tStart = Date.now();
    const pollRes = await liveMarketFeed.poll();
    const elapsedTotalMs = Date.now() - tStart;
    const snap = liveMarketFeed.lastSnapshot || {};
    samples.push({
      sampleIndex: i + 1,
      capturedWallClock: new Date().toISOString(),
      valid: pollRes.valid,
      reason: pollRes.reason || null,
      totalNodePollMs: elapsedTotalMs,
      extractorLatencyMs: snap.latencyMs || pollRes.latencyMs || null,
      platformState: snap.platformState || null,
      marketData: snap.marketData || null,
      rawLinesCount: snap.rawLinesCount || 0,
      rawTextSample: snap.rawText || ''
    });
    if (i < 2) await sleep(2000);
  }

  console.log('[AUDITORIA] 3/3 Auditando Multitemporal (15M/5M/2M) e os 6 Núcleos de Inteligência...');
  const ativo = (samples[2].platformState && samples[2].platformState.asset && samples[2].platformState.asset.startsWith('WD')) ? 'WDO' : 'WIN';
  const live1mCandles = liveMarketFeed.getCandles(ativo);
  const c15m = statisticalEngine.resampleCandles(live1mCandles, 15);
  const c5m = statisticalEngine.resampleCandles(live1mCandles, 5);
  const c2m = statisticalEngine.resampleCandles(live1mCandles, 2);

  const platformIndicators = liveMarketFeed.getPlatformIndicators();
  const currentPrice = liveMarketFeed.lastPrice[ativo] || (samples[2].marketData && samples[2].marketData.candle && samples[2].marketData.candle.close) || 0;
  const cumDelta = liveMarketFeed.lastDelta[ativo] || 0;
  const aggRatio = liveMarketFeed.lastAggressionRatio[ativo] || 50.0;

  await macroRadar.fetchLiveExternalFeeds();
  const macroState = macroRadar.getReport();
  const intermarketState = typeof intermarketIntelligence.refreshExternalIntermarketFeeds === 'function'
    ? await intermarketIntelligence.refreshExternalIntermarketFeeds()
    : (typeof intermarketIntelligence.evaluate === 'function'
        ? intermarketIntelligence.evaluate(live1mCandles, liveMarketFeed.getCandles('WDO'), macroState)
        : {});

  const ctxReport = contextualAnalyzer.analyzeFullContext({
    ativo,
    currentPrice,
    base1mCandles: live1mCandles
  });

  const stratReport = strategyManager.evaluateStrategies({
    ativo,
    currentPrice,
    base1mCandles: live1mCandles,
    platformIndicators,
    cumulativeDelta: cumDelta,
    aggressionRatio: aggRatio,
    platformClock: samples[2].platformState ? samples[2].platformState.replayClock : null
  });

  const hypReport = decisionEngine.evaluateOpportunity({
    ativo,
    currentPrice,
    base1mCandles: live1mCandles,
    macroBias: macroState.winBias || 0,
    cumulativeDelta: cumDelta,
    aggressionRatio: aggRatio,
    platformIndicators,
    platformClock: samples[2].platformState ? samples[2].platformState.replayClock : null
  });

  const eventPerception = marketPerceptionEngine.getLatestPerception(ativo);
  const envValidation = environmentManager.validate(liveMarketFeed.lastSnapshot);

  const fullAuditEvidence = {
    generatedAt: new Date().toISOString(),
    win32AndUiaAudit: win32Probe,
    realTimeSamples: samples,
    multitemporalAudit: {
      ativo,
      live1mAudit: auditCandleSeries(live1mCandles, '1M_BASE'),
      context15mAudit: auditCandleSeries(c15m, '15M'),
      decision5mAudit: auditCandleSeries(c5m, '5M'),
      trigger2mAudit: auditCandleSeries(c2m, '2M')
    },
    sixCoresAudit: {
      core1_quantitative: {
        strategyTriggered: stratReport.triggered,
        strategyReason: stratReport.reason,
        confluenceScore5m: hypReport.technicalConfluenceScore,
        contextualVerdict: ctxReport.technicalVerdict
      },
      core2_machineLearning: hypReport.mlGovernance || aiGovernance.getStatusSummary(),
      core3_reinforcementLearning: hypReport.rlEvaluation || agentLearningMemory.evaluateRlAction({
        ativo,
        strategyId: 'STRAT_CONFLUENCIA_TECNICA',
        regime: hypReport.marketRegime || 'CONSOLIDACAO_LATERAL',
        side: 'BUY',
        volRange: 'ATR_NORMAL'
      }),
      core4_microstructure: {
        eventOrderFlowAvailable: !!(eventPerception && eventPerception.metrics),
        metricsAvailability: eventPerception && eventPerception.metrics
          ? Object.fromEntries(Object.entries(eventPerception.metrics).map(([k, v]) => [k, { availability: v.availability, origin: v.origin, hasValue: v.value !== null }]))
          : null,
        complementaryAvailability: hypReport.marketPerception && hypReport.marketPerception.complementary
          ? Object.fromEntries(Object.entries(hypReport.marketPerception.complementary).map(([k, v]) => [k, { availability: v.availability, origin: v.origin, hasValue: v.value !== null }]))
          : null
      },
      core5_macroAndNews: {
        macroLockout: macroState.isEventLockout,
        winBias: macroState.winBias,
        wdoBias: macroState.wdoBias,
        intermarketAssets: Object.keys(intermarketState.assetsSummary || {}),
        yieldCurve: intermarketState.yieldCurve || null
      },
      core6_riskAndSurveillance: {
        environmentValidation: envValidation,
        currentPositionInternal: riskManager.currentPosition,
        cooldownActive: riskManager.isCooldownActive(),
        circuitBreakerTripped: safetyWatchdog.circuitBreakerTripped,
        stopControlMode: 'EXCLUSIVO_USUARIO_PROFIT'
      }
    }
  };

  const outPath = path.join(__dirname, '..', 'data', 'audit-profitpro-complete-evidence.json');
  fs.writeFileSync(outPath, JSON.stringify(fullAuditEvidence, null, 2), 'utf8');
  console.log(`[AUDITORIA] Evidência completa salva em: ${outPath}`);
})();
