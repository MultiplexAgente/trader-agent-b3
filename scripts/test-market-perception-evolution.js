/**
 * test-market-perception-evolution.js
 * Bateria Automatizada de Validação da Evolução de Percepção de Mercado — Trader Agent B3
 *
 * Valida:
 * 1. Proveniência completa (origin, timestamp, quality, resolution, availability) e ZERO invenção quando dado ausente.
 * 2. Cálculos exatos em resolução de evento: DOM, Spread, Microprice (Stoikov), Imbalance L1/L5, OFI (Cont-Stoikov) e Queue Dynamics.
 * 3. Detecção em resolução de evento: Absorção passiva, Replenishment, Liquidity Sweeps, Footprint, Kyle Lambda e Volume Profile real.
 * 4. Os 10 Indicadores Complementares sobre candles reais B3 (Anchored VWAP, OR, IB, PDH/PDL, Gap Leilão, ATR Percentile, RV, RVOL, VWAP Slope, Keltner).
 * 5. Inteligência Intermercados: IBOV, Dólar, DXY, S&P 500, Nasdaq, Curva de Juros (BCB/Focus + US) e descoberta de Lead-Lag (-5..+5 barras).
 * 6. Aprendizado Empírico de Percepção: IC, Lift condicional, Sinergia conjunta, Redundância colinear e Estabilidade sem pesos arbitrários.
 * 7. Validação Prospectiva (SHA-256 Hash Chain sem look-ahead) e Veto de Microestrutura no DecisionEngine.
 * 8. Preservação integral da interface (zero alterações em public/*).
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const { MarketPerceptionEngine } = require('../core/market-perception-engine');
const intermarket = require('../core/intermarket-intelligence');
const { computeLeadLagRelation } = require('../core/intermarket-intelligence');
const agentLearningMemory = require('../core/agent-learning-memory');
const decisionEngine = require('../core/decision-engine');
const prospectiveRunner = require('../core/prospective-replay-runner');

let passed = 0;
let total = 0;

async function test(name, fn) {
  total++;
  try {
    await fn();
    console.log(`  [PASS] Teste ${total}: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  [FAIL] Teste ${total}: ${name}`);
    console.error(`         Erro: ${err.message}`);
  }
}

function assertEnvelope(env, keyName) {
  assert.ok(env && typeof env === 'object', `Métrica ${keyName} ausente`);
  for (const field of ['origin', 'timestamp', 'quality', 'resolution', 'availability']) {
    assert.ok(typeof env[field] === 'string' && env[field].length > 0, `Campo de proveniência '${field}' ausente em ${keyName}`);
  }
}

(async () => {
  console.log('========================================================================');
  console.log(' SUÍTE DE TESTES: EVOLUÇÃO DA PERCEPÇÃO DE MERCADO (20 FLUXO + 10 COMP)');
  console.log('========================================================================\n');

  // 1. Integridade e Proveniência: ZERO dados inventados quando janelas de fluxo estão ausentes
  await test('Integridade estrita: todas as 20 métricas possuem proveniência e retornam null quando indisponíveis', () => {
    const mpe = new MarketPerceptionEngine();
    const res = mpe.processOrderFlowEvent({
      ativo: 'WIN',
      timestampMs: 1796130000000,
      price: 179300,
      marketData: { orderFlow: { domAvailable: false, timesAndTradesVisible: false } }
    });
    const keys = Object.keys(res.metrics);
    assert.strictEqual(keys.length, 20, `Esperadas todas as 20 métricas de fluxo, obtidas ${keys.length}`);
    for (const k of keys) {
      assertEnvelope(res.metrics[k], k);
    }
    assert.strictEqual(res.metrics.dom.value, null);
    assert.strictEqual(res.metrics.timesAndTrades.value, null);
    assert.strictEqual(res.metrics.footprintCluster.value, null);
    assert.strictEqual(res.metrics.volumeProfileReal.value, null);
  });

  // 2. Microestrutura L2 Exata: Microprice Stoikov, Bid/Ask Imbalance, OFI Cont-Stoikov e Queue Dynamics
  await test('Cálculos exatos de DOM, Microprice (Stoikov), Imbalance L1/L5, OFI (Cont-Stoikov) e Queue Pull', () => {
    const mpe = new MarketPerceptionEngine();
    const t0 = 1796130010000;

    // Snapshot 1: Bid 60 @ 179285 | Ask 13 @ 179290 (parede vendedora 500 @ 179305)
    const snap1 = mpe.processOrderFlowEvent({
      ativo: 'WIN',
      timestampMs: t0,
      price: 179290,
      marketData: {
        candleBuyAggression: 1000,
        candleSellAggression: 800,
        orderFlow: {
          domAvailable: true,
          bids: [{ price: 179285, qty: 60 }, { price: 179280, qty: 80 }, { price: 179275, qty: 100 }, { price: 179270, qty: 90 }, { price: 179265, qty: 110 }],
          asks: [{ price: 179290, qty: 13 }, { price: 179295, qty: 50 }, { price: 179300, qty: 70 }, { price: 179305, qty: 500 }, { price: 179310, qty: 90 }]
        }
      }
    });

    // Microprice = (60*179290 + 13*179285) / 73 = 179289.11
    assert.strictEqual(snap1.metrics.microprice.value.microprice, 179289.11);
    assert.strictEqual(snap1.metrics.spreadDynamics.value.spreadPts, 5);
    assert.strictEqual(snap1.metrics.spreadDynamics.value.spreadTicks, 1);
    assert.ok(snap1.metrics.bidAskImbalance.value.l1Imbalance > 0.64);
    assert.strictEqual(snap1.metrics.dom.value.askWalls.length, 1);

    // Snapshot 2: Bid sobe quantidade para 110 @ 179285, Ask cai para 5 @ 179290, e parede 500 @ 179305 é puxada para 20!
    // OFI: eBid = 110 - 60 = +50; eAsk = 5 - 13 = -8 -> OFI = 50 - (-8) = +58
    const snap2 = mpe.processOrderFlowEvent({
      ativo: 'WIN',
      timestampMs: t0 + 1000,
      price: 179290,
      marketData: {
        candleBuyAggression: 1250,
        candleSellAggression: 820,
        orderFlow: {
          domAvailable: true,
          bids: [{ price: 179285, qty: 110 }, { price: 179280, qty: 85 }, { price: 179275, qty: 100 }, { price: 179270, qty: 90 }, { price: 179265, qty: 110 }],
          asks: [{ price: 179290, qty: 5 }, { price: 179295, qty: 50 }, { price: 179300, qty: 70 }, { price: 179305, qty: 20 }, { price: 179310, qty: 90 }]
        }
      }
    });

    assert.strictEqual(snap2.metrics.orderFlowImbalanceOFI.value.ofiStep, 58);
    assert.strictEqual(snap2.metrics.queueDynamics.value.liquidityPullSuspected, true, 'Deve detectar cancelamento abrupto de parede (spoofing pull)');
  });

  // 3. Detecção em Resolução de Eventos: Absorção, Replenishment, Sweep, Footprint, Kyle Lambda e Volume Profile Real
  await test('Detecta Absorção Passiva, Replenishment, Liquidity Sweep, Footprint e Volume Profile Real por eventos', () => {
    const mpe = new MarketPerceptionEngine();
    let ts = 1796131000000;

    // Evento inicial
    mpe.processOrderFlowEvent({
      ativo: 'WIN',
      timestampMs: ts,
      price: 179000,
      marketData: {
        candleBuyAggression: 500,
        candleSellAggression: 500,
        orderFlow: {
          domAvailable: true,
          sessionTradesCount: 10000,
          bids: [{ price: 178995, qty: 150 }, { price: 178990, qty: 120 }],
          asks: [{ price: 179000, qty: 120 }, { price: 179005, qty: 140 }]
        }
      }
    });

    // Evento 2: Agressão vendedora pesada (+350 contratos vendidos), preço NÃO cai (fica em 179000) e Bid recarrega (150 -> 190)!
    ts += 1000;
    const absEvt = mpe.processOrderFlowEvent({
      ativo: 'WIN',
      timestampMs: ts,
      price: 179000,
      marketData: {
        candleBuyAggression: 520,
        candleSellAggression: 850,
        orderFlow: {
          domAvailable: true,
          sessionTradesCount: 10120,
          bids: [{ price: 178995, qty: 190 }, { price: 178990, qty: 130 }],
          asks: [{ price: 179000, qty: 110 }, { price: 179005, qty: 140 }]
        }
      }
    });

    assert.strictEqual(absEvt.metrics.replenishment.value.detected, true);
    assert.strictEqual(absEvt.metrics.absorption.value.classification, 'ABSORCAO_COMPRADORA_NO_SUPORTE');
    assert.strictEqual(absEvt.metrics.tradeVelocity.value.tradesPerSec, 120);

    // Alimenta mais 8 níveis com fluxo real para formar Kyle Lambda e Volume Profile Real, culminando num Liquidity Sweep (+25 pts em 1s)
    const prices = [179005, 179010, 179015, 179020, 179025, 179030, 179035, 179060];
    let cumB = 520, cumS = 850;
    let lastRes = null;
    for (const px of prices) {
      ts += 1000;
      cumB += 180;
      cumS += 40;
      lastRes = mpe.processOrderFlowEvent({
        ativo: 'WIN',
        timestampMs: ts,
        price: px,
        marketData: {
          candleBuyAggression: cumB,
          candleSellAggression: cumS,
          orderFlow: {
            domAvailable: true,
            bids: [{ price: px - 5, qty: 90 }],
            asks: [{ price: px + 5, qty: 80 }]
          }
        }
      });
    }

    assert.strictEqual(lastRes.metrics.liquiditySweeps.value.detected, true);
    assert.strictEqual(lastRes.metrics.liquiditySweeps.value.direction, 'SWEEP_ALTA_COMPRA');
    assert.strictEqual(lastRes.metrics.priceImpact.availability, 'DISPONIVEL');
    assert.ok(lastRes.metrics.priceImpact.value.kyleLambdaPtsPer100Contracts > 0);
    assert.strictEqual(lastRes.metrics.volumeProfileReal.availability, 'DISPONIVEL');
    assert.strictEqual(lastRes.metrics.footprintCluster.availability, 'DISPONIVEL');
  });

  // 4. Os 10 Indicadores Complementares sobre a série histórica real B3
  await test('Calcula os 10 Indicadores Complementares com proveniência sobre candles reais B3 (OR, IB, PDH/PDL, Gap, ATR%, RV, RVOL, Slope, Keltner)', () => {
    const winCandles = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'candles-1m-win-real.json'), 'utf8'));
    // Usa janela de ~1.500 candles cobrindo múltiplos pregões completos até 11:30 BRT
    const slice = winCandles.slice(1200, 2600);
    const lastPx = slice[slice.length - 1].close;
    const mpe = new MarketPerceptionEngine();
    const comp = mpe.evaluateComplementaryIndicators({
      ativo: 'WIN',
      currentPrice: lastPx,
      base1mCandles: slice,
      platformIndicators: { anchoredVwap: lastPx - 120, anchoredVwapOrigin: '01/12/2026 09:00' }
    });

    const c = comp.complementary;
    const expected10 = [
      'anchoredVwap', 'openingRange', 'initialBalance', 'previousDayHighLow',
      'overnightHighLow', 'atrPercentile', 'realizedVolatility',
      'volumeRelativeToTime', 'vwapSlope', 'keltnerChannels'
    ];
    for (const k of expected10) {
      assertEnvelope(c[k], k);
      assert.strictEqual(c[k].availability, 'DISPONIVEL', `Indicador complementar ${k} deveria estar DISPONIVEL em multi-sessão real`);
    }
    assert.ok(c.previousDayHighLow.value.pdh >= c.previousDayHighLow.value.pdl);
    assert.ok(c.atrPercentile.value.percentileRank >= 0 && c.atrPercentile.value.percentileRank <= 100);
    assert.ok(c.realizedVolatility.value.parkinsonHighLowAnnualizedPct > 0);
  });

  // 5. Inteligência Intermercados: Lead-Lag exato + Coleta Real (IBOV, DXY, S&P500, Nasdaq, USDBRL, Curva DI/US)
  await test('Intermarket Intelligence detecta defasagem Lead-Lag real e integra IBOV, DXY, S&P500, Nasdaq e Curva de Juros', async () => {
    // Série sintética controlada onde driver(t - 2) determina target(t)
    const driver = [];
    for (let i = 0; i < 60; i++) driver.push(Math.sin(i * 0.4) * 0.01 + ((i % 3) - 1) * 0.002);
    const target = [0, 0, ...driver.slice(0, 58).map(v => v * 0.9)];
    const ll = computeLeadLagRelation(driver, target, 5);
    assert.strictEqual(ll.status, 'OK');
    assert.strictEqual(ll.optimalLagBars, 2);
    assert.ok(ll.peakCrossCorr > 0.95);
    assert.strictEqual(ll.leadClassification, 'DRIVER_ANTECIPA_EM_2_BARRAS');

    // Teste real de sincronização dos ativos globais e domésticos
    const liveSnap = await intermarket.refreshExternalIntermarketFeeds(true);
    assert.ok(liveSnap && liveSnap.assetsSummary, 'Snapshot intermercados deve ser retornado');
    for (const sym of ['IBOV', 'USDBRL', 'DXY', 'SP500', 'NASDAQ']) {
      assert.ok(liveSnap.assetsSummary[sym], `Ativo ${sym} deve constar no sumário intermercados`);
      assert.ok(liveSnap.assetsSummary[sym].provenance.origin.startsWith('https://'));
    }
    assert.ok(liveSnap.yieldCurve && liveSnap.yieldCurve.brazil && liveSnap.yieldCurve.usTreasury);
  });

  // 6. Aprendizado Empírico sem Pesos Arbitrários e sem Converter Score em Probabilidade
  await test('Aprendizado mede IC individual, sinergia conjunta, redundância colinear e estabilidade sem pesos arbitrários', () => {
    const sliceRegime = 'REGIME_TESTE_PERCEPCAO';
    for (let i = 0; i < 28; i++) {
      const signalStrong = i % 2 === 0 ? 1 : -1;
      const microSkew = signalStrong * (1.2 + (i % 3) * 0.2);
      const l1ImbCollinear = microSkew * 0.98 + 0.01; // Colinear com microSkew (|r| > 0.95)
      const sweepConfirm = i % 4 === 0 ? 1 : 0;
      const outcomeR = signalStrong > 0 ? (1.0 + sweepConfirm * 0.5) : -0.8;

      agentLearningMemory.recordPerceptionObservation({
        ativo: 'WIN',
        regime: sliceRegime,
        taskType: 'BREAKOUT_CONFIRMATION',
        features: { microSkew, l1ImbCollinear, sweepConfirm },
        outcome: outcomeR,
        timestamp: 1796000000000 + i * 60000
      });
    }

    const report = agentLearningMemory.analyzePerceptionContribution({
      ativo: 'WIN',
      regime: sliceRegime,
      taskType: 'BREAKOUT_CONFIRMATION'
    });
    assert.strictEqual(report.status, 'OK');
    assert.strictEqual(report.arbitraryWeightsUsed, false);
    assert.strictEqual(report.scoreConvertedToProbability, false);
    assert.ok(report.individualMetrics.microSkew.informationCoefficient > 0.70);
    assert.strictEqual(report.individualMetrics.microSkew.stabilityStatus, 'ESTAVEL');
    assert.ok(report.redundantPairs.some(p => p.collinearityR >= 0.75), 'Deve identificar par redundante colinear');

    // Limpa fatia de teste
    delete agentLearningMemory.state.perceptionAttribution.observations[`WIN|${sliceRegime}|BREAKOUT_CONFIRMATION`];
  });

  // 7. Validação Prospectiva Hash-Chained + Preservação Integral da Interface
  await test('ProspectiveReplayRunner preserva Hash Chain SHA-256 com indicadores complementares e public/* permanece intocado', () => {
    const winCandles = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'candles-1m-win-real.json'), 'utf8'));
    prospectiveRunner.reset();
    for (let i = 200; i < 215; i++) {
      const historySoFar = winCandles.slice(0, i + 1);
      const res = prospectiveRunner.processCandleEvent(winCandles[i], historySoFar, 'WIN');
      assert.ok(!res.error, `Erro no replay prospectivo: ${res.error}`);
    }
    assert.strictEqual(prospectiveRunner.decisionsChain.length, 15);
    const rec13 = prospectiveRunner.decisionsChain[13];
    const rec14 = prospectiveRunner.decisionsChain[14];
    assert.ok(rec14.auditHashChain && rec14.auditHashChain.currentHash && rec14.auditHashChain.currentHash.length === 64);
    assert.strictEqual(rec14.auditHashChain.previousHash, rec13.auditHashChain.currentHash);
    assert.ok(rec14.indicators && 'atrPercentile' in rec14.indicators);

    // Verifica que DecisionEngine respeita a hierarquia 15M/5M/2M e anexa percepção sem converter score em probabilidade
    const hyp = decisionEngine.evaluateOpportunity({
      ativo: 'WIN',
      currentPrice: winCandles[214].close,
      base1mCandles: winCandles.slice(0, 215)
    });
    assert.ok(hyp.marketPerception && hyp.marketPerception.complementary);

    const diffPublic = execSync('git status --porcelain public', { cwd: path.join(__dirname, '..') }).toString().trim();
    assert.strictEqual(diffPublic, '', `Violação de escopo visual em public/*: ${diffPublic}`);
  });

  console.log('\n========================================================================');
  console.log(` RESULTADO PERCEPÇÃO DE MERCADO: ${passed}/${total} TESTES APROVADOS (${((passed / total) * 100).toFixed(1)}%)`);
  console.log('========================================================================');
  if (passed !== total) process.exit(1);
})();
