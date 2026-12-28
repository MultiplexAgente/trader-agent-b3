/**
 * order-flow-ai.js
 * Módulos especializados de Microestrutura + Entry Timing AI:
 * - AggressionAI
 * - AbsorptionAI
 * - LiquidityAI
 * - InstitutionalFlowAI
 * - EntryTimingAI (WAIT como ação de primeira classe)
 *
 * Regra estrita: NÃO infere alterações de book a partir de candles históricos.
 */

class AggressionAI {
  analyze({ candleDelta = 0, recentDeltaChange = 0, aggressionBuyPct = 50, priceChangePts = 0 }) {
    const buyDominant = aggressionBuyPct >= 56 || recentDeltaChange >= 150;
    const sellDominant = aggressionBuyPct <= 44 || recentDeltaChange <= -150;
    const effortNoResult = (Math.abs(recentDeltaChange) >= 500 || Math.abs(candleDelta) >= 300) && Math.abs(priceChangePts) <= 0.5;
    return {
      direction: buyDominant ? 'BUY' : (sellDominant ? 'SELL' : 'NEUTRAL'),
      aggressionBuyPct,
      recentDeltaChange,
      effortNoResult
    };
  }
}

class AbsorptionAI {
  analyze({ priceChangePts = 0, candleDelta = 0, recentDeltaChange = 0, upperWickPts = 0, lowerWickPts = 0, bookAvailable = false }) {
    let absorptionSide = 'NONE';
    if ((candleDelta < -200 || recentDeltaChange < -400) && priceChangePts >= 0 && lowerWickPts > upperWickPts) {
      absorptionSide = 'BUY'; // Vendas agredindo, preço não cai e deixa pavio inferior -> absorção compradora
    } else if ((candleDelta > 200 || recentDeltaChange > 400) && priceChangePts <= 0 && upperWickPts > lowerWickPts) {
      absorptionSide = 'SELL'; // Compras agredindo, preço não sobe e deixa pavio superior -> absorção vendedora
    }
    return { absorptionSide, bookConfirmed: Boolean(bookAvailable) };
  }
}

class LiquidityAI {
  analyze({ book = null }) {
    const hasBook = Boolean(book && (book.available || book.levelsCaptured || book.weightedImbalancePct != null || book.bookImbalancePct != null));
    if (!hasBook) {
      return { available: false, imbalancePct: 50, bias: 'UNKNOWN', nearWallSide: 'NONE' };
    }
    const imb = Number(book.weightedImbalancePct ?? book.bookImbalancePct ?? 50);
    const bias = imb >= 56 ? 'BUY' : (imb <= 44 ? 'SELL' : 'NEUTRAL');
    const nearBid = book.nearestBidWall || (book.strongestBidLevel && book.strongestBidLevel.distPts <= 2.5 ? book.strongestBidLevel : null);
    const nearAsk = book.nearestAskWall || (book.strongestAskLevel && book.strongestAskLevel.distPts <= 2.5 ? book.strongestAskLevel : null);
    return {
      available: true,
      imbalancePct: imb,
      bias,
      nearBidWall: nearBid,
      nearAskWall: nearAsk,
      nearWallSide: nearAsk ? 'ASK_WALL' : (nearBid ? 'BID_WALL' : 'NONE')
    };
  }
}

class InstitutionalFlowAI {
  constructor() {
    this.aggression = new AggressionAI();
    this.absorption = new AbsorptionAI();
    this.liquidity = new LiquidityAI();
  }

  analyze(snapshot) {
    const aggr = this.aggression.analyze(snapshot);
    const abs = this.absorption.analyze(snapshot);
    const liq = this.liquidity.analyze({ book: snapshot.book });

    const exhaustion = Boolean(aggr.effortNoResult && abs.absorptionSide !== 'NONE');
    let flowVerdict = 'NEUTRAL';
    if (aggr.direction === 'BUY' && abs.absorptionSide !== 'SELL' && liq.bias !== 'SELL') flowVerdict = 'BULLISH_INSTITUTIONAL';
    else if (aggr.direction === 'SELL' && abs.absorptionSide !== 'BUY' && liq.bias !== 'BUY') flowVerdict = 'BEARISH_INSTITUTIONAL';
    else if (aggr.direction === 'NEUTRAL' && liq.available && liq.bias === 'BUY' && abs.absorptionSide !== 'SELL') flowVerdict = 'BULLISH_INSTITUTIONAL';
    else if (aggr.direction === 'NEUTRAL' && liq.available && liq.bias === 'SELL' && abs.absorptionSide !== 'BUY') flowVerdict = 'BEARISH_INSTITUTIONAL';
    else if (exhaustion) flowVerdict = `EXHAUSTION_${abs.absorptionSide}`;

    return { aggression: aggr, absorption: abs, liquidity: liq, exhaustion, flowVerdict };
  }
}

/**
 * Entry Timing AI — distingue entrada antecipada, atrasada, baixa liquidez, confirmada ou sem vantagem (WAIT)
 */
