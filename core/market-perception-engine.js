/**
 * market-perception-engine.js
 * Motor Institucional de Percepção de Mercado: Fluxo de Ordens em Resolução de Eventos,
 * Microestrutura L2 (SuperDOM) e Indicadores Estruturais Complementares — Trader Agent B3
 *
 * REGRAS INEGOCIÁVEIS DE INTEGRIDADE:
 * 1. Cada métrica carrega envelope completo de proveniência:
 *    { value, origin, timestamp, quality, resolution, availability }
 * 2. PROIBIDO inventar agressão, book, volume por preço ou negócios individuais.
 * 3. Quando um painel não estiver visível ou o dado não existir, availability = 'INDISPONIVEL'
 *    e value = null (jamais preencher com estimativa disfarçada de dado real).
 * 4. Eventos de Times & Trades, DOM, OFI, Microprice, Fila, Varredura e Absorção são processados
 *    em RESOLUÇÃO DE EVENTO, sem achatá-los artificialmente em médias de candles.
 * 5. Nenhum score descritivo é convertido em probabilidade estatística.
 */

const EventEmitter = require('events');
const technicalMatrix = require('./technical-matrix');
const statisticalEngine = require('./statistical-engine');

const ASSET_SPECS = {
  WIN: { tickSize: 5, pointValue: 0.20, largeLotThreshold: 50, sweepTicksThreshold: 3 },
  WDO: { tickSize: 0.5, pointValue: 10.0, largeLotThreshold: 25, sweepTicksThreshold: 3 }
};

function envelope({ value, origin, timestamp, quality, resolution, availability, limitation = null }) {
  const env = { value, origin, timestamp, quality, resolution, availability };
  if (limitation) env.limitation = limitation;
  return env;
}

function getLocalDateAndMinutes(candle) {
  const raw = candle.localTime || candle.time || '';
  if (typeof raw === 'string' && raw.length >= 16) {
    // Se vier UTC puro ('Z'), converte para America/Sao_Paulo (-03:00 padrão B3)
    if (raw.endsWith('Z')) {
      const d = new Date(new Date(raw).getTime() - 3 * 3600 * 1000);
      const day = d.toISOString().slice(0, 10);
      const mins = d.getUTCHours() * 60 + d.getUTCMinutes();
      return { day, mins, hhmm: d.toISOString().slice(11, 16) };
    }
    const day = raw.slice(0, 10);
    const hh = parseInt(raw.slice(11, 13), 10) || 0;
    const mm = parseInt(raw.slice(14, 16), 10) || 0;
    return { day, mins: hh * 60 + mm, hhmm: raw.slice(11, 16) };
  }
  return { day: '', mins: 0, hhmm: '00:00' };
}

class MarketPerceptionEngine extends EventEmitter {
  constructor(options = {}) {
    super();
    this.maxEventBuffer = options.maxEventBuffer || 300;
    this.resetSession('WIN');
    this.resetSession('WDO');
  }

  resetSession(ativo = 'WIN') {
    this.state = this.state || {};
    this.state[ativo] = {
      prevDom: null,
      prevEventTs: null,
      prevPrice: null,
      prevCandleBuyAgg: null,
      prevCandleSellAgg: null,
      prevSessionTrades: null,
      ofiHistory: [],
      spreadHistory: [],
      kyleSamples: [], // { dP, signedFlow }
      intervalLots: [],
      eventTimeline: [],
      volumeByPriceSession: new Map(), // price -> { buyVol, sellVol, totalVol, touches }
      activeBarFootprint: { barKey: null, clusters: new Map() },
      vwapHistory5m: [],
      lastPerception: null
    };
  }

