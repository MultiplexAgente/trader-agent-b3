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
    // Nunca marcar BULLISH com Agressor < 50% (ex.: 30% ou 48% Compra!) nem BEARISH com Agressor > 50%
    const buyDominant = (aggressionBuyPct >= 55) || (aggressionBuyPct >= 50 && recentDeltaChange >= 200);
    const sellDominant = (aggressionBuyPct <= 45) || (aggressionBuyPct <= 50 && recentDeltaChange <= -200);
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

    return {
      aggression: aggr,
      absorption: abs,
      liquidity: liq,
      exhaustion,
      flowVerdict,
      candlePriceAction: {
        priceChangePts: Number(snapshot.priceChangePts || 0),
        upperWickPts: Number(snapshot.upperWickPts || 0),
        lowerWickPts: Number(snapshot.lowerWickPts || 0)
      }
    };
  }
}

/**
 * Entry Timing AI — distingue entrada antecipada, atrasada, baixa liquidez, confirmada ou sem vantagem (WAIT)
 */
class EntryTimingAI {
  evaluate({ ativo = 'WDO', candidateSide = 'WAIT', price = 0, ema9 = 0, ema21 = 0, vwap = 0, atr = 4, regime = 'LATERAL', flowReport = null, volume = 0, candleColor = 'NEUTRAL', bookMapFlow = null, barriers = null, zoneReport = null, mlPrediction = null, patternRes = null, debate = null }) {
    if (candidateSide !== 'BUY' && candidateSide !== 'SELL') {
      return { action: 'WAIT', timingClass: 'SEM_VANTAGEM_ESTATISTICA', reason: 'Sem direção candidata — WAIT de primeira classe.' };
    }
    const isWdo = ativo === 'WDO';
    const safeAtr = Math.max(isWdo ? 2 : 60, Number(atr || (isWdo ? 4 : 120)));
    const distEma9 = ema9 > 0 ? Math.abs(price - ema9) : 0;
    const colorMatches = (candidateSide === 'BUY' && candleColor === 'GREEN') || (candidateSide === 'SELL' && candleColor === 'RED');
    const bmScore = Number((bookMapFlow && bookMapFlow.available && bookMapFlow.directionalScore) || 0);
    const bookMapStrongMatch = Boolean(bookMapFlow && bookMapFlow.available && (
      (candidateSide === 'BUY' && bmScore >= 20) ||
      (candidateSide === 'SELL' && bmScore <= -20)
    ));
    // Mapa de Fluxo fortemente contrário (>= 30 pts contra) veta a entrada
    const bookMapOpposes = Boolean(bookMapFlow && bookMapFlow.available && (
      (candidateSide === 'BUY' && bmScore <= -30) ||
      (candidateSide === 'SELL' && bmScore >= 30)
    ));

    // 0. VETO DE PADRÃO PRICE ACTION CONTRÁRIO FORTE (Engolfo, Martelo, Estrela Cadente, Estrela da Manhã/Tarde, Doji Libélula/Lápide, Falsa Ruptura;
    // não veta por simples pavio PIN_BAR quando tendência + fluxo institucional confirmam!)
    const strongTrendFlow = (
      (candidateSide === 'BUY' && regime === 'TENDENCIA_ALTA' && flowReport && flowReport.flowVerdict === 'BULLISH_INSTITUTIONAL') ||
      (candidateSide === 'SELL' && regime === 'TENDENCIA_BAIXA' && flowReport && flowReport.flowVerdict === 'BEARISH_INSTITUTIONAL')
    );
    const isStrongReversalPattern = patternRes && /ENGULFING|FAILED_BREAKOUT_TRAP|HAMMER_BULL|SHOOTING_STAR_BEAR|MORNING_STAR|EVENING_STAR|DOJI_DRAGONFLY|DOJI_GRAVESTONE|MARUBOZU/.test(String(patternRes.pattern || ''));
    const lastBodyChange = Number((flowReport && flowReport.candlePriceAction && flowReport.candlePriceAction.priceChangePts) || 0);
    const giantOppositeBody = (
      (candidateSide === 'SELL' && lastBodyChange >= (isWdo ? 4.0 : 140)) ||
      (candidateSide === 'BUY' && lastBodyChange <= -(isWdo ? 4.0 : 140))
    );
    if (giantOppositeBody) {
      return {
        action: 'WAIT',
        timingClass: 'VELA_FORCA_CONTRARIA',
        reason: `Entrada ${candidateSide} vetada: vela anterior fechou com corpo de força contrária (${lastBodyChange.toFixed(1)} pts).`
      };
    }
    if (patternRes && patternRes.pattern === 'DOJI_INDECISION' && !strongTrendFlow) {
      return {
        action: 'WAIT',
        timingClass: 'DOJI_INDECISAO_WAIT',
        reason: `Candle atual é DOJI_INDECISION sem fluxo institucional dominante — aguardar candle de confirmação.`
      };
    }
    if (patternRes && patternRes.pattern && patternRes.pattern !== 'NONE' && (isStrongReversalPattern || !strongTrendFlow)) {
      if ((candidateSide === 'SELL' && patternRes.side === 'BUY') || (candidateSide === 'BUY' && patternRes.side === 'SELL')) {
        return {
          action: 'WAIT',
          timingClass: 'PADRAO_PRICE_ACTION_CONTRARIO',
          reason: `Entrada ${candidateSide} vetada: padrão Price Action formado é contrário (${patternRes.pattern}).`
        };
      }
    }

    // Exceção Institucional de Borda de Canal (Toca e Volta em Suporte/Resistência forte com ML + Fluxo + Mapa de Fluxo favorável)
    const bP = Number((mlPrediction && mlPrediction.buyProb) || 0);
    const sP = Number((mlPrediction && mlPrediction.sellProb) || 0);
    const mlAlignedEdge = Boolean(mlPrediction && mlPrediction.available && (
      (candidateSide === 'BUY' && bP >= 50 && bP > sP + 10) ||
      (candidateSide === 'SELL' && sP >= 50 && sP > bP + 10)
    ));
    const mlHighConviction = Boolean(mlPrediction && mlPrediction.available && (
      (candidateSide === 'BUY' && bP >= 75 && (bP - sP) >= 40) ||
      (candidateSide === 'SELL' && sP >= 75 && (sP - bP) >= 40)
    ));
    const flowAlignedEdge = Boolean(flowReport && (
      (candidateSide === 'BUY' && flowReport.flowVerdict === 'BULLISH_INSTITUTIONAL') ||
      (candidateSide === 'SELL' && flowReport.flowVerdict === 'BEARISH_INSTITUTIONAL')
    ));
    const zoneEdgeBounce = Boolean(zoneReport && (
      (candidateSide === 'BUY' && zoneReport.zoneSignal === 'SUPORTE_TOCA_E_VOLTA_BUY') ||
      (candidateSide === 'SELL' && zoneReport.zoneSignal === 'RESISTENCIA_TOCA_E_VOLTA_SELL')
    ));
    // Proteção anti "faca caindo": não comprar em AUSENCIA_OPORTUNIDADE > 5 pts abaixo da VWAP sem reversão de EMA9 >= EMA21 e MapaFluxo positivo
    const fallingKnifeTrap = vwap > 0 && (
      (candidateSide === 'BUY' && price < vwap - (isWdo ? 5 : 200) && !(ema9 > 0 && ema21 > 0 && ema9 >= ema21 && bmScore >= 10)) ||
      (candidateSide === 'SELL' && price > vwap + (isWdo ? 5 : 200) && !(ema9 > 0 && ema21 > 0 && ema9 <= ema21 && bmScore <= -10))
    );
    const isInstitutionalRangeBounce = !fallingKnifeTrap && !bookMapOpposes && (
      (zoneEdgeBounce && flowAlignedEdge && mlAlignedEdge) ||
      (mlHighConviction && flowAlignedEdge && bookMapStrongMatch)
    );

    // 1. Em lateralidade/chop/ausência de oportunidade: BLOQUEIO RÍGIDO contra mercado travado.
    // Só libera se for Institutional Range Bounce OU (em transição AUSENCIA_OPORTUNIDADE) se houver
    // ignição de tendência de altíssima convicção (Fluxo + MapaFluxo forte AMBOS alinhados + domínio >= 80 pts).
    const strongTrendIgnition = regime === 'AUSENCIA_OPORTUNIDADE'
      && !fallingKnifeTrap
      && !bookMapOpposes
      && flowAlignedEdge
      && Boolean(debate)
      && Math.abs((debate.bullScore || 0) - (debate.bearScore || 0)) >= 55
      && (bookMapStrongMatch || Number(debate.probabilityPct || 0) >= 80);
    if ((regime === 'LATERALIZACAO' || regime === 'COMPRESSAO' || regime === 'MERCADO_IRREGULAR' || regime === 'AUSENCIA_OPORTUNIDADE') && !isInstitutionalRangeBounce && !strongTrendIgnition) {
      return { action: 'WAIT', timingClass: 'SEM_VANTAGEM_ESTATISTICA', reason: `Regime ${regime} bloqueado — proibido operar lateralidade/chop sem borda institucional confirmada.` };
    }
    // 1.5 Contra-tendência: bloqueia se não houver reversão clara com Mapa de Fluxo ou ML forte
    const counterTrend = (candidateSide === 'SELL' && regime === 'TENDENCIA_ALTA') || (candidateSide === 'BUY' && regime === 'TENDENCIA_BAIXA');
    const patNameNow = String((patternRes && patternRes.pattern) || '');
    const isAlignedReversalPattern = Boolean(
      (candidateSide === 'BUY' && /ENGULFING_BULL|HAMMER_BULL|MORNING_STAR_BULL|DOJI_DRAGONFLY_BULL|MARUBOZU_BULL/.test(patNameNow)) ||
      (candidateSide === 'SELL' && /ENGULFING_BEAR|SHOOTING_STAR_BEAR|EVENING_STAR_BEAR|DOJI_GRAVESTONE_BEAR|MARUBOZU_BEAR/.test(patNameNow))
    );
    const minCounterMlProb = (zoneEdgeBounce && isAlignedReversalPattern) ? 35 : 42;
    const mlCounterEdge = Boolean(mlPrediction && mlPrediction.available && (
      (candidateSide === 'BUY' && bP >= minCounterMlProb && bP > sP + 15) ||
      (candidateSide === 'SELL' && sP >= minCounterMlProb && sP > bP + 15)
    ));
    const strongCounterReversal = flowAlignedEdge && !bookMapOpposes && (bookMapStrongMatch || ((zoneEdgeBounce || isAlignedReversalPattern) && mlCounterEdge));
    if (counterTrend && !strongCounterReversal) {
      return { action: 'WAIT', timingClass: 'CONTRA_TENDENCIA_BLOQUEADO', reason: `Entrada ${candidateSide} bloqueada contra regime ${regime} — proibido adivinhar topo/fundo em tendência.` };
    }
    // 1.5b Proteção contra squeeze entre EMA9 e EMA21 em REVERSAO:
    // Se em REVERSAO o preço já rompeu acima da EMA9 com vácuo até a EMA21 (>100 pts WIN / >2.5 pts WDO), não vende no meio do squeeze!
    const squeezeAirPocket = regime === 'REVERSAO' && ema9 > 0 && ema21 > 0 && (
      (candidateSide === 'SELL' && price > ema9 + (isWdo ? 1.0 : 30) && ema21 > price + (isWdo ? 2.5 : 100)) ||
      (candidateSide === 'BUY' && price < ema9 - (isWdo ? 1.0 : 30) && ema21 < price - (isWdo ? 2.5 : 100))
    );
    if (squeezeAirPocket) {
      return {
        action: 'WAIT',
        timingClass: 'SQUEEZE_ENTRE_MEDIAS',
        reason: `Entrada ${candidateSide} vetada em REVERSAO: preço (${price}) rompeu EMA9 (${ema9}) com vácuo até EMA21 (${ema21}) — aguardar EMA21 ou retorno à EMA9.`
      };
    }

    // 2. NUNCA operar contra Mapa de Fluxo fortemente contrário (>= +-30)
    if (bookMapOpposes) {
      return { action: 'WAIT', timingClass: 'FLUXO_BOOKMAP_CONTRARIO', reason: `Mapa de Fluxo contrário (${bookMapFlow.direction}, score ${bookMapFlow.directionalScore}) — entrada evitada.` };
    }
    // 3. Espaço livre é avaliado de forma unificada pelo MarketLocationIntelligence (sem bloqueio duplicado em micro-zonas)
    // 4.5 Proteção Anti-Caixote Lateral (em dia de range estreito <= 18 pts WDO / <= 800 pts WIN, proibido comprar no topo 25% ou vender no fundo 25%!)
    if (barriers && Number(barriers.sessionHigh) > 0 && Number(barriers.sessionLow) > 0) {
      const sRange = Number(barriers.sessionHigh) - Number(barriers.sessionLow);
      const narrowMax = isWdo ? 18.0 : 800;
      if (sRange >= (isWdo ? 5.0 : 200) && sRange <= narrowMax) {
        const topEdge = Number(barriers.sessionHigh) - sRange * 0.25;
        const botEdge = Number(barriers.sessionLow) + sRange * 0.25;
        if (candidateSide === 'BUY' && price >= topEdge) {
          return { action: 'WAIT', timingClass: 'TOPO_DO_CAIXOTE_LATERAL', reason: `Compra bloqueada no topo do caixote do dia (${price} >= ${topEdge.toFixed(1)}, range ${sRange.toFixed(1)} pts).` };
        }
        if (candidateSide === 'SELL' && price <= botEdge) {
          return { action: 'WAIT', timingClass: 'FUNDO_DO_CAIXOTE_LATERAL', reason: `Venda bloqueada no fundo do caixote do dia (${price} <= ${botEdge.toFixed(1)}, range ${sRange.toFixed(1)} pts).` };
        }
      }
    }

    // Esticado APENAS na direção da entrada (comprar muito ACIMA da EMA9 ou vender muito ABAIXO da EMA9;
    // vender acima da EMA9 ou comprar abaixo da EMA9 é retorno à média, NÃO é entrada atrasada!)
    const directionalStretch = ema9 > 0
      ? (candidateSide === 'BUY' ? Math.max(0, price - ema9) : Math.max(0, ema9 - price))
      : 0;
    const maxDistEma9 = Math.max(safeAtr * 1.85, ativo === 'WDO' ? 7.5 : 220);
    if (directionalStretch > maxDistEma9) {
      return { action: 'WAIT', timingClass: 'ENTRADA_ATRASADA', reason: `Preço esticado (${directionalStretch.toFixed(1)} pts na direção de ${candidateSide} da EMA9 > máx ${maxDistEma9.toFixed(1)}) — aguardar pullback.` };
    }
    if (flowReport && flowReport.exhaustion) {
      return { action: 'WAIT', timingClass: 'EXAUSTAO_DETECTADA', reason: `Exaustão/absorção contrária detectada (${flowReport.flowVerdict}).` };
    }

    // 5. Confirmação de Price Action do candle (nunca comprar candle de queda nem vender candle de alta)
    if (flowReport && flowReport.candlePriceAction) {
      const { priceChangePts = 0, upperWickPts = 0, lowerWickPts = 0 } = flowReport.candlePriceAction;
      const minOppBody = isWdo ? 1.5 : 45;
      if (candidateSide === 'BUY' && priceChangePts < -minOppBody && lowerWickPts <= Math.abs(priceChangePts)) {
        return { action: 'WAIT', timingClass: 'CANDLE_CONTRA_DIRECAO', reason: `Candle vendedor (${priceChangePts} pts) sem rejeição inferior — compra bloqueada.` };
      }
      if (candidateSide === 'SELL' && priceChangePts > minOppBody && upperWickPts <= Math.abs(priceChangePts)) {
        return { action: 'WAIT', timingClass: 'CANDLE_CONTRA_DIRECAO', reason: `Candle comprador (+${priceChangePts} pts) sem rejeição superior — venda bloqueada.` };
      }
    }

    // 6. NUNCA operar contra o fluxo institucional — EXCETO em pullback a favor da tendência
    // quando Mapa de Fluxo forte (>= +-25) + ML forte (>= 60%) já confirmam virada no fundo/topo do pullback
    // (pois o PowerMeter 5Min carrega resíduo dos minutos anteriores da correção).
    const pullbackTurnOverride = Boolean(
      mlPrediction && mlPrediction.available && (
        (candidateSide === 'BUY' && regime === 'TENDENCIA_ALTA' && bP >= 60 && bP > sP + 15 && bmScore >= 15) ||
        (candidateSide === 'SELL' && regime === 'TENDENCIA_BAIXA' && sP >= 60 && sP > bP + 15 && bmScore <= -15)
      )
    );
    const opposingFlow = !pullbackTurnOverride && flowReport && (
      (candidateSide === 'BUY' && flowReport.flowVerdict === 'BEARISH_INSTITUTIONAL') ||
      (candidateSide === 'SELL' && flowReport.flowVerdict === 'BULLISH_INSTITUTIONAL')
    );
    if (opposingFlow) {
      return { action: 'WAIT', timingClass: 'FLUXO_CONTRARIO', reason: `Fluxo institucional contrário (${flowReport.flowVerdict}) — entrada vetada.` };
    }
    const alignedFlow = !flowReport || (
      (candidateSide === 'BUY' && flowReport.flowVerdict === 'BULLISH_INSTITUTIONAL') ||
      (candidateSide === 'SELL' && flowReport.flowVerdict === 'BEARISH_INSTITUTIONAL')
    );
    const moderateTrendFlowConfirmed = !opposingFlow && !bookMapOpposes && (
      (candidateSide === 'BUY' && regime === 'TENDENCIA_ALTA' && ((flowReport && flowReport.aggression && Number(flowReport.aggression.buyPct) >= 52) || bmScore >= 8 || zoneEdgeBounce)) ||
      (candidateSide === 'SELL' && regime === 'TENDENCIA_BAIXA' && ((flowReport && flowReport.aggression && Number(flowReport.aggression.buyPct) <= 48) || bmScore <= -8 || zoneEdgeBounce))
    );
    // Pullback/reversão institucional em suporte ou resistência forte + ML alinhado + sem fluxo contrário:
    const trendZoneMlConfirmed = zoneEdgeBounce && !opposingFlow && !bookMapOpposes && Boolean(
      mlPrediction && mlPrediction.available && (
        (candidateSide === 'BUY' && regime === 'TENDENCIA_ALTA' && Number(mlPrediction.buyProb || 0) >= 58 && Number(mlPrediction.buyProb || 0) > Number(mlPrediction.sellProb || 0) + 12) ||
        (candidateSide === 'SELL' && regime === 'TENDENCIA_BAIXA' && Number(mlPrediction.sellProb || 0) >= 58 && Number(mlPrediction.sellProb || 0) > Number(mlPrediction.buyProb || 0) + 12)
      )
    );
    const reversalZoneConfirmed = zoneEdgeBounce && !opposingFlow && !bookMapOpposes && regime === 'REVERSAO' && Boolean(
      mlPrediction && mlPrediction.available && (
        (candidateSide === 'BUY' && Number(mlPrediction.buyProb || 0) >= 42 && Number(mlPrediction.buyProb || 0) > Number(mlPrediction.sellProb || 0) + 15) ||
        (candidateSide === 'SELL' && Number(mlPrediction.sellProb || 0) >= 42 && Number(mlPrediction.sellProb || 0) > Number(mlPrediction.buyProb || 0) + 15)
      )
    );
    if (!alignedFlow && !bookMapStrongMatch && !trendZoneMlConfirmed && !moderateTrendFlowConfirmed && !reversalZoneConfirmed) {
      return { action: 'WAIT', timingClass: 'ENTRADA_ANTECIPADA', reason: 'Direção possível, mas fluxo institucional ainda não confirmou — aguardar confirmação.' };
    }

    if (!bookMapStrongMatch && !colorMatches && distEma9 > safeAtr * 0.6 && !zoneEdgeBounce) {
      return {
        action: 'WAIT',
        timingClass: 'ENTRADA_ATRASADA',
        reason: `Sinal esticado (${distEma9.toFixed(1)} pts da EMA9 > ${(safeAtr * 0.6).toFixed(1)}) sem candle a favor — aguardando pullback na EMA9/linha.`
      };
    }

    const setupType = bookMapStrongMatch
      ? (colorMatches ? 'MAPA_FLUXO_CANDLE_CONFIRMADO' : 'MAPA_FLUXO_DIRECIONAL')
      : (colorMatches
        ? 'CANDLE_COLORIDO_CONFIRMADO'
        : 'PULLBACK_CONFIRMADO');
    return { action: candidateSide, timingClass: 'ENTRADA_CONFIRMADA', setupType, reason: `${setupType} com tendência e fluxo institucional alinhados.` };
  }
}

module.exports = {
  AggressionAI,
  AbsorptionAI,
  LiquidityAI,
  InstitutionalFlowAI,
  EntryTimingAI
};