class EntryTimingAI {
  evaluate({ ativo = 'WDO', candidateSide = 'WAIT', price = 0, ema9 = 0, ema21 = 0, vwap = 0, atr = 4, regime = 'LATERAL', flowReport = null, volume = 0, candleColor = 'NEUTRAL', bookMapFlow = null }) {
    if (candidateSide !== 'BUY' && candidateSide !== 'SELL') {
      return { action: 'WAIT', timingClass: 'SEM_VANTAGEM_ESTATISTICA', reason: 'Sem direção candidata — WAIT de primeira classe.' };
    }
    const isWdo = ativo === 'WDO';
    const safeAtr = Math.max(isWdo ? 2 : 60, Number(atr || (isWdo ? 4 : 120)));
    const distEma9 = ema9 > 0 ? Math.abs(price - ema9) : 0;
    const colorMatches = (candidateSide === 'BUY' && candleColor === 'GREEN') || (candidateSide === 'SELL' && candleColor === 'RED');
    const bookMapMatches = Boolean(bookMapFlow && bookMapFlow.available && (
      (candidateSide === 'BUY' && bookMapFlow.direction === 'BULLISH') ||
      (candidateSide === 'SELL' && bookMapFlow.direction === 'BEARISH')
    ));
    const bookMapOpposes = Boolean(bookMapFlow && bookMapFlow.available && (
      (candidateSide === 'BUY' && bookMapFlow.direction === 'BEARISH' && Math.abs(bookMapFlow.directionalScore || 0) >= 18) ||
      (candidateSide === 'SELL' && bookMapFlow.direction === 'BULLISH' && Math.abs(bookMapFlow.directionalScore || 0) >= 18)
    ));

    if (bookMapOpposes && !colorMatches) {
      return { action: 'WAIT', timingClass: 'FLUXO_BOOKMAP_CONTRARIO', reason: `Mapa de Fluxo contrário (${bookMapFlow.direction}, score ${bookMapFlow.directionalScore}) — entrada evitada.` };
    }
    if ((regime === 'LATERALIZACAO' || regime === 'COMPRESSAO' || regime === 'MERCADO_IRREGULAR') && !colorMatches && !bookMapMatches) {
      return { action: 'WAIT', timingClass: 'SEM_VANTAGEM_ESTATISTICA', reason: `Regime ${regime} sem vantagem direcional.` };
    }
    // Em candles recém-abertos (segundo :01), o volume financeiro reseta; só bloqueia mercado morto (< 100k)
    if (volume > 0 && volume < 100000) {
      return { action: 'WAIT', timingClass: 'BAIXA_LIQUIDEZ', reason: 'Volume financeiro abaixo do mínimo de liquidez.' };
    }
    if (distEma9 > safeAtr * 1.4) {
      return { action: 'WAIT', timingClass: 'ENTRADA_ATRASADA', reason: `Preço esticado (${distEma9.toFixed(1)} pts da EMA9) — aguardar pullback.` };
    }
    if (flowReport && flowReport.exhaustion && !bookMapMatches) {
      return { action: 'WAIT', timingClass: 'EXAUSTAO_DETECTADA', reason: `Exaustão/absorção contrária detectada (${flowReport.flowVerdict}).` };
    }

    const opposingFlow = flowReport && (
      (candidateSide === 'BUY' && flowReport.flowVerdict === 'BEARISH_INSTITUTIONAL') ||
      (candidateSide === 'SELL' && flowReport.flowVerdict === 'BULLISH_INSTITUTIONAL')
    );
    const alignedFlow = !flowReport || (
      (candidateSide === 'BUY' && flowReport.flowVerdict === 'BULLISH_INSTITUTIONAL') ||
      (candidateSide === 'SELL' && flowReport.flowVerdict === 'BEARISH_INSTITUTIONAL')
    );
    if (!alignedFlow && !bookMapMatches && !(colorMatches && !opposingFlow)) {
      return { action: 'WAIT', timingClass: 'ENTRADA_ANTECIPADA', reason: 'Direção possível, mas fluxo ainda não confirmou — aguardar confirmação.' };
    }

    const setupType = bookMapMatches
      ? (colorMatches ? 'MAPA_FLUXO_CANDLE_CONFIRMADO' : 'MAPA_FLUXO_DIRECIONAL')
      : (colorMatches
        ? 'CANDLE_COLORIDO_CONFIRMADO'
        : (distEma9 <= safeAtr * 0.6 ? 'PULLBACK_CONFIRMADO' : 'ROMPIMENTO_CONFIRMADO'));
    return { action: candidateSide, timingClass: 'ENTRADA_CONFIRMADA', setupType, reason: `${setupType} com fluxo institucional alinhado.` };
  }
}

module.exports = {
  AggressionAI,
  AbsorptionAI,
  LiquidityAI,
  InstitutionalFlowAI,
  EntryTimingAI
};