  /**
   * Processa um snapshot em RESOLUÇÃO DE EVENTO vindo do extrator ou replay,
   * calculando os 20 indicadores de fluxo, microestrutura e liquidez com proveniência explícita.
   */
  processOrderFlowEvent({ ativo = 'WIN', timestampMs = Date.now(), price, marketData = {}, barKey = null }) {
    if (!this.state[ativo]) this.resetSession(ativo);
    const st = this.state[ativo];
    const spec = ASSET_SPECS[ativo] || ASSET_SPECS.WIN;
    const isoTs = new Date(timestampMs).toISOString();

    const of = marketData.orderFlow || {};
    const dtSec = st.prevEventTs ? Math.max(0.05, (timestampMs - st.prevEventTs) / 1000) : null;

    // -----------------------------------------------------------------------
    // 6. DOM / Depth of Market & 17. Spread Dynamics & 9. Microprice & 7. Imbalance
    // -----------------------------------------------------------------------
    let domMetric, spreadMetric, micropriceMetric, imbalanceMetric, ofiMetric, queueMetric, replenishMetric;
    const hasValidDom = Boolean(
      of.domAvailable &&
      Array.isArray(of.bids) && of.bids.length > 0 &&
      Array.isArray(of.asks) && of.asks.length > 0 &&
      of.bids[0].price < of.asks[0].price
    );

    if (hasValidDom) {
      const bids = of.bids.slice(0, 12);
      const asks = of.asks.slice(0, 12);
      const bestBid = bids[0].price;
      const bestAsk = asks[0].price;
      const qBid1 = bids[0].qty;
      const qAsk1 = asks[0].qty;

      const sumBid5 = bids.slice(0, 5).reduce((s, l) => s + l.qty, 0);
      const sumAsk5 = asks.slice(0, 5).reduce((s, l) => s + l.qty, 0);
      const totalBid = bids.reduce((s, l) => s + l.qty, 0);
      const totalAsk = asks.reduce((s, l) => s + l.qty, 0);
      const avgLvlQty = (totalBid + totalAsk) / Math.max(1, bids.length + asks.length);

      const bidWalls = bids.filter(l => l.qty >= avgLvlQty * 2.2);
      const askWalls = asks.filter(l => l.qty >= avgLvlQty * 2.2);

      domMetric = envelope({
        value: {
          bestBid,
          bestAsk,
          levelsBid: bids.length,
          levelsAsk: asks.length,
          totalBidDepth: totalBid,
          totalAskDepth: totalAsk,
          bidWalls,
          askWalls,
          bids,
          asks
        },
        origin: 'PROFIT_SUPERDOM_OCR',
        timestamp: isoTs,
        quality: 'REAL_EVENTO',
        resolution: 'EVENT_SNAPSHOT',
        availability: 'DISPONIVEL'
      });

      // 17. Spread Dynamics
      const spreadPts = Math.round((bestAsk - bestBid) * 100) / 100;
      const spreadTicks = Math.round((spreadPts / spec.tickSize) * 10) / 10;
      st.spreadHistory.push(spreadPts);
      if (st.spreadHistory.length > 60) st.spreadHistory.shift();
      const avgSpread = st.spreadHistory.reduce((a, b) => a + b, 0) / st.spreadHistory.length;

      spreadMetric = envelope({
        value: {
          spreadPts,
          spreadTicks,
          rollingAvgSpreadPts: Math.round(avgSpread * 100) / 100,
          regime: spreadTicks <= 1.1 ? 'SPREAD_MINIMO_INSTITUCIONAL' : (spreadTicks >= 2.5 ? 'LIQUIDEZ_RETRAIDA_ALARGAMENTO' : 'SPREAD_MODERADO')
        },
        origin: 'PROFIT_SUPERDOM_OCR',
        timestamp: isoTs,
        quality: 'REAL_EVENTO',
        resolution: 'EVENT_SNAPSHOT',
        availability: 'DISPONIVEL'
      });

      // 9. Microprice (Stoikov)
      const midPrice = (bestBid + bestAsk) / 2;
      const microprice = (qBid1 + qAsk1) > 0
        ? (qBid1 * bestAsk + qAsk1 * bestBid) / (qBid1 + qAsk1)
        : midPrice;
      const skewPts = microprice - midPrice;

      micropriceMetric = envelope({
        value: {
          microprice: Math.round(microprice * 100) / 100,
          midPrice: Math.round(midPrice * 100) / 100,
          skewPts: Math.round(skewPts * 100) / 100,
          skewTicks: Math.round((skewPts / spec.tickSize) * 100) / 100,
          directionalPressure: skewPts > spec.tickSize * 0.15 ? 'PRESSAO_COMPRA' : (skewPts < -spec.tickSize * 0.15 ? 'PRESSAO_VENDA' : 'EQUILIBRIO')
        },
        origin: 'PROFIT_SUPERDOM_OCR',
        timestamp: isoTs,
        quality: 'REAL_EVENTO',
        resolution: 'EVENT_SNAPSHOT',
        availability: 'DISPONIVEL'
      });

      // 7. Bid/Ask Imbalance (L1 e L5)
      const imbL1 = (qBid1 + qAsk1) > 0 ? (qBid1 - qAsk1) / (qBid1 + qAsk1) : 0;
      const imbL5 = (sumBid5 + sumAsk5) > 0 ? (sumBid5 - sumAsk5) / (sumBid5 + sumAsk5) : 0;

      imbalanceMetric = envelope({
        value: {
          l1Imbalance: Math.round(imbL1 * 1000) / 1000,
          l5Imbalance: Math.round(imbL5 * 1000) / 1000,
          dominantSide: imbL5 >= 0.20 ? 'COMPRADOR' : (imbL5 <= -0.20 ? 'VENDEDOR' : 'NEUTRO')
        },
        origin: 'PROFIT_SUPERDOM_OCR',
        timestamp: isoTs,
        quality: 'REAL_EVENTO',
        resolution: 'EVENT_SNAPSHOT',
        availability: 'DISPONIVEL'
      });

      // 8. Order Flow Imbalance (OFI — Cont, Stoikov & Talreja 2014) + 18. Queue Dynamics
      if (st.prevDom) {
        const pb = st.prevDom.bestBid, qb = st.prevDom.qBid1;
        const pa = st.prevDom.bestAsk, qa = st.prevDom.qAsk1;

        const eBid = (bestBid >= pb ? qBid1 : 0) - (bestBid <= pb ? qb : 0);
        const eAsk = (bestAsk <= pa ? qAsk1 : 0) - (bestAsk >= pa ? qa : 0);
        const ofiStep = eBid - eAsk;
        st.ofiHistory.push(ofiStep);
        if (st.ofiHistory.length > 30) st.ofiHistory.shift();
        const ofiRolling10 = st.ofiHistory.slice(-10).reduce((a, b) => a + b, 0);

        ofiMetric = envelope({
          value: {
            ofiStep,
            ofiRolling10,
            eBid,
            eAsk,
            signal: ofiRolling10 > 50 ? 'FLUXO_LIQUIDO_COMPRADOR' : (ofiRolling10 < -50 ? 'FLUXO_LIQUIDO_VENDEDOR' : 'NEUTRO')
          },
          origin: 'PROFIT_SUPERDOM_OCR',
          timestamp: isoTs,
          quality: 'REAL_EVENTO',
          resolution: 'EVENT_SNAPSHOT',
          availability: 'DISPONIVEL'
        });

        // 18. Queue Dynamics (variação líquida nas filas de mesmo nível de preço + detecção de cancelamento abrupto de parede)
        const prevBidMap = new Map(st.prevDom.bids.map(x => [x.price, x.qty]));
        const prevAskMap = new Map(st.prevDom.asks.map(x => [x.price, x.qty]));
        let netBidQueueChange = 0;
        let netAskQueueChange = 0;
        let pulledWallDetected = false;

        for (const b of bids.slice(0, 5)) {
          if (prevBidMap.has(b.price)) netBidQueueChange += (b.qty - prevBidMap.get(b.price));
        }
        for (const a of asks.slice(0, 5)) {
          if (prevAskMap.has(a.price)) netAskQueueChange += (a.qty - prevAskMap.get(a.price));
        }
        for (const [pxOld, qOld] of prevAskMap.entries()) {
          const cur = asks.find(x => x.price === pxOld);
          if (qOld >= avgLvlQty * 2.5 && cur && cur.qty < qOld * 0.25 && bestAsk < pxOld) pulledWallDetected = true;
        }
        for (const [pxOld, qOld] of prevBidMap.entries()) {
          const cur = bids.find(x => x.price === pxOld);
          if (qOld >= avgLvlQty * 2.5 && cur && cur.qty < qOld * 0.25 && bestBid > pxOld) pulledWallDetected = true;
        }

        queueMetric = envelope({
          value: {
            netBidQueueDelta: netBidQueueChange,
            netAskQueueDelta: netAskQueueChange,
            queueVelocityPerSec: dtSec ? Math.round(((netBidQueueChange - netAskQueueChange) / dtSec) * 10) / 10 : 0,
            liquidityPullSuspected: pulledWallDetected
          },
          origin: 'PROFIT_SUPERDOM_OCR',
          timestamp: isoTs,
          quality: 'REAL_EVENTO',
          resolution: 'EVENT_SNAPSHOT',
          availability: 'DISPONIVEL'
        });
      } else {
        ofiMetric = envelope({ value: null, origin: 'PROFIT_SUPERDOM_OCR', timestamp: isoTs, quality: 'AGUARDANDO_PAR_CONSECUTIVO', resolution: 'EVENT_SNAPSHOT', availability: 'PARCIAL', limitation: 'OFI requer no mínimo 2 snapshots consecutivos do DOM.' });
        queueMetric = envelope({ value: null, origin: 'PROFIT_SUPERDOM_OCR', timestamp: isoTs, quality: 'AGUARDANDO_PAR_CONSECUTIVO', resolution: 'EVENT_SNAPSHOT', availability: 'PARCIAL', limitation: 'Queue Dynamics requer 2 snapshots consecutivos do DOM.' });
      }

      st.prevDom = { bestBid, bestAsk, qBid1, qAsk1, bids, asks };
    } else {
      const unavail = name => envelope({
        value: null,
        origin: 'INDISPONIVEL',
        timestamp: isoTs,
        quality: 'INDISPONIVEL',
        resolution: 'EVENT_SNAPSHOT',
        availability: 'INDISPONIVEL_NA_TELA',
        limitation: `${name} indisponível: livro SuperDOM não visível ou sem níveis completos de compra e venda neste instante.`
      });
      domMetric = unavail('DOM');
      spreadMetric = unavail('Spread Dynamics');
      micropriceMetric = unavail('Microprice');
      imbalanceMetric = unavail('Bid/Ask Imbalance');
      ofiMetric = unavail('OFI');
      queueMetric = unavail('Queue Dynamics');
    }

    // -----------------------------------------------------------------------
    // 1. Times & Trades, 2. Agressão, 3. Delta, 10. Velocity, 11. Size Dist, 12. Large Trade
    // -----------------------------------------------------------------------
    const ttRows = Array.isArray(of.timesAndTradesRows) ? of.timesAndTradesRows : [];
    const hasCandleAgg = (Number(marketData.candleBuyAggression) > 0 || Number(marketData.candleSellAggression) > 0);
    const curBuyAgg = Number(marketData.candleBuyAggression) || 0;
    const curSellAgg = Number(marketData.candleSellAggression) || 0;

    let eventBuyFlow = 0;
    let eventSellFlow = 0;
    let realFlowObserved = false;

    if (hasCandleAgg && st.prevCandleBuyAgg !== null && curBuyAgg >= st.prevCandleBuyAgg && curSellAgg >= st.prevCandleSellAgg) {
      eventBuyFlow = curBuyAgg - st.prevCandleBuyAgg;
      eventSellFlow = curSellAgg - st.prevCandleSellAgg;
      realFlowObserved = true;
    } else if (ttRows.length > 0) {
      for (const r of ttRows) {
        if (/Compra/i.test(r.aggressor)) eventBuyFlow += r.qty;
        else if (/Venda/i.test(r.aggressor)) eventSellFlow += r.qty;
      }
      realFlowObserved = true;
    }
    if (hasCandleAgg) {
      st.prevCandleBuyAgg = curBuyAgg;
      st.prevCandleSellAgg = curSellAgg;
    }

    // 1. Times & Trades
    const ttMetric = ttRows.length > 0
      ? envelope({
          value: { printsCount: ttRows.length, prints: ttRows.slice(0, 25) },
          origin: 'PROFIT_TIMES_AND_TRADES_OCR',
          timestamp: isoTs,
          quality: 'REAL_EVENTO',
          resolution: 'EVENT_PRINT',
          availability: 'DISPONIVEL'
        })
      : envelope({
          value: null,
          origin: 'INDISPONIVEL',
          timestamp: isoTs,
          quality: 'INDISPONIVEL',
          resolution: 'EVENT_PRINT',
          availability: 'INDISPONIVEL_JANELA_COBERTA',
          limitation: 'Tabela individual de negócios do Times & Trades não exposta/coberta na tela; sistema não inventa prints individuais.'
        });

    // 2. Agressão Compradora e Vendedora
    let aggressionMetric;
    if (hasCandleAgg) {
      const tot = curBuyAgg + curSellAgg;
      const buyPct = tot > 0 ? Math.round((curBuyAgg / tot) * 1000) / 10 : 50.0;
      aggressionMetric = envelope({
        value: {
          candleBuyContracts: curBuyAgg,
          candleSellContracts: curSellAgg,
          eventBuyContracts: eventBuyFlow,
          eventSellContracts: eventSellFlow,
          buyerPct: buyPct,
          sellerPct: Math.round((100 - buyPct) * 10) / 10
        },
        origin: 'PROFIT_TR_VOLUME_AGRESSAO_OCR',
        timestamp: isoTs,
        quality: 'REAL_AGREGADO_INTERVALO',
        resolution: 'EVENT_SNAPSHOT',
        availability: 'DISPONIVEL'
      });
    } else if (of.sessionBuyAggressionContracts > 0 || of.sessionSellAggressionContracts > 0) {
      aggressionMetric = envelope({
        value: {
          sessionBuyContracts: of.sessionBuyAggressionContracts,
          sessionSellContracts: of.sessionSellAggressionContracts,
          buyerPct: of.sessionBuyAggressionPct,
          sellerPct: of.sessionSellAggressionPct
        },
        origin: 'PROFIT_SUPERDOM_BARRA_AGRESSAO_OCR',
        timestamp: isoTs,
        quality: 'REAL_SESSAO',
        resolution: 'SESSION',
        availability: 'PARCIAL'
      });
    } else {
      aggressionMetric = envelope({
        value: null,
        origin: 'INDISPONIVEL',
        timestamp: isoTs,
        quality: 'INDISPONIVEL',
        resolution: 'EVENT_SNAPSHOT',
        availability: 'INDISPONIVEL_NA_TELA',
        limitation: 'Volume de agressão não lido neste frame.'
      });
    }

    // 3. Delta (por intervalo de evento, por candle e acumulado)
    const cumDeltaNum = Number(marketData.cumulativeDeltaNumeric) || 0;
    const candleDeltaNum = Number(marketData.candleDeltaSaldo) || (hasCandleAgg ? (curBuyAgg - curSellAgg) : 0);
    const hasDelta = (marketData.cumulativeDelta !== '' && marketData.cumulativeDelta !== undefined) || hasCandleAgg;

    const deltaMetric = hasDelta
      ? envelope({
          value: {
            eventDelta: realFlowObserved ? (eventBuyFlow - eventSellFlow) : null,
            candleDelta: candleDeltaNum,
            cumulativeSessionDelta: cumDeltaNum
          },
          origin: 'PROFIT_CHART_OCR',
          timestamp: isoTs,
          quality: realFlowObserved ? 'REAL_EVENTO' : 'REAL_BARRA',
          resolution: 'MULTI_HORIZON',
          availability: 'DISPONIVEL'
        })
      : envelope({ value: null, origin: 'INDISPONIVEL', timestamp: isoTs, quality: 'INDISPONIVEL', resolution: 'MULTI_HORIZON', availability: 'INDISPONIVEL_NA_TELA' });

    // 4. Footprint / Cluster & 5. Volume negociado por nível de preço (apenas eventos reais observados!)
    const effectiveBarKey = barKey || Math.floor(timestampMs / (5 * 60000));
    if (st.activeBarFootprint.barKey !== effectiveBarKey) {
      st.activeBarFootprint = { barKey: effectiveBarKey, clusters: new Map() };
    }
    if (realFlowObserved && (eventBuyFlow > 0 || eventSellFlow > 0) && price > 0) {
      const bucketPx = Math.round(price / spec.tickSize) * spec.tickSize;
      const curFp = st.activeBarFootprint.clusters.get(bucketPx) || { price: bucketPx, buyVol: 0, sellVol: 0, delta: 0 };
      curFp.buyVol += eventBuyFlow;
      curFp.sellVol += eventSellFlow;
      curFp.delta = curFp.buyVol - curFp.sellVol;
      st.activeBarFootprint.clusters.set(bucketPx, curFp);

      const sessNode = st.volumeByPriceSession.get(bucketPx) || { price: bucketPx, buyVol: 0, sellVol: 0, totalVol: 0, touches: 0 };
      sessNode.buyVol += eventBuyFlow;
      sessNode.sellVol += eventSellFlow;
      sessNode.totalVol += (eventBuyFlow + eventSellFlow);
      sessNode.touches += 1;
      st.volumeByPriceSession.set(bucketPx, sessNode);
    }

    const fpClusters = Array.from(st.activeBarFootprint.clusters.values()).sort((a, b) => b.price - a.price);
    const footprintMetric = fpClusters.length > 0
      ? envelope({
          value: {
            barKey: effectiveBarKey,
            levelsCount: fpClusters.length,
            clusters: fpClusters,
            stackedBuyImbalances: fpClusters.filter(c => c.sellVol > 0 && c.buyVol / c.sellVol >= 3.0).map(c => c.price),
            stackedSellImbalances: fpClusters.filter(c => c.buyVol > 0 && c.sellVol / c.buyVol >= 3.0).map(c => c.price)
          },
          origin: 'ACUMULADO_EVENTOS_REAIS_OBSERVADOS',
          timestamp: isoTs,
          quality: 'REAL_AGREGADO_INTERVALO',
          resolution: 'EVENT_TO_PRICE_CLUSTER',
          availability: 'DISPONIVEL'
        })
      : envelope({
          value: null,
          origin: 'INDISPONIVEL',
          timestamp: isoTs,
          quality: 'INDISPONIVEL',
          resolution: 'EVENT_TO_PRICE_CLUSTER',
          availability: 'INDISPONIVEL_SEM_FLUXO_INCREMENTAL',
          limitation: 'Footprint incremental aguarda variação observada de agressão por nível de preço.'
        });

    const vbpNodes = Array.from(st.volumeByPriceSession.values()).sort((a, b) => b.totalVol - a.totalVol);
    const volumeByPriceMetric = vbpNodes.length > 0
      ? envelope({
          value: {
            levelsCount: vbpNodes.length,
            observedPoc: vbpNodes[0].price,
            topNodes: vbpNodes.slice(0, 10)
          },
          origin: 'ACUMULADO_EVENTOS_REAIS_OBSERVADOS',
          timestamp: isoTs,
          quality: 'REAL_AGREGADO_SESSAO',
          resolution: 'PRICE_LEVEL',
          availability: 'DISPONIVEL'
        })
      : envelope({ value: null, origin: 'INDISPONIVEL', timestamp: isoTs, quality: 'INDISPONIVEL', resolution: 'PRICE_LEVEL', availability: 'INDISPONIVEL_SEM_FLUXO_INCREMENTAL' });

    // 10. Trade Velocity, 11. Trade Size Distribution, 12. Large Trade Detection
    let velocityMetric, sizeDistMetric, largeTradeMetric;
    const curTrades = Number(of.sessionTradesCount) || 0;
    const dTrades = (curTrades > 0 && st.prevSessionTrades && curTrades >= st.prevSessionTrades) ? (curTrades - st.prevSessionTrades) : 0;
    if (curTrades > 0) st.prevSessionTrades = curTrades;

    if (dtSec && (dTrades > 0 || (realFlowObserved && (eventBuyFlow + eventSellFlow) > 0))) {
      const volFlow = eventBuyFlow + eventSellFlow;
      const contractsPerSec = Math.round((volFlow / dtSec) * 10) / 10;
      const tradesPerSec = dTrades > 0 ? Math.round((dTrades / dtSec) * 100) / 100 : null;
      velocityMetric = envelope({
        value: { tradesPerSec, contractsPerSec, regime: contractsPerSec > 400 ? 'ACELERACAO_INSTITUCIONAL' : 'RITMO_NORMAL' },
        origin: 'PROFIT_SUPERDOM_TR_OCR',
        timestamp: isoTs,
        quality: 'REAL_AGREGADO_INTERVALO',
        resolution: 'EVENT_SNAPSHOT',
        availability: tradesPerSec !== null ? 'DISPONIVEL' : 'PARCIAL'
      });
    } else {
      velocityMetric = envelope({ value: null, origin: 'INDISPONIVEL', timestamp: isoTs, quality: 'INDISPONIVEL', resolution: 'EVENT_SNAPSHOT', availability: 'INDISPONIVEL_SEM_DELTA_TEMPORAL' });
    }

    if (ttRows.length > 0) {
      const sizes = ttRows.map(r => r.qty).sort((a, b) => a - b);
      const largePrints = ttRows.filter(r => r.qty >= spec.largeLotThreshold);
      const totalPrintVol = sizes.reduce((a, b) => a + b, 0);
      const instVol = largePrints.reduce((a, b) => a + b.qty, 0);
      sizeDistMetric = envelope({
        value: {
          medianLot: sizes[Math.floor(sizes.length * 0.5)],
          p90Lot: sizes[Math.floor(sizes.length * 0.9)],
          maxLot: sizes[sizes.length - 1],
          institutionalSharePct: totalPrintVol > 0 ? Math.round((instVol / totalPrintVol) * 1000) / 10 : 0
        },
        origin: 'PROFIT_TIMES_AND_TRADES_OCR',
        timestamp: isoTs,
        quality: 'REAL_EVENTO',
        resolution: 'EVENT_PRINT',
        availability: 'DISPONIVEL'
      });
      largeTradeMetric = envelope({
        value: { detected: largePrints.length > 0, count: largePrints.length, prints: largePrints },
        origin: 'PROFIT_TIMES_AND_TRADES_OCR',
        timestamp: isoTs,
        quality: 'REAL_EVENTO',
        resolution: 'EVENT_PRINT',
        availability: 'DISPONIVEL'
      });
    } else if (realFlowObserved && (eventBuyFlow + eventSellFlow) > 0) {
      const burst = Math.max(eventBuyFlow, eventSellFlow);
      st.intervalLots.push(burst);
      if (st.intervalLots.length > 60) st.intervalLots.shift();
      sizeDistMetric = envelope({
        value: null,
        origin: 'INDISPONIVEL',
        timestamp: isoTs,
        quality: 'INDISPONIVEL',
        resolution: 'EVENT_PRINT',
        availability: 'INDISPONIVEL_SEM_TAPE_INDIVIDUAL',
        limitation: 'Distribuição por negócio individual requer tabela Times & Trades visível.'
      });
      const isBlockBurst = burst >= spec.largeLotThreshold * 10;
      largeTradeMetric = envelope({
        value: { detected: isBlockBurst, intervalAggressiveBurstContracts: burst, dominantSide: eventBuyFlow >= eventSellFlow ? 'BUY' : 'SELL' },
        origin: 'PROFIT_TR_VOLUME_AGRESSAO_OCR',
        timestamp: isoTs,
        quality: 'REAL_AGREGADO_INTERVALO',
        resolution: 'EVENT_SNAPSHOT',
        availability: 'PARCIAL'
      });
    } else {
      sizeDistMetric = envelope({ value: null, origin: 'INDISPONIVEL', timestamp: isoTs, quality: 'INDISPONIVEL', resolution: 'EVENT_PRINT', availability: 'INDISPONIVEL_NA_TELA' });
      largeTradeMetric = envelope({ value: null, origin: 'INDISPONIVEL', timestamp: isoTs, quality: 'INDISPONIVEL', resolution: 'EVENT_PRINT', availability: 'INDISPONIVEL_NA_TELA' });
    }

    // -----------------------------------------------------------------------
    // 13. Liquidity Sweeps, 14. Replenishment, 15. Absorção, 16. Exaustão, 19. Price Impact
    // -----------------------------------------------------------------------
    const dPrice = (st.prevPrice !== null && price > 0) ? (price - st.prevPrice) : 0;
    const ticksMoved = Math.abs(dPrice) / spec.tickSize;

    // 13. Liquidity Sweeps
    const sweepDetected = st.prevPrice !== null && ticksMoved >= spec.sweepTicksThreshold && (!dtSec || dtSec <= 5.0);
    const sweepMetric = st.prevPrice !== null
      ? envelope({
          value: {
            detected: sweepDetected,
            direction: sweepDetected ? (dPrice > 0 ? 'SWEEP_ALTA_COMPRA' : 'SWEEP_BAIXA_VENDA') : 'NENHUM',
            ticksDisplaced: Math.round(ticksMoved * 10) / 10,
            priceChangePts: dPrice
          },
          origin: hasValidDom ? 'PROFIT_SUPERDOM_OCR' : 'PROFIT_CHART_OCR',
          timestamp: isoTs,
          quality: 'REAL_EVENTO',
          resolution: 'EVENT_SNAPSHOT',
          availability: 'DISPONIVEL'
        })
      : envelope({ value: null, origin: 'INDISPONIVEL', timestamp: isoTs, quality: 'AGUARDANDO_PAR', resolution: 'EVENT_SNAPSHOT', availability: 'PARCIAL' });

    // 14. Replenishment & 15. Absorção
    let absorptionState = 'NEUTRO';
    let replenishmentDetected = false;
    if (hasValidDom && realFlowObserved) {
      const qVal = queueMetric.value;
      // Vendedores agridem forte, preço não cai (dPrice >= 0) e fila de compra se recompõe
      if (eventSellFlow >= spec.largeLotThreshold * 4 && dPrice >= -spec.tickSize && qVal && qVal.netBidQueueDelta >= 0) {
        replenishmentDetected = true;
        absorptionState = 'ABSORCAO_COMPRADORA_NO_SUPORTE';
      } else if (eventBuyFlow >= spec.largeLotThreshold * 4 && dPrice <= spec.tickSize && qVal && qVal.netAskQueueDelta >= 0) {
        replenishmentDetected = true;
        absorptionState = 'ABSORCAO_VENDEDORA_NA_RESISTENCIA';
      }
    }

    replenishMetric = (hasValidDom && realFlowObserved)
      ? envelope({
          value: { detected: replenishmentDetected, side: absorptionState.includes('COMPRADORA') ? 'BID_RELOAD' : (absorptionState.includes('VENDEDORA') ? 'ASK_RELOAD' : 'NONE') },
          origin: 'PROFIT_SUPERDOM_E_AGRESSAO',
          timestamp: isoTs,
          quality: 'REAL_EVENTO',
          resolution: 'EVENT_SNAPSHOT',
          availability: 'DISPONIVEL'
        })
      : envelope({ value: null, origin: 'INDISPONIVEL', timestamp: isoTs, quality: 'INDISPONIVEL', resolution: 'EVENT_SNAPSHOT', availability: 'INDISPONIVEL_REQUER_DOM_E_AGRESSAO' });

    const absorptionMetric = (hasValidDom && realFlowObserved)
      ? envelope({
          value: { detected: absorptionState !== 'NEUTRO', classification: absorptionState, eventBuyFlow, eventSellFlow, priceDisplacementPts: dPrice },
          origin: 'PROFIT_SUPERDOM_E_AGRESSAO',
          timestamp: isoTs,
          quality: 'REAL_EVENTO',
          resolution: 'EVENT_SNAPSHOT',
          availability: 'DISPONIVEL'
        })
      : envelope({ value: null, origin: 'INDISPONIVEL', timestamp: isoTs, quality: 'INDISPONIVEL', resolution: 'EVENT_SNAPSHOT', availability: 'INDISPONIVEL_REQUER_DOM_E_AGRESSAO' });

    // 16. Exaustão
    let exhaustionState = 'NEUTRO';
    const skewNow = (micropriceMetric.value && micropriceMetric.value.skewPts) || 0;
    if (marketData.atrUpper > 0 && price >= marketData.atrUpper && skewNow < 0) {
      exhaustionState = 'EXAUSTAO_COMPRADORA_TOPO';
    } else if (marketData.atrLower > 0 && price <= marketData.atrLower && skewNow > 0) {
      exhaustionState = 'EXAUSTAO_VENDEDORA_FUNDO';
    }
    const exhaustionMetric = (price > 0 && (hasValidDom || marketData.atrUpper > 0))
      ? envelope({
          value: { detected: exhaustionState !== 'NEUTRO', classification: exhaustionState },
          origin: 'PROFIT_DOM_E_BANDAS',
          timestamp: isoTs,
          quality: 'REAL_EVENTO',
          resolution: 'EVENT_SNAPSHOT',
          availability: 'DISPONIVEL'
        })
      : envelope({ value: null, origin: 'INDISPONIVEL', timestamp: isoTs, quality: 'INDISPONIVEL', resolution: 'EVENT_SNAPSHOT', availability: 'INDISPONIVEL_NA_TELA' });

    // 19. Empirical Price Impact (Kyle's Lambda)
    const signedFlow = realFlowObserved
      ? (eventBuyFlow - eventSellFlow)
      : (ofiMetric.value ? ofiMetric.value.ofiStep : 0);
    if (st.prevPrice !== null && Math.abs(signedFlow) >= 10) {
      st.kyleSamples.push({ dP: dPrice, flow100: signedFlow / 100 });
      if (st.kyleSamples.length > 50) st.kyleSamples.shift();
    }
    let priceImpactMetric;
    if (st.kyleSamples.length >= 8) {
      const mF = st.kyleSamples.reduce((s, x) => s + x.flow100, 0) / st.kyleSamples.length;
      const mP = st.kyleSamples.reduce((s, x) => s + x.dP, 0) / st.kyleSamples.length;
      let cov = 0, varF = 0;
      for (const s of st.kyleSamples) {
        cov += (s.flow100 - mF) * (s.dP - mP);
        varF += Math.pow(s.flow100 - mF, 2);
      }
      const kyleLambdaPtsPer100 = varF > 1e-9 ? Math.round((cov / varF) * 1000) / 1000 : 0;
      priceImpactMetric = envelope({
        value: { kyleLambdaPtsPer100Contracts: kyleLambdaPtsPer100, samples: st.kyleSamples.length },
        origin: 'REGRESSAO_EMPIRICA_EVENTOS_REAIS',
        timestamp: isoTs,
        quality: 'REAL_EMPIRICO',
        resolution: 'EVENT_SERIES',
        availability: 'DISPONIVEL'
      });
    } else {
      priceImpactMetric = envelope({
        value: null,
        origin: 'INDISPONIVEL',
        timestamp: isoTs,
        quality: 'AMOSTRA_EM_FORMACAO',
        resolution: 'EVENT_SERIES',
        availability: 'PARCIAL',
        limitation: `Kyle Lambda requer >= 8 eventos com fluxo líquido (${st.kyleSamples.length}/8).`
      });
    }

    // 20. Volume Profile Real (observado por eventos reais, nunca confundido com interpolação OHLCV)
    let volumeProfileRealMetric;
    if (vbpNodes.length >= 4) {
      const totalSessVol = vbpNodes.reduce((s, n) => s + n.totalVol, 0);
      const target70 = totalSessVol * 0.70;
      const byPrice = vbpNodes.slice().sort((a, b) => a.price - b.price);
      let pocIdx = byPrice.findIndex(n => n.price === vbpNodes[0].price);
      let lowIdx = pocIdx, highIdx = pocIdx;
      let accVol = byPrice[pocIdx].totalVol;
      while (accVol < target70 && (lowIdx > 0 || highIdx < byPrice.length - 1)) {
        const nextUp = highIdx + 1 < byPrice.length ? byPrice[highIdx + 1].totalVol : -1;
        const nextDn = lowIdx - 1 >= 0 ? byPrice[lowIdx - 1].totalVol : -1;
        if (nextUp >= nextDn) { highIdx++; accVol += byPrice[highIdx].totalVol; }
        else { lowIdx--; accVol += byPrice[lowIdx].totalVol; }
      }
      volumeProfileRealMetric = envelope({
        value: { poc: vbpNodes[0].price, vah: byPrice[highIdx].price, val: byPrice[lowIdx].price, totalObservedVolume: totalSessVol },
        origin: 'ACUMULADO_EVENTOS_REAIS_OBSERVADOS',
        timestamp: isoTs,
        quality: 'REAL_SESSAO_POR_PRECO',
        resolution: 'PRICE_LEVEL',
        availability: 'DISPONIVEL'
      });
    } else {
      volumeProfileRealMetric = envelope({
        value: null,
        origin: 'INDISPONIVEL',
        timestamp: isoTs,
        quality: 'INDISPONIVEL',
        resolution: 'PRICE_LEVEL',
        availability: 'INDISPONIVEL_SEM_NIVEIS_REAIS_SUFICIENTES',
        limitation: 'Volume Profile real de eventos requer >= 4 níveis negociados observados (interpolação de candles é tratada separadamente como estimativa).'
      });
    }

    if (price > 0) st.prevPrice = price;
    st.prevEventTs = timestampMs;

    const eventPerception = {
      ativo,
      timestamp: isoTs,
      observedPrice: price,
      metrics: {
        timesAndTrades: ttMetric,
        aggression: aggressionMetric,
        delta: deltaMetric,
        footprintCluster: footprintMetric,
        volumeByPrice: volumeByPriceMetric,
        dom: domMetric,
        bidAskImbalance: imbalanceMetric,
        orderFlowImbalanceOFI: ofiMetric,
        microprice: micropriceMetric,
        tradeVelocity: velocityMetric,
        tradeSizeDistribution: sizeDistMetric,
        largeTradeDetection: largeTradeMetric,
        liquiditySweeps: sweepMetric,
        replenishment: replenishMetric,
        absorption: absorptionMetric,
        exhaustion: exhaustionMetric,
        spreadDynamics: spreadMetric,
        queueDynamics: queueMetric,
        priceImpact: priceImpactMetric,
        volumeProfileReal: volumeProfileRealMetric
      }
    };

    st.eventTimeline.push({
      ts: timestampMs,
      price,
      ofi: ofiMetric.value ? ofiMetric.value.ofiStep : null,
      microSkew: micropriceMetric.value ? micropriceMetric.value.skewPts : null,
      absorption: absorptionMetric.value ? absorptionMetric.value.classification : null,
      sweep: sweepMetric.value ? sweepMetric.value.direction : null
    });
    if (st.eventTimeline.length > this.maxEventBuffer) st.eventTimeline.shift();

    st.lastPerception = eventPerception;
    return eventPerception;
  }

  /**
   * Calcula os 10 Indicadores Estruturais e de Volatilidade Complementares
   * preservando a hierarquia 15M (contexto), 5M (decisão) e 2M (refinamento).
   */
  evaluateComplementaryIndicators({ ativo = 'WIN', currentPrice, base1mCandles = [], platformIndicators = null, timestampMs = Date.now() }) {
    const isoTs = new Date(timestampMs).toISOString();
    const pi = platformIndicators || {};

    // Agrupa candles por sessão diária (America/Sao_Paulo)
    const byDay = new Map();
    for (const c of base1mCandles) {
      if (!(c.close > 0)) continue;
      const { day, mins } = getLocalDateAndMinutes(c);
      if (!day) continue;
      if (!byDay.has(day)) byDay.set(day, []);
      byDay.get(day).push({ ...c, _mins: mins });
    }
    const days = Array.from(byDay.keys()).sort();
    const currentDay = days[days.length - 1] || null;
    const prevDay = days.length >= 2 ? days[days.length - 2] : null;
    const todayBars = currentDay ? byDay.get(currentDay) : [];
    const prevDayBars = prevDay ? byDay.get(prevDay) : [];

    // 1. Anchored VWAP (prioriza Anchored VWAP explícita da tela do Profit ou calcula ancorada na abertura do dia)
    let anchoredVwapMetric;
    if (pi.anchoredVwap > 0) {
      anchoredVwapMetric = envelope({
        value: { vwap: pi.anchoredVwap, anchorLabel: pi.anchoredVwapOrigin || 'ANCLA_PROFIT', distPts: currentPrice ? Math.round((currentPrice - pi.anchoredVwap) * 100) / 100 : null },
        origin: 'PROFIT_CHART_OCR',
        timestamp: isoTs,
        quality: 'REAL_PLATAFORMA',
        resolution: '5M',
        availability: 'DISPONIVEL'
      });
    } else if (todayBars.length > 0 && todayBars.some(b => b.volume > 0)) {
      const av = technicalMatrix.calculateVWAP(todayBars);
      anchoredVwapMetric = av.status === 'OK'
        ? envelope({
            value: { vwap: av.vwap, anchorLabel: `ABERTURA_${currentDay}`, distPts: Math.round(((currentPrice || todayBars[todayBars.length - 1].close) - av.vwap) * 100) / 100 },
            origin: 'CANDLES_SESSAO_B3',
            timestamp: isoTs,
            quality: 'REAL_BARRA_FECHADA',
            resolution: 'SESSION',
            availability: 'DISPONIVEL'
          })
        : envelope({ value: null, origin: 'INDISPONIVEL', timestamp: isoTs, quality: 'INDISPONIVEL', resolution: 'SESSION', availability: 'INDISPONIVEL_SEM_VOLUME' });
    } else {
      anchoredVwapMetric = envelope({ value: null, origin: 'INDISPONIVEL', timestamp: isoTs, quality: 'INDISPONIVEL', resolution: '5M', availability: 'INDISPONIVEL_NA_TELA' });
    }

    // 2. Opening Range (09:00 - 09:15 BRT => mins 540..554)
    const orBars = todayBars.filter(b => b._mins >= 540 && b._mins < 555);
    const openingRangeMetric = orBars.length >= 3
      ? (() => {
          const orh = Math.max(...orBars.map(b => b.high));
          const orl = Math.min(...orBars.map(b => b.low));
          const px = currentPrice || todayBars[todayBars.length - 1].close;
          return envelope({
            value: {
              high: orh,
              low: orl,
              mid: Math.round(((orh + orl) / 2) * 100) / 100,
              widthPts: Math.round((orh - orl) * 100) / 100,
              position: px > orh ? 'ACIMA_ORH' : (px < orl ? 'ABAIXO_ORL' : 'DENTRO_OPENING_RANGE')
            },
            origin: 'CANDLES_SESSAO_B3',
            timestamp: isoTs,
            quality: 'REAL_BARRA_FECHADA',
            resolution: '15M_OPENING_WINDOW',
            availability: 'DISPONIVEL'
          });
        })()
      : envelope({ value: null, origin: 'INDISPONIVEL', timestamp: isoTs, quality: 'INDISPONIVEL', resolution: '15M_OPENING_WINDOW', availability: 'INDISPONIVEL_SEM_BARRAS_09H00_09H15' });

    // 3. Initial Balance (09:00 - 10:00 BRT => mins 540..599)
    const ibBars = todayBars.filter(b => b._mins >= 540 && b._mins < 600);
    const initialBalanceMetric = ibBars.length >= 10
      ? (() => {
          const ibh = Math.max(...ibBars.map(b => b.high));
          const ibl = Math.min(...ibBars.map(b => b.low));
          const width = ibh - ibl;
          const px = currentPrice || todayBars[todayBars.length - 1].close;
          return envelope({
            value: {
              ibh,
              ibl,
              widthPts: Math.round(width * 100) / 100,
              extUp15: Math.round((ibh + width * 0.5) * 100) / 100,
              extDn15: Math.round((ibl - width * 0.5) * 100) / 100,
              state: px > ibh ? 'EXTENSAO_ALTA_IB' : (px < ibl ? 'EXTENSAO_BAIXA_IB' : 'DENTRO_INITIAL_BALANCE')
            },
            origin: 'CANDLES_SESSAO_B3',
            timestamp: isoTs,
            quality: 'REAL_BARRA_FECHADA',
            resolution: '60M_INITIAL_BALANCE',
            availability: 'DISPONIVEL'
          });
        })()
      : envelope({ value: null, origin: 'INDISPONIVEL', timestamp: isoTs, quality: 'INDISPONIVEL', resolution: '60M_INITIAL_BALANCE', availability: 'INDISPONIVEL_SEM_JANELA_09H_10H' });

    // 4. Previous Day High/Low/Close (PDH / PDL / PDC) & 5. Overnight / Opening Auction Gap
    let pdhlMetric, overnightGapMetric;
    if (prevDayBars.length >= 15) {
      const pdh = Math.max(...prevDayBars.map(b => b.high));
      const pdl = Math.min(...prevDayBars.map(b => b.low));
      const pdc = prevDayBars[prevDayBars.length - 1].close;
      pdhlMetric = envelope({
        value: { previousDate: prevDay, pdh, pdl, pdc },
        origin: 'CANDLES_SESSAO_ANTERIOR_B3',
        timestamp: isoTs,
        quality: 'REAL_BARRA_FECHADA',
        resolution: 'DAILY_SESSION',
        availability: 'DISPONIVEL'
      });

      if (todayBars.length > 0) {
        const todayOpen = todayBars[0].open;
        const gapPts = Math.round((todayOpen - pdc) * 100) / 100;
        const gapHigh = Math.max(todayOpen, pdc);
        const gapLow = Math.min(todayOpen, pdc);
        const gapFilled = gapPts > 0
          ? todayBars.some(b => b.low <= pdc)
          : (gapPts < 0 ? todayBars.some(b => b.high >= pdc) : true);
        overnightGapMetric = envelope({
          value: {
            b3SessionNote: 'B3 não possui pregão eletrônico noturno 24h para WIN/WDO; mede-se o Gap Real do Leilão de Abertura vs Fechamento Anterior (PDC).',
            previousClose: pdc,
            todayOpen,
            gapPts,
            gapPct: Math.round((gapPts / pdc) * 10000) / 100,
            gapHigh,
            gapLow,
            gapFilled
          },
          origin: 'LEILAO_ABERTURA_VS_PDC_B3',
          timestamp: isoTs,
          quality: 'REAL_BARRA_FECHADA',
          resolution: 'OVERNIGHT_AUCTION_GAP',
          availability: 'DISPONIVEL'
        });
      } else {
        overnightGapMetric = envelope({ value: null, origin: 'INDISPONIVEL', timestamp: isoTs, quality: 'INDISPONIVEL', resolution: 'OVERNIGHT_AUCTION_GAP', availability: 'INDISPONIVEL_SEM_ABERTURA_ATUAL' });
      }
    } else {
      pdhlMetric = envelope({ value: null, origin: 'INDISPONIVEL', timestamp: isoTs, quality: 'INDISPONIVEL', resolution: 'DAILY_SESSION', availability: 'INDISPONIVEL_SEM_SESSAO_ANTERIOR' });
      overnightGapMetric = envelope({ value: null, origin: 'INDISPONIVEL', timestamp: isoTs, quality: 'INDISPONIVEL', resolution: 'OVERNIGHT_AUCTION_GAP', availability: 'INDISPONIVEL_SEM_SESSAO_ANTERIOR' });
    }

    // Resampling 5M e 15M para volatilidade e canais
    const candles5m = statisticalEngine.resampleCandles(base1mCandles, 5);
    const closes5m = candles5m.map(c => c.close);

    // 6. ATR Percentile (percentil empírico do ATR(14) atual na distribuição histórica de 5M)
    let atrPercentileMetric;
    if (candles5m.length >= 35) {
      const atrSeries = [];
      for (let k = 15; k <= candles5m.length; k++) {
        const sub = candles5m.slice(k - 15, k);
        const a = technicalMatrix.calculateFrassonATR(sub, 14);
        if (a.status === 'OK') atrSeries.push(a.atr);
      }
      if (atrSeries.length >= 10) {
        const curAtr = atrSeries[atrSeries.length - 1];
        const below = atrSeries.filter(v => v <= curAtr).length;
        const pctRank = Math.round((below / atrSeries.length) * 1000) / 10;
        atrPercentileMetric = envelope({
          value: {
            currentAtr5m: curAtr,
            percentileRank: pctRank,
            samples: atrSeries.length,
            regime: pctRank >= 80 ? 'VOLATILIDADE_EXTREMA_P80' : (pctRank <= 25 ? 'COMPRESSAO_VOLATILIDADE_P25' : 'VOLATILIDADE_NORMAL')
          },
          origin: 'CANDLES_5M_B3',
          timestamp: isoTs,
          quality: 'REAL_BARRA_FECHADA',
          resolution: '5M',
          availability: 'DISPONIVEL'
        });
      } else {
        atrPercentileMetric = envelope({ value: null, origin: 'INDISPONIVEL', timestamp: isoTs, quality: 'INDISPONIVEL', resolution: '5M', availability: 'INDISPONIVEL_AMOSTRA_CURTA' });
      }
    } else {
      atrPercentileMetric = envelope({ value: null, origin: 'INDISPONIVEL', timestamp: isoTs, quality: 'INDISPONIVEL', resolution: '5M', availability: 'INDISPONIVEL_HISTORICO_5M_CURTO' });
    }

    // 7. Realized Volatility (Close-to-Close & Parkinson High-Low em 5M, anualizada para 108 barras/dia * 252 dias)
    let realizedVolMetric;
    if (candles5m.length >= 20) {
      const recent5 = candles5m.slice(-20);
      const logRets = [];
      let parkinsonSum = 0;
      for (let i = 1; i < recent5.length; i++) {
        if (recent5[i].close > 0 && recent5[i - 1].close > 0) {
          logRets.push(Math.log(recent5[i].close / recent5[i - 1].close));
        }
        if (recent5[i].high > 0 && recent5[i].low > 0 && recent5[i].high >= recent5[i].low) {
          const hl = Math.log(recent5[i].high / recent5[i].low);
          parkinsonSum += hl * hl;
        }
      }
      const meanR = logRets.reduce((a, b) => a + b, 0) / Math.max(1, logRets.length);
      const varR = logRets.reduce((s, r) => s + Math.pow(r - meanR, 2), 0) / Math.max(1, logRets.length - 1);
      const annFactor = Math.sqrt(108 * 252);
      const rvCloseAnnPct = Math.round(Math.sqrt(varR) * annFactor * 10000) / 100;
      const rvParkinsonAnnPct = Math.round(Math.sqrt(parkinsonSum / (4 * Math.log(2) * recent5.length)) * annFactor * 10000) / 100;

      realizedVolMetric = envelope({
        value: { closeToCloseAnnualizedPct: rvCloseAnnPct, parkinsonHighLowAnnualizedPct: rvParkinsonAnnPct, windowBars5m: recent5.length },
        origin: 'CANDLES_5M_B3',
        timestamp: isoTs,
        quality: 'REAL_BARRA_FECHADA',
        resolution: '5M',
        availability: 'DISPONIVEL'
      });
    } else {
      realizedVolMetric = envelope({ value: null, origin: 'INDISPONIVEL', timestamp: isoTs, quality: 'INDISPONIVEL', resolution: '5M', availability: 'INDISPONIVEL_HISTORICO_5M_CURTO' });
    }

    // 8. Volume Relative to Time (RVOL Time-of-Day comparado ao mesmo horário nas sessões anteriores)
    let rvolTimeMetric;
    if (days.length >= 2 && todayBars.length > 0 && todayBars.some(b => b.volume > 0)) {
      const lastMins = todayBars[todayBars.length - 1]._mins;
      const todayCumVol = todayBars.filter(b => b._mins <= lastMins).reduce((s, b) => s + (b.volume || 0), 0);
      const priorCumVols = [];
      for (let d = 0; d < days.length - 1; d++) {
        const dBars = byDay.get(days[d]).filter(b => b._mins <= lastMins);
        const v = dBars.reduce((s, b) => s + (b.volume || 0), 0);
        if (v > 0) priorCumVols.push(v);
      }
      if (priorCumVols.length > 0) {
        const avgSameTime = priorCumVols.reduce((a, b) => a + b, 0) / priorCumVols.length;
        const rvol = Math.round((todayCumVol / avgSameTime) * 100) / 100;
        rvolTimeMetric = envelope({
          value: { rvolRatio: rvol, priorSessionsCompared: priorCumVols.length, classification: rvol >= 1.35 ? 'PARTICIPACAO_ACIMA_DO_NORMAL' : (rvol <= 0.70 ? 'LIQUIDEZ_ABAIXO_DO_HORARIO' : 'NORMAL_PARA_HORARIO') },
          origin: 'CANDLES_MULTI_SESSAO_B3',
          timestamp: isoTs,
          quality: 'REAL_BARRA_FECHADA',
          resolution: 'TIME_OF_DAY',
          availability: 'DISPONIVEL'
        });
      } else {
        rvolTimeMetric = envelope({ value: null, origin: 'INDISPONIVEL', timestamp: isoTs, quality: 'INDISPONIVEL', resolution: 'TIME_OF_DAY', availability: 'INDISPONIVEL_SEM_VOLUME_ANTERIOR' });
      }
    } else {
      rvolTimeMetric = envelope({ value: null, origin: 'INDISPONIVEL', timestamp: isoTs, quality: 'INDISPONIVEL', resolution: 'TIME_OF_DAY', availability: 'INDISPONIVEL_REQUER_MULTI_SESSAO_COM_VOLUME' });
    }

    // 9. VWAP Slope (inclinação da VWAP ao longo dos últimos candles de 5M ou leituras da plataforma)
    const st = this.state[ativo] || { vwapHistory5m: [] };
    if (pi.vwap > 0) {
      st.vwapHistory5m.push({ ts: timestampMs, vwap: pi.vwap });
      if (st.vwapHistory5m.length > 30) st.vwapHistory5m.shift();
    }
    let vwapSlopeMetric;
    const sameDay5m = currentDay ? candles5m.filter(c => getLocalDateAndMinutes(c).day === currentDay && c.volume > 0) : [];
    if (sameDay5m.length >= 4) {
      const vNow = technicalMatrix.calculateVWAP(sameDay5m);
      const vPrev = technicalMatrix.calculateVWAP(sameDay5m.slice(0, -3));
      if (vNow.status === 'OK' && vPrev.status === 'OK') {
        const slopePer5m = Math.round(((vNow.vwap - vPrev.vwap) / 3) * 100) / 100;
        vwapSlopeMetric = envelope({
          value: { slopePtsPer5mBar: slopePer5m, direction: slopePer5m > 8 ? 'INCLINACAO_ALTA' : (slopePer5m < -8 ? 'INCLINACAO_BAIXA' : 'PLANA') },
          origin: 'CANDLES_5M_B3',
          timestamp: isoTs,
          quality: 'REAL_BARRA_FECHADA',
          resolution: '5M',
          availability: 'DISPONIVEL'
        });
      }
    }
    if (!vwapSlopeMetric) {
      if (st.vwapHistory5m.length >= 4) {
        const first = st.vwapHistory5m[0];
        const last = st.vwapHistory5m[st.vwapHistory5m.length - 1];
        const mins = Math.max(0.25, (last.ts - first.ts) / 60000);
        const slope5m = Math.round((((last.vwap - first.vwap) / mins) * 5) * 100) / 100;
        vwapSlopeMetric = envelope({
          value: { slopePtsPer5mBar: slope5m, direction: slope5m > 8 ? 'INCLINACAO_ALTA' : (slope5m < -8 ? 'INCLINACAO_BAIXA' : 'PLANA') },
          origin: 'PROFIT_CHART_OCR',
          timestamp: isoTs,
          quality: 'REAL_PLATAFORMA',
          resolution: '5M_EQUIVALENT',
          availability: 'DISPONIVEL'
        });
      } else {
        vwapSlopeMetric = envelope({ value: null, origin: 'INDISPONIVEL', timestamp: isoTs, quality: 'INDISPONIVEL', resolution: '5M', availability: 'INDISPONIVEL_AMOSTRA_VWAP_CURTA' });
      }
    }

    // 10. Keltner Channels (EMA 20 ± 2.0 * ATR 10 no 5M)
    let keltnerMetric;
    if (candles5m.length >= 20) {
      const ema20 = technicalMatrix.calculateEMA(closes5m, 20);
      const atr10 = technicalMatrix.calculateFrassonATR(candles5m, 10, 2.0);
      if (atr10.status === 'OK') {
        const upper = Math.round((ema20 + 2.0 * atr10.atr) * 100) / 100;
        const lower = Math.round((ema20 - 2.0 * atr10.atr) * 100) / 100;
        const px = currentPrice || closes5m[closes5m.length - 1];
        keltnerMetric = envelope({
          value: {
            middleEma20: ema20,
            upperChannel: upper,
            lowerChannel: lower,
            atr10: atr10.atr,
            position: px > upper ? 'ROMPIMENTO_SUPERIOR_KELTNER' : (px < lower ? 'ROMPIMENTO_INFERIOR_KELTNER' : 'DENTRO_CANAL_KELTNER')
          },
          origin: 'CANDLES_5M_B3',
          timestamp: isoTs,
          quality: 'REAL_BARRA_FECHADA',
          resolution: '5M',
          availability: 'DISPONIVEL'
        });
      }
    }
    if (!keltnerMetric) {
      keltnerMetric = envelope({ value: null, origin: 'INDISPONIVEL', timestamp: isoTs, quality: 'INDISPONIVEL', resolution: '5M', availability: 'INDISPONIVEL_HISTORICO_5M_CURTO' });
    }

    return {
      ativo,
      timestamp: isoTs,
      hierarchyPreserved: { context: '15M', decision: '5M', triggerRefinement: '2M', microstructure: 'EVENT_SNAPSHOT' },
      complementary: {
        anchoredVwap: anchoredVwapMetric,
        openingRange: openingRangeMetric,
        initialBalance: initialBalanceMetric,
        previousDayHighLow: pdhlMetric,
        overnightHighLow: overnightGapMetric,
        atrPercentile: atrPercentileMetric,
        realizedVolatility: realizedVolMetric,
        volumeRelativeToTime: rvolTimeMetric,
        vwapSlope: vwapSlopeMetric,
        keltnerChannels: keltnerMetric
      }
    };
  }

  getLatestPerception(ativo = 'WIN') {
    return (this.state && this.state[ativo] && this.state[ativo].lastPerception) || null;
  }
}

module.exports = new MarketPerceptionEngine();
module.exports.MarketPerceptionEngine = MarketPerceptionEngine;
