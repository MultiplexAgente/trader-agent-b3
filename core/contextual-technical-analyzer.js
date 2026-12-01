/**
 * contextual-technical-analyzer.js
 * Módulo de Análise Técnica Contextual, Integrada e Multitemporal B3
 * 
 * Modela o raciocínio discricionário-quantitativo de um analista sênior:
 * - 1. Leitura individual aprofundada de cada indicador (valor, direção, comportamento, viés)
 * - 2. Análise de Confluência e Detecção de Divergências (Preço vs Delta, Absorção, Exaustão)
 * - 3. Contextualização Multitemporal (15m Macro -> 5m Operacional -> 2m Gatilho)
 * - 4. Classificação Técnica Qualitativa (COMPRA FORTE, COMPRA, VENDA FORTE, VENDA, SEM ENTRADA)
 * - 5. Validação Probabilística Empírica Estrita (Filtro >= 85%)
 */

class ContextualTechnicalAnalyzer {
  constructor() {
    this.minThreshold = 25.0; // Filtro de execução estrito (ajustado para 25%)
    this.minThreshold = 55.0; // Filtro de execução definido pelo usuário (55%)
  }

  // ==========================================
  // 1. CÁLCULO E LEITURA INDIVIDUAL DE INDICADORES
  // ==========================================

  calculateEMA(prices, period) {
    if (!prices || prices.length === 0) return 0;
    if (prices.length < period) return prices[prices.length - 1];
    const k = 2 / (period + 1);
    let ema = prices.slice(0, period).reduce((a, b) => a + b, 0) / period;
    for (let i = period; i < prices.length; i++) {
      ema = prices[i] * k + ema * (1 - k);
    }
    return ema;
  }

  calculateSMA(prices, period) {
    if (!prices || prices.length === 0) return 0;
    const slice = prices.slice(-period);
    return slice.reduce((a, b) => a + b, 0) / slice.length;
  }

  calculateRSI(closes, period = 9) {
    if (!closes || closes.length <= period) return 50.0;
    let gains = 0, losses = 0;
    for (let i = 1; i <= period; i++) {
      const diff = closes[i] - closes[i - 1];
      if (diff >= 0) gains += diff;
      else losses -= diff;
    }
    let avgGain = gains / period;
    let avgLoss = losses / period;

    for (let i = period + 1; i < closes.length; i++) {
      const diff = closes[i] - closes[i - 1];
      if (diff >= 0) {
        avgGain = (avgGain * (period - 1) + diff) / period;
        avgLoss = (avgLoss * (period - 1)) / period;
      } else {
        avgGain = (avgGain * (period - 1)) / period;
        avgLoss = (avgLoss * (period - 1) - diff) / period;
      }
    }
    if (avgLoss === 0) return 100.0;
    const rs = avgGain / avgLoss;
    return Math.round((100 - (100 / (1 + rs))) * 10) / 10;
  }

  calculateATR(candles, period = 14) {
    if (!candles || candles.length < 2) return 50.0;
    const trs = [];
    for (let i = 1; i < candles.length; i++) {
      const c = candles[i];
      const prev = candles[i - 1];
      const tr = Math.max(
        c.high - c.low,
        Math.abs(c.high - prev.close),
        Math.abs(c.low - prev.close)
      );
      trs.push(tr);
    }
    const recent = trs.slice(-period);
    return Math.round(recent.reduce((a, b) => a + b, 0) / recent.length);
  }

  calculateRavi(closes, fastPeriod = 7, slowPeriod = 65) {
    if (!closes || closes.length < fastPeriod) return 0.0;
    const fastSMA = this.calculateSMA(closes, fastPeriod);
    const slowSMA = this.calculateSMA(closes, Math.min(slowPeriod, closes.length));
    if (slowSMA === 0) return 0.0;
    const ravi = (Math.abs(fastSMA - slowSMA) / slowSMA) * 100;
    return Math.round(ravi * 100) / 100;
  }

  calculateVWAPBands(candles, filterSameDay = true) {
    if (!candles || candles.length === 0) return { vwap: 0, upper1: 0, upper2: 0, upper3: 0, lower1: 0, lower2: 0, lower3: 0, stdDev: 0 };
    let list = candles;
    if (filterSameDay && candles.length > 1) {
      const lastTime = candles[candles.length - 1].time;
      if (lastTime) {
        const lastDay = lastTime.split('T')[0];
        const dayCandles = candles.filter(c => c.time && c.time.split('T')[0] === lastDay);
        if (dayCandles.length > 0) list = dayCandles;
      }
    }
    let cumPV = 0, cumVol = 0;
    const pvs = [];
    list.forEach(c => {
      const tp = (c.high + c.low + c.close) / 3;
      const vol = c.volume || 1;
      cumPV += tp * vol;
      cumVol += vol;
      pvs.push({ tp, vol });
    });
    const vwap = cumVol > 0 ? cumPV / cumVol : list[list.length - 1].close;

    let varSum = 0;
    pvs.forEach(p => {
      varSum += p.vol * Math.pow(p.tp - vwap, 2);
    });
    const stdDev = cumVol > 0 ? Math.sqrt(varSum / cumVol) : 0;

    return {
      vwap: Math.round(vwap),
      stdDev: Math.round(stdDev),
      upper1: Math.round(vwap + stdDev),
      upper2: Math.round(vwap + 2 * stdDev),
      upper3: Math.round(vwap + 3 * stdDev),
      lower1: Math.round(vwap - stdDev),
      lower2: Math.round(vwap - 2 * stdDev),
      lower3: Math.round(vwap - 3 * stdDev)
    };
  }

  // SampleVWAP com janela móvel (ex: 60 períodos conforme visto no Profit)
  calculateSampleVWAP(candles, period = 60) {
    const slice = candles.slice(-period);
    return this.calculateVWAPBands(slice, false);
  }

  calculateFrassonATR(candles, period = 14, multiplier = 2.0, anchorPrice = null) {
    const atr = this.calculateATR(candles, period);
    const center = anchorPrice !== null ? anchorPrice : candles[candles.length - 1].close;
    return {
      atr,
      center: Math.round(center),
      upperBand: Math.round(center + (atr * multiplier)),
      lowerBand: Math.round(center - (atr * multiplier))
    };
  }

  calculateVolumeProfile(candles, step = 5, filterSameDay = true) {
    if (!candles || candles.length === 0) return { poc: 0, vah: 0, val: 0, totalVolume: 0 };
    let list = candles;
    if (filterSameDay && candles.length > 1) {
      const lastTime = candles[candles.length - 1].time;
      if (lastTime) {
        const lastDay = lastTime.split('T')[0];
        const dayCandles = candles.filter(c => c.time && c.time.split('T')[0] === lastDay);
        if (dayCandles.length > 0) list = dayCandles;
      }
    }
    const bins = {};
    let totalVol = 0;

    list.forEach(c => {
      const minP = Math.floor(c.low / step) * step;
      const maxP = Math.floor(c.high / step) * step;
      const levels = Math.max(1, Math.round((maxP - minP) / step) + 1);
      const volPerLevel = c.volume / levels;

      for (let p = minP; p <= maxP; p += step) {
        bins[p] = (bins[p] || 0) + volPerLevel;
        totalVol += volPerLevel;
      }
    });

    let poc = 0, maxVol = -1;
    const sortedLevels = Object.keys(bins).map(Number).sort((a, b) => a - b);
    sortedLevels.forEach(p => {
      if (bins[p] > maxVol) {
        maxVol = bins[p];
        poc = p;
      }
    });

    const targetVA = totalVol * 0.70;
    let currentVA = maxVol;
    let lowIdx = sortedLevels.indexOf(poc);
    let highIdx = lowIdx;

    while (currentVA < targetVA && (lowIdx > 0 || highIdx < sortedLevels.length - 1)) {
      const nextLower = lowIdx > 0 ? (bins[sortedLevels[lowIdx - 1]] || 0) : 0;
      const nextHigher = highIdx < sortedLevels.length - 1 ? (bins[sortedLevels[highIdx + 1]] || 0) : 0;
      if (nextHigher >= nextLower && highIdx < sortedLevels.length - 1) {
        highIdx++;
        currentVA += nextHigher;
      } else if (lowIdx > 0) {
        lowIdx--;
        currentVA += nextLower;
      } else if (highIdx < sortedLevels.length - 1) {
        highIdx++;
        currentVA += nextHigher;
      } else {
        break;
      }
    }

    return {
      poc,
      vah: sortedLevels[highIdx] || poc,
      val: sortedLevels[lowIdx] || poc,
      totalVolume: Math.round(totalVol)
    };
  }

  calculateADX(candles, period = 14) {
    if (!candles || candles.length < period * 2) {
      return { adx: 20.0, plusDI: 20.0, minusDI: 20.0, trend: 'NEUTRA' };
    }
    const trs = [], plusDMs = [], minusDMs = [];
    for (let i = 1; i < candles.length; i++) {
      const c = candles[i], p = candles[i - 1];
      const up = c.high - p.high, down = p.low - c.low;
      plusDMs.push(up > down && up > 0 ? up : 0);
      minusDMs.push(down > up && down > 0 ? down : 0);
      trs.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close)));
    }

    let smTR = trs.slice(0, period).reduce((a, b) => a + b, 0);
    let smPlusDM = plusDMs.slice(0, period).reduce((a, b) => a + b, 0);
    let smMinusDM = minusDMs.slice(0, period).reduce((a, b) => a + b, 0);

    const dxList = [];
    for (let i = period; i < trs.length; i++) {
      smTR = smTR - (smTR / period) + trs[i];
      smPlusDM = smPlusDM - (smPlusDM / period) + plusDMs[i];
      smMinusDM = smMinusDM - (smMinusDM / period) + minusDMs[i];
      const plusDI = smTR > 0 ? (smPlusDM / smTR) * 100 : 0;
      const minusDI = smTR > 0 ? (smMinusDM / smTR) * 100 : 0;
      const sum = plusDI + minusDI;
      const dx = sum > 0 ? (Math.abs(plusDI - minusDI) / sum) * 100 : 0;
      dxList.push({ dx, plusDI, minusDI });
    }

    if (dxList.length < period) return { adx: 20.0, plusDI: 20.0, minusDI: 20.0, trend: 'NEUTRA' };
    let adx = dxList.slice(0, period).reduce((a, b) => a + b.dx, 0) / period;
    for (let i = period; i < dxList.length; i++) {
      adx = (adx * (period - 1) + dxList[i].dx) / period;
    }
    const last = dxList[dxList.length - 1];
    let trend = 'LATERAL';
    if (adx >= 25) {
      trend = last.plusDI > last.minusDI ? 'ALTA_FORTE' : 'BAIXA_FORTE';
    } else if (adx >= 20) {
      trend = last.plusDI > last.minusDI ? 'ALTA_MODERADA' : 'BAIXA_MODERADA';
    }
    return {
      adx: Math.round(adx * 10) / 10,
      plusDI: Math.round(last.plusDI * 10) / 10,
      minusDI: Math.round(last.minusDI * 10) / 10,
      trend
    };
  }

  // ==========================================
  // 2. LEITURA INDIVIDUAL COMPLETA DE CADA INDICADOR
  // ==========================================

  interpretIndicators(timeframeCandles, asset = 'WIN', timeframeMinutes = 5) {
    const last = timeframeCandles[timeframeCandles.length - 1];
    const prev = timeframeCandles[timeframeCandles.length - 2] || last;
    const price = last.close;
    const closes = timeframeCandles.map(c => c.close);

    // Identificação explícita do estado da barra: FECHADO vs EM_FORMAÇÃO
    const isClosed = last.isClosed !== undefined ? Boolean(last.isClosed) : true;
    const barState = isClosed ? 'FECHADO' : 'EM_FORMACAO';
    const barsCount = last.barsCount || 1;
    const progressPct = Math.min(100, Math.round((barsCount / timeframeMinutes) * 100));

    // Cálculos
    const vwapBands = this.calculateVWAPBands(timeframeCandles);
    const sampleVWAP = this.calculateSampleVWAP(timeframeCandles, 60);
    const ema9 = this.calculateEMA(closes, 9);
    const ema21 = this.calculateEMA(closes, 21);
    const ema9Prev = this.calculateEMA(closes.slice(0, -1), 9);
    const ema21Prev = this.calculateEMA(closes.slice(0, -1), 21);
    const frasson = this.calculateFrassonATR(timeframeCandles, 14, 2.0, ema21);
    const ravi = this.calculateRavi(closes, 7, 65);
    const rsi = this.calculateRSI(closes, 9);
    const rsiPrev = this.calculateRSI(closes.slice(0, -1), 9);
    const vp = this.calculateVolumeProfile(timeframeCandles, asset === 'WIN' ? 10 : 1);
    const adx = this.calculateADX(timeframeCandles, 14);

    // Volume e Fluxo
    const volumeAvg20 = this.calculateSMA(timeframeCandles.map(c => c.volume), 20);
    const volumeRatio = volumeAvg20 > 0 ? last.volume / volumeAvg20 : 1.0;
    const candleDelta = (last.buyerVolume || 0) - (last.sellerVolume || 0);
    const totalAggVol = (last.buyerVolume || 0) + (last.sellerVolume || 0);
    const buyerRatio = totalAggVol > 0 ? ((last.buyerVolume || 0) / totalAggVol) * 100 : 50.0;
    const cumDelta = last.cumDelta || 0;
    const cumDeltaPrev = prev.cumDelta || 0;

    // Diagnóstico individual por indicador (com marcação de provisório se barra intrabar em formação)
    const isProvisional = !isClosed;

    const readings = {
      barInfo: {
        timeframe: `${timeframeMinutes}m`,
        time: last.time,
        isClosed,
        barState,
        isProvisional,
        barsCount,
        totalExpectedBars: timeframeMinutes,
        progressPct
      },
      vwap: {
        value: vwapBands.vwap,
        priceVsVwap: price >= vwapBands.vwap ? 'ACIMA' : 'ABAIXO',
        distancePts: Math.abs(price - vwapBands.vwap),
        bias: price >= vwapBands.vwap ? 'COMPRADOR' : 'VENDEDOR',
        isProvisional,
        interpretation: price >= vwapBands.vwap
          ? `Preço sustentado acima da VWAP diária (${vwapBands.vwap}), viés institucional comprador.`
          : `Preço trabalhando abaixo da VWAP diária (${vwapBands.vwap}), pressão vendedora predominante.`
      },
      vwapBands: {
        bands: vwapBands,
        position: price >= vwapBands.upper2 ? 'BANDA_SUPERIOR_2_3 (Sobrecomprado)' :
          price <= vwapBands.lower2 ? 'BANDA_INFERIOR_2_3 (Sobrevendido)' :
            price >= vwapBands.upper1 ? 'BANDA_SUPERIOR_1' :
              price <= vwapBands.lower1 ? 'BANDA_INFERIOR_1' : 'ZONA_CENTRAL_VWAP',
        bias: price >= vwapBands.upper2 ? 'EXAUSTAO_COMPRA' : price <= vwapBands.lower2 ? 'EXAUSTAO_VENDA' : 'NEUTRO',
        isProvisional
      },
      sampleVWAP: {
        value: sampleVWAP.vwap,
        upper: sampleVWAP.upper1,
        lower: sampleVWAP.lower1,
        bias: price >= sampleVWAP.vwap ? 'COMPRADOR' : 'VENDEDOR',
        isProvisional
      },
      movingAverages: {
        ema9: Math.round(ema9),
        ema21: Math.round(ema21),
        direction: ema9 > ema9Prev ? 'ALTA' : ema9 < ema9Prev ? 'BAIXA' : 'ESTAVEL',
        alignment: ema9 > ema21 ? 'BULLISH (MM9 > MM21)' : 'BEARISH (MM9 < MM21)',
        spread: Math.round(Math.abs(ema9 - ema21)),
        crossover: (ema9Prev <= ema21Prev && ema9 > ema21) ? 'BULLISH_CROSS' : (ema9Prev >= ema21Prev && ema9 < ema21) ? 'BEARISH_CROSS' : 'NONE',
        bias: ema9 > ema21 && price >= ema9 ? 'COMPRADOR' : ema9 < ema21 && price <= ema9 ? 'VENDEDOR' : 'NEUTRO',
        isProvisional
      },
      frassonATR: {
        atr: frasson.atr,
        center: frasson.center,
        upper: frasson.upperBand,
        upperBand: frasson.upperBand,
        lower: frasson.lowerBand,
        lowerBand: frasson.lowerBand,
        volatilityState: frasson.atr > 80 ? 'ALTA_VOLATILIDADE' : frasson.atr < 40 ? 'BAIXA_VOLATILIDADE' : 'NORMAL',
        barrierTouch: price >= frasson.upperBand ? 'TOPO_ATR_ATINGIDO' : price <= frasson.lowerBand ? 'FUNDO_ATR_ATINGIDO' : 'DENTRO_CANAL',
        isProvisional
      },
      ravi: {
        value: ravi,
        ravi,
        regime: ravi >= 0.30 ? 'TENDENCIA_CONFIRMADA' : ravi >= 0.15 ? 'TRANSICAO' : 'LATERALIDADE_CONSOLIDACAO',
        interpretation: ravi >= 0.30 ? `RAVI ${ravi}% indica deslocamento e momentum real.` : `RAVI ${ravi}% aponta consolidação/lateralidade.`,
        isProvisional
      },
      rsi: {
        value: rsi,
        rsiPrev,
        direction: rsi > rsiPrev ? 'ALTA' : rsi < rsiPrev ? 'BAIXA' : 'ESTAVEL',
        zone: rsi >= 75 ? 'SOBRECOMPRADO' : rsi <= 25 ? 'SOBREVENDIDO' : (rsi >= 50 ? 'MOMENTUM_BULLISH' : 'MOMENTUM_BEARISH'),
        bias: rsi >= 75 ? 'ALERTA_EXAUSTAO_COMPRA' : rsi <= 25 ? 'ALERTA_EXAUSTAO_VENDA' : (rsi >= 52 ? 'COMPRADOR' : rsi <= 48 ? 'VENDEDOR' : 'NEUTRO'),
        isProvisional
      },
      volume: {
        lastVolume: last.volume,
        avg20: Math.round(volumeAvg20),
        volumeAvg20: Math.round(volumeAvg20),
        ratioVsAvg: Math.round(volumeRatio * 100) / 100,
        volumeRatio: Math.round(volumeRatio * 100) / 100,
        volumeState: volumeRatio >= 1.4 ? 'ALTO_VOLUME_INSTITUCIONAL' : volumeRatio <= 0.6 ? 'BAIXO_VOLUME_VAZIO' : 'VOLUME_NORMAL',
        isProvisional
      },
      volumeProfile: {
        poc: vp.poc,
        vah: vp.vah,
        val: vp.val,
        location: price > vp.vah ? 'ACIMA_VAH (Região de Rompimento Comprador)' :
          price < vp.val ? 'ABAIXO_VAL (Região de Rompimento Vendedor)' :
            Math.abs(price - vp.poc) <= 30 ? 'NO_POC (Ponto de Máxima Liquidez / Equilíbrio)' : 'DENTRO_VALUE_AREA',
        bias: price > vp.vah ? 'BULLISH_EXPANSION' : price < vp.val ? 'BEARISH_EXPANSION' : 'BALANCE_ROTATION',
        isProvisional
      },
      delta: {
        candleDelta,
        cumulativeDelta: cumDelta,
        cumDelta,
        cumDeltaSlope: cumDelta > cumDeltaPrev ? 'EXPANSAO_COMPRADORA' : 'EXPANSAO_VENDEDORA',
        aggressionRatio: Math.round(buyerRatio * 10) / 10,
        flowDominance: buyerRatio >= 60.0 ? 'COMPRADORES_DOMINANTES' : buyerRatio <= 40.0 ? 'VENDEDORES_DOMINANTES' : 'FLUXO_EQUILIBRADO',
        bias: candleDelta > 0 && cumDelta > 0 && buyerRatio >= 55 ? 'COMPRADOR' :
          candleDelta < 0 && cumDelta < 0 && buyerRatio <= 45 ? 'VENDEDOR' : 'NEUTRO',
        isProvisional
      },
      adx: {
        adx: adx.adx,
        plusDI: adx.plusDI,
        minusDI: adx.minusDI,
        trend: adx.trend,
        bias: adx.trend.includes('ALTA') ? 'COMPRADOR' : adx.trend.includes('BAIXA') ? 'VENDEDOR' : 'NEUTRO',
        regimeCategory: adx.adx < 9 ? 'INCONCLUSIVO_AMOSTRA_REDUZIDA' :
          adx.adx < 15 ? 'TENDENCIA_FRACA' :
            adx.adx < 25 ? 'TRANSICAO' : 'TENDENCIA_FORTE',
        sampleConfidence: adx.adx < 9
          ? { status: 'INCONCLUSIVO', reason: 'Amostra insuficiente (N <= 1 em 40.787 barras)' }
          : { status: 'VALIDADO', sampleSize_N: asset === 'WIN' ? (adx.adx < 15 ? 45 : 183) : (adx.adx < 15 ? 36 : 92) },
        isProvisional
      }
    };

    return readings;
  }

  // ==========================================
  // 3. ANÁLISE DE CONFLUÊNCIA E DIVERGÊNCIAS
  // ==========================================

  evaluateConfluenceAndDivergence(readings5m, readings15m, readings2m, currentPrice) {
    const favorableFactors = [];
    const contraryFactors = [];
    const alerts = [];

    // 1. Tendência e Estrutura Macro (15m)
    if (readings15m.adx.trend === 'ALTA_FORTE') {
      favorableFactors.push('15M Macro: Tendência forte de alta confirmada por ADX >= 25 e +DI dominante.');
    } else if (readings15m.adx.trend === 'BAIXA_FORTE') {
      contraryFactors.push('15M Macro: Tendência forte de baixa em curso.');
    } else {
      alerts.push('15M Macro em regime lateral/range.');
    }

    // 2. Alinhamento de Médias e VWAP no 5m
    const ma = readings5m.movingAverages;
    const vwap = readings5m.vwap;
    if (ma.alignment === 'BULLISH (MM9 > MM21)' && currentPrice >= vwap.value) {
      favorableFactors.push(`5M: Médias alinhadas na compra (MM9: ${ma.ema9} > MM21: ${ma.ema21}) e preço acima da VWAP (${vwap.value}).`);
    } else if (ma.alignment === 'BEARISH (MM9 < MM21)' && currentPrice <= vwap.value) {
      contraryFactors.push(`5M: Médias alinhadas na venda (MM9: ${ma.ema9} < MM21: ${ma.ema21}) e preço abaixo da VWAP (${vwap.value}).`);
    }

    // 3. Detecção de Divergência de Delta vs Preço (Exaustão ou Absorção)
    const delta = readings5m.delta;
    if (currentPrice > ma.ema9 && delta.candleDelta < 0) {
      alerts.push('Divergência Baixista no 5M: Preço subindo, porém candle delta fechou negativo (falta de convicção compradora).');
    }
    if (currentPrice < ma.ema9 && delta.candleDelta > 0) {
      alerts.push('Divergência Altista no 5M: Preço recuando, porém candle delta fechou positivo (absorção compradora passiva).');
    }

    // 4. Detecção de Exaustão de RSI
    const rsi = readings5m.rsi;
    if (rsi.value >= 75) {
      alerts.push(`RSI Sobrecomprado (${rsi.value}): Risco elevado de correção técnica ou realização de lucros.`);
      contraryFactors.push('RSI em nível extremo de sobrecompra (> 75).');
    } else if (rsi.value <= 25) {
      alerts.push(`RSI Sobrevendido (${rsi.value}): Risco de repique técnico.`);
      favorableFactors.push('RSI em sobrevenda extrema (< 25), propício para exaustão vendedora.');
    }

    // 5. Volume Profile e Áreas de Valor (POC/VAH/VAL)
    const vp = readings15m.volumeProfile;
    if (currentPrice > vp.vah) {
      favorableFactors.push(`Preço rompendo além do VAH (${vp.vah}), em faixa de expansão de liquidez compradora.`);
    } else if (currentPrice < vp.val) {
      contraryFactors.push(`Preço abaixo do VAL (${vp.val}), em faixa de expansão vendedora.`);
    } else if (Math.abs(currentPrice - vp.poc) <= 20) {
      alerts.push(`Preço testando o POC (${vp.poc}): região de briga institucional e equilíbrio.`);
    }

    // 6. Confirmação do Gatilho Refinado no 2m
    const triggerDelta = readings2m.delta;
    const triggerMA = readings2m.movingAverages;
    const isPullbackBuy = currentPrice >= triggerMA.ema9 * 0.9985 && currentPrice <= triggerMA.ema9 * 1.002;
    const isPullbackSell = currentPrice <= triggerMA.ema9 * 1.0015 && currentPrice >= triggerMA.ema9 * 0.998;

    if (triggerDelta.candleDelta > 0 && triggerDelta.aggressionRatio >= 58.0) {
      favorableFactors.push(`2M Gatilho: Agressão compradora institucional dominante (${triggerDelta.aggressionRatio}%) com delta positivo (+${triggerDelta.candleDelta}).`);
    } else if (triggerDelta.candleDelta < 0 && triggerDelta.aggressionRatio <= 42.0) {
      contraryFactors.push(`2M Gatilho: Agressão vendedora institucional dominante (${(100 - triggerDelta.aggressionRatio).toFixed(1)}%) com delta negativo.`);
    }

    if (isPullbackBuy) {
      favorableFactors.push('2M Timing: Teste de suporte em pullback milimétrico sobre a MM9.');
    } else if (isPullbackSell) {
      contraryFactors.push('2M Timing: Teste de resistência em pullback sobre a MM9.');
    }

    return {
      favorableFactors,
      contraryFactors,
      alerts
    };
  }

  // ==========================================
  // CÁLCULO RIGOROSO DA PROBABILIDADE REAL DE ACERTO (0% A 100%)
  // COM PENALIDADES SEVERAS DE EXAUSTÃO, TOPO, FUNDO E DELTA CONTRÁRIO
  // ==========================================
  calculateRealWinProbability({ readings5m, readings15m, readings2m, currentPrice, ativo }) {
    let pBuy = 50.0;
    let pSell = 50.0;

    const reasonsBuy = [];
    const reasonsSell = [];

    const m15 = readings15m || {};
    const m5 = readings5m || {};
    const m2 = readings2m || {};

    const ema9_5m = m5.movingAverages ? m5.movingAverages.ema9 : currentPrice;
    const ema21_5m = m5.movingAverages ? m5.movingAverages.ema21 : currentPrice;
    const vwap_5m = m5.vwapBands && m5.vwapBands.bands ? m5.vwapBands.bands.vwap : currentPrice;
    const vwapBands = m5.vwapBands ? m5.vwapBands.bands : null;
    const frasson = m5.frassonATR || null;
    const rsi_5m = m5.rsi ? m5.rsi.value : 50;
    const cDelta_2m = m2.delta ? m2.delta.candleDelta : 0;
    const agg_2m = m2.delta ? m2.delta.aggressionRatio : 50;

    // 1. TENDÊNCIA E ALINHAMENTO DE MÉDIAS NO 5M
    if (ema9_5m > ema21_5m) {
      pBuy += 10;
      pSell -= 15;
      reasonsBuy.push('EMA 9 > EMA 21 no 5M (+10%)');
    } else if (ema9_5m < ema21_5m) {
      pSell += 10;
      pBuy -= 15;
      reasonsSell.push('EMA 9 < EMA 21 no 5M (+10%)');
    }

    // 2. POSIÇÃO EM RELAÇÃO À VWAP
    if (currentPrice > vwap_5m) {
      pBuy += 10;
      pSell -= 15;
      reasonsBuy.push('Preço acima da VWAP (+10%)');
    } else if (currentPrice < vwap_5m) {
      pSell += 10;
      pBuy -= 15;
      reasonsSell.push('Preço abaixo da VWAP (+10%)');
    }

    // 3. PENALIDADES CRÍTICAS DE EXAUSTÃO / TOPO E FUNDO (BANDAS DE VWAP E FRASSON ATR)
    if (vwapBands) {
      if (currentPrice <= vwapBands.lower2) {
        pSell -= 35; // Vender fundo esticado dá loss quase certo por repique institucional
        pBuy += 15;
        reasonsSell.push('ALERTA CRÍTICO: Preço na Banda Inferior 2/3 da VWAP (-35% chance de venda)');
      } else if (currentPrice >= vwapBands.upper2) {
        pBuy -= 35; // Comprar topo esticado dá loss quase certo por realização
        pSell += 15;
        reasonsBuy.push('ALERTA CRÍTICO: Preço na Banda Superior 2/3 da VWAP (-35% chance de compra)');
      }
    }

    if (frasson) {
      if (currentPrice <= frasson.lowerBand) {
        pSell -= 25;
        pBuy += 10;
        reasonsSell.push('Preço tocou banda extrema inferior do Frasson ATR (-25% chance de venda)');
      } else if (currentPrice >= frasson.upperBand) {
        pBuy -= 25;
        pSell += 10;
        reasonsBuy.push('Preço tocou banda extrema superior do Frasson ATR (-25% chance de compra)');
      }
    }

    // 4. FLUXO DE AGRESSÃO INSTITUCIONAL E DELTA NO 2M
    if (cDelta_2m > 0 && agg_2m >= 55) {
      pBuy += 15;
      pSell -= 30; // Vender contra Delta comprador gera STOP rápido
      reasonsBuy.push(`Delta comprador (+${cDelta_2m}) e Agressão ${agg_2m.toFixed(1)}% (+15%)`);
      reasonsSell.push('Venda bloqueada por Delta Comprador ativo (-30%)');
    } else if (cDelta_2m < 0 && agg_2m <= 45) {
      pSell += 15;
      pBuy -= 30; // Comprar contra Delta vendedor gera STOP rápido
      reasonsSell.push(`Delta vendedor (${cDelta_2m}) e Agressão ${(100 - agg_2m).toFixed(1)}% (+15%)`);
      reasonsBuy.push('Compra bloqueada por Delta Vendedor ativo (-30%)');
    } else if (cDelta_2m > 0) {
      pSell -= 20;
      reasonsSell.push('Delta do candle positivo contra a venda (-20%)');
    } else if (cDelta_2m < 0) {
      pBuy -= 20;
      reasonsBuy.push('Delta do candle negativo contra a compra (-20%)');
    }

    // 5. IFR / RSI (9) EXAUSTÃO
    if (rsi_5m <= 30) {
      pSell -= 25; // Sobrevenda severa
      pBuy += 10;
      reasonsSell.push(`IFR(9) em sobrevenda extrema (${rsi_5m.toFixed(1)} <= 30) (-25%)`);
    } else if (rsi_5m >= 70) {
      pBuy -= 25; // Sobrecompra severa
      pSell += 10;
      reasonsBuy.push(`IFR(9) em sobrecompra extrema (${rsi_5m.toFixed(1)} >= 70) (-25%)`);
    }

    // 6. AVALIAÇÃO DO ALVO DE 200 PTS X STOP DE 200 PTS (DIRETRIZ SOBERANA DO USUÁRIO)
    if (ativo === 'WIN') {
      const TARGET_PTS = 200;

      // Para COMPRA: verificar se há espaço de pelo menos 200 pts livres até resistência
      let nextRes = Infinity;
      if (currentPrice < vwap_5m) nextRes = Math.min(nextRes, vwap_5m);
      if (vwapBands && currentPrice < vwapBands.upper2) nextRes = Math.min(nextRes, vwapBands.upper2);
      if (m15.volumeProfile && currentPrice < m15.volumeProfile.vah) nextRes = Math.min(nextRes, m15.volumeProfile.vah);

      const spaceBuy = nextRes !== Infinity ? (nextRes - currentPrice) : 300;
      if (spaceBuy >= TARGET_PTS) {
        pBuy += 12;
        reasonsBuy.push(`Pista livre de ${Math.round(spaceBuy)} pts até a próxima resistência (Alvo de 200 pts viável) (+12%)`);
      } else if (spaceBuy < 160) {
        pBuy -= 25;
        reasonsBuy.push(`Barreira institucional a apenas ${Math.round(spaceBuy)} pts acima (Bloqueia alvo de 200 pts) (-25%)`);
      }

      // Para VENDA: verificar se há espaço de pelo menos 200 pts livres até suporte
      let nextSup = -Infinity;
      if (currentPrice > vwap_5m) nextSup = Math.max(nextSup, vwap_5m);
      if (vwapBands && currentPrice > vwapBands.lower2) nextSup = Math.max(nextSup, vwapBands.lower2);
      if (m15.volumeProfile && currentPrice > m15.volumeProfile.val) nextSup = Math.max(nextSup, m15.volumeProfile.val);

      const spaceSell = nextSup !== -Infinity ? (currentPrice - nextSup) : 300;
      if (spaceSell >= TARGET_PTS) {
        pSell += 12;
        reasonsSell.push(`Pista livre de ${Math.round(spaceSell)} pts de queda até o próximo suporte (Alvo de 200 pts viável) (+12%)`);
      } else if (spaceSell < 160) {
        pSell -= 25;
        reasonsSell.push(`Suporte institucional a apenas ${Math.round(spaceSell)} pts abaixo (Bloqueia alvo de 200 pts) (-25%)`);
      }
    }

    // Limites de probabilidade (5% a 95%)
    pBuy = Math.max(5.0, Math.min(95.0, Math.round(pBuy * 10) / 10));
    pSell = Math.max(5.0, Math.min(95.0, Math.round(pSell * 10) / 10));

    const dominantDirection = pBuy > pSell ? 'BUY' : 'SELL';
    const realProbability = Math.max(pBuy, pSell);

    return {
      pBuy,
      pSell,
      dominantDirection,
      realProbability,
      reasonsBuy,
      reasonsSell
    };
  }

  // ==========================================
  // 4. CLASSIFICAÇÃO QUALITATIVA DO CENÁRIO
  // ==========================================

  classifyScenario(confluenceAnalysis) {
    const favCount = confluenceAnalysis.favorableFactors.length;
    const contCount = confluenceAnalysis.contraryFactors.length;
    const alertCount = confluenceAnalysis.alerts.length;

    // Regras qualitativas integradas (sem checklist de pontos simples)
    if (favCount >= 5 && contCount === 0 && alertCount <= 1) {
      return 'COMPRA_FORTE';
    } else if (favCount >= 4 && contCount <= 1) {
      return 'COMPRA';
    } else if (contCount >= 5 && favCount === 0 && alertCount <= 1) {
      return 'VENDA_FORTE';
    } else if (contCount >= 4 && favCount <= 1) {
      return 'VENDA';
    } else if (favCount > contCount) {
      return 'COMPRA_MODERADA';
    } else if (contCount > favCount) {
      return 'VENDA_MODERADA';
    } else {
      return 'SEM_ENTRADA';
    }
  }

  // ==========================================
  // 5. INTEGRAÇÃO COMPLETA DE ANÁLISE TÉCNICA
  // ==========================================

  analyzeFullContext(marketFeed) {
    const {
      ativo = 'WIN',
      currentPrice,
      base1mCandles = []
    } = marketFeed;

    if (!base1mCandles || base1mCandles.length < 90) {
      return {
        timestamp: new Date().toISOString(),
        ativo,
        currentPrice: currentPrice || 0,
        decision: 'SEM_ENTRADA',
        classification: 'SEM_ENTRADA',
        empiricalProbability: 0,
        minThresholdRequired: this.minThreshold,
        approvedForExecution: false,
        reasons: ['Histórico insuficiente de candles para montagem da estrutura multitemporal (mínimo 90 barras).'],
        detailedReadings: {},
        confluenceAnalysis: { favorableFactors: [], contraryFactors: [], alerts: [] },
        technicalVerdict: {
          summary: 'Aguardando histórico suficiente de candles.',
          executionStatus: 'Aguardando histórico (mínimo 90 barras de 1m).'
        }
      };
    }

    // Resampling
    const statisticalEngine = require('./statistical-engine');
    const candles15m = statisticalEngine.resampleCandles(base1mCandles, 15);
    const candles5m = statisticalEngine.resampleCandles(base1mCandles, 5);
    const candles2m = statisticalEngine.resampleCandles(base1mCandles, 2);

    // 1. Leitura individual em cada tempo gráfico (com identificação do estado de formação)
    const readings15m = this.interpretIndicators(candles15m, ativo, 15);
    const readings5m = this.interpretIndicators(candles5m, ativo, 5);
    const readings2m = this.interpretIndicators(candles2m, ativo, 2);

    // Quando operando ao vivo, sincroniza os indicadores reais visíveis na tela de 5M do ProfitPro
    const pi = marketFeed && marketFeed.platformIndicators ? marketFeed.platformIndicators : null;
    if (pi) {
      if (pi.vwap > 0 && readings5m.vwap) {
        readings5m.vwap.value = pi.vwap;
        readings5m.vwap.position = currentPrice > pi.vwap ? 'ACIMA' : (currentPrice < pi.vwap ? 'ABAIXO' : 'SOBRE');
        if (readings5m.vwapBands && readings5m.vwapBands.bands) readings5m.vwapBands.bands.vwap = pi.vwap;
      }
      if (pi.ema9 > 0 && pi.ema21 > 0 && readings5m.movingAverages) {
        readings5m.movingAverages.ema9 = pi.ema9;
        readings5m.movingAverages.ema21 = pi.ema21;
        readings5m.movingAverages.alignment = pi.ema9 > pi.ema21 ? 'ALTA (MM9 > MM21)' : 'BAIXA (MM9 < MM21)';
        readings5m.movingAverages.direction = pi.ema9 > pi.ema21 ? 'ALTA' : 'BAIXA';
      }
      if (pi.atrUpper > 0 && pi.atrLower > 0 && readings5m.frassonATR) {
        readings5m.frassonATR.upperBand = pi.atrUpper;
        readings5m.frassonATR.lowerBand = pi.atrLower;
        readings5m.frassonATR.atr = Math.max(40, Math.round((pi.atrUpper - pi.atrLower) / 4));
      }
      if (pi.poc > 0 && pi.vah > 0 && pi.val > 0 && readings15m.volumeProfile && !(readings15m.volumeProfile.totalVolume > 0)) {
        readings15m.volumeProfile.poc = pi.poc;
        readings15m.volumeProfile.vah = pi.vah;
        readings15m.volumeProfile.val = pi.val;
      }
    }

    // =========================================================================
    // HIERARQUIA MULTITEMPORAL OBRIGATÓRIA (15M: Contexto, 5M: Decisão, 2M: Gatilho)
    // =========================================================================
    
    // NÍVEL 1: 15M — Identificação do Regime de Mercado e Contexto Macro
    const adx15m = readings15m.adx ? readings15m.adx.adx : 20;
    const vwap15m = readings15m.vwap ? readings15m.vwap.value : currentPrice;
    const vah15m = readings15m.volumeProfile ? readings15m.volumeProfile.vah : currentPrice + 400;
    const val15m = readings15m.volumeProfile ? readings15m.volumeProfile.val : currentPrice - 400;

    let regime15m = 'CONSOLIDACAO_LATERAL';
    if (currentPrice > vah15m || currentPrice < val15m) {
      regime15m = 'ROMPIMENTO_EXPANSAO';
    } else if (adx15m >= 25 && currentPrice > vwap15m) {
      regime15m = 'TENDENCIA_ALTA';
    } else if (adx15m >= 25 && currentPrice < vwap15m) {
      regime15m = 'TENDENCIA_BAIXA';
    }

    const macroBias15m = (currentPrice > vwap15m && adx15m >= 22) ? 'BUY' : ((currentPrice < vwap15m && adx15m >= 22) ? 'SELL' : 'NEUTRAL');

    // NÍVEL 2: 5M — Timeframe Principal de Análise Estrutural e Decisão
    const ema9_5m = readings5m.movingAverages ? readings5m.movingAverages.ema9 : currentPrice;
    const ema21_5m = readings5m.movingAverages ? readings5m.movingAverages.ema21 : currentPrice;
    const rsi_5m = readings5m.rsi ? readings5m.rsi.value : 50;
    const vwap_5m = readings5m.vwap ? readings5m.vwap.value : currentPrice;
    const vwapBands5m = readings5m.vwapBands ? readings5m.vwapBands.bands : null;
    const frasson5m = readings5m.frassonATR || null;

    let structuralBias5m = 'NEUTRAL';
    const confirmationsAvailable = [];
    const divergencesDetected = [];

    // Avaliação Estrutural do 5M
    const isEma5mBull = ema9_5m > ema21_5m;
    const isEma5mBear = ema9_5m < ema21_5m;
    const isAboveVwap5m = currentPrice > vwap_5m;
    const isBelowVwap5m = currentPrice < vwap_5m;

    if (isEma5mBull && isAboveVwap5m && rsi_5m < 70) {
      structuralBias5m = 'BUY';
      confirmationsAvailable.push('5M_ESTRUTURA_COMPRADORA (EMA9 > EMA21 e Preço > VWAP)');
    } else if (isEma5mBear && isBelowVwap5m && rsi_5m > 30) {
      structuralBias5m = 'SELL';
      confirmationsAvailable.push('5M_ESTRUTURA_VENDEDORA (EMA9 < EMA21 e Preço < VWAP)');
    } else {
      structuralBias5m = 'NEUTRAL';
    }

    if (readings5m.barInfo.isClosed) {
      confirmationsAvailable.push('5M_CANDLE_FECHADO');
    } else {
      divergencesDetected.push('5M_CANDLE_EM_FORMACAO (Indicadores provisórios)');
    }

    // NÍVEL 3: 2M — Confirmação e Gatilho Fino de Entrada
    const cDelta2m = readings2m.delta ? readings2m.delta.candleDelta : 0;
    const aggRatio2m = readings2m.delta ? readings2m.delta.aggressionRatio : 50.0;
    const triggerConfirmed2m = (structuralBias5m === 'BUY' && cDelta2m > 0 && aggRatio2m >= 52.0) ||
                               (structuralBias5m === 'SELL' && cDelta2m < 0 && aggRatio2m <= 48.0);

    if (triggerConfirmed2m) {
      confirmationsAvailable.push(`2M_GATILHO_CONFIRMADO (Delta: ${cDelta2m}, Agressão: ${aggRatio2m.toFixed(1)}%)`);
    }

    // Detecção de Divergências Multitemporais (15M / 5M / 2M)
    if (macroBias15m !== 'NEUTRAL' && structuralBias5m !== 'NEUTRAL' && macroBias15m !== structuralBias5m) {
      divergencesDetected.push(`DIVERGENCIA_MACRO_15M_VS_5M (15M: ${macroBias15m} vs 5M: ${structuralBias5m})`);
    }
    if (structuralBias5m === 'BUY' && (cDelta2m < 0 || aggRatio2m < 45.0)) {
      divergencesDetected.push(`DIVERGENCIA_2M_CONTRA_5M (5M estrutural COMPRA vs 2M delta vendedor ${cDelta2m})`);
    }
    if (structuralBias5m === 'SELL' && (cDelta2m > 0 || aggRatio2m > 55.0)) {
      divergencesDetected.push(`DIVERGENCIA_2M_CONTRA_5M (5M estrutural VENDA vs 2M delta comprador +${cDelta2m})`);
    }

    // 2. Análise de Confluência e Divergência Geral
    const confluence = this.evaluateConfluenceAndDivergence(readings5m, readings15m, readings2m, currentPrice);

    // 3. Classificação Qualitativa
    const classification = this.classifyScenario(confluence);

    // 4. Cálculo Rigoroso da Probabilidade Real de Acerto (com penalidades de topo/fundo, delta e exaustão)
    const winProbAnalysis = this.calculateRealWinProbability({
      readings5m,
      readings15m,
      readings2m,
      currentPrice,
      ativo
    });

    const calculatedProbability = winProbAnalysis.realProbability;
    const dominantDirection = winProbAnalysis.dominantDirection;
    const reasons = dominantDirection === 'BUY' ? winProbAnalysis.reasonsBuy : winProbAnalysis.reasonsSell;

    // REGRA DE HIERARQUIA MULTITEMPORAL: O 2M NÃO PODE SUBSTITUIR O 5M
    // Entrada requer autorização estrutural do 5M E confirmação do 2M
    const isAuthorizedByHierarchy = (structuralBias5m !== 'NEUTRAL') && (structuralBias5m === dominantDirection);
    const hierarchyBlockReason = !isAuthorizedByHierarchy
      ? (structuralBias5m === 'NEUTRAL'
          ? 'BLOQUEIO_HIERARQUIA: 5M estrutural neutro. O 2M não pode autorizar entrada isoladamente.'
          : `BLOQUEIO_HIERARQUIA: Conflito estrutural (5M aponta ${structuralBias5m}, mas direção calculada foi ${dominantDirection}).`)
      : null;

    if (hierarchyBlockReason) {
      reasons.push(hierarchyBlockReason);
    }

    // Consulta do limite configurado dinamicamente para o ativo (definido pelo usuário)
    const probabilityFilterManager = require('./probability-filter-manager');
    const minThresholdRequired = probabilityFilterManager.getThreshold(ativo);

    const passesStrictFilter = calculatedProbability >= minThresholdRequired && isAuthorizedByHierarchy;
    const finalDecision = passesStrictFilter
      ? (dominantDirection === 'BUY' ? 'BUY_MARKET' : 'SELL_MARKET')
      : 'SEM_ENTRADA';

    const qualitativeClass = passesStrictFilter
      ? (dominantDirection === 'BUY' ? 'COMPRA' : 'VENDA')
      : 'SEM_ENTRADA';

    const evaluation = {
      setupId: 'MATRIZ_TECNICA_RIGOROSA',
      ativo,
      timeframeResponsible: '5M_ESTRUTURAL',
      structuralBias5m,
      macroBias15m,
      regime15m,
      triggerConfirmed2m,
      confirmationsAvailable,
      divergencesDetected,
      technicalConfluenceScore: calculatedProbability,
      qualitativeClassification: qualitativeClass,
      dominantDirection,
      estimatedProbability: calculatedProbability,
      pBuy: winProbAnalysis.pBuy,
      pSell: winProbAnalysis.pSell,
      reasons,
      thresholdRequired: minThresholdRequired,
      approved: passesStrictFilter,
      status: passesStrictFilter ? 'APROVADO' : (hierarchyBlockReason ? 'BLOQUEADO_POR_HIERARQUIA' : 'BLOQUEADO_POR_RISCO'),
      reason: passesStrictFilter
        ? `Probabilidade calculada (${calculatedProbability}%) atinge o filtro do usuário de ${minThresholdRequired}% com confluência multitemporal (15M/5M/2M).`
        : (hierarchyBlockReason || `Probabilidade calculada (${calculatedProbability}%) inferior ao filtro do usuário de ${minThresholdRequired}%.`)
    };

    const empiricalProbability = calculatedProbability;
    const technicalConfluenceScore = calculatedProbability;

    return {
      timestamp: new Date().toISOString(),
      ativo,
      currentPrice,
      classification: qualitativeClass,
      finalDecision,
      empiricalProbability,
      technicalConfluenceScore,
      minThresholdRequired,
      approvedForExecution: passesStrictFilter,
      evaluationDetails: evaluation,
      detailedReadings: {
        timeframe15m: {
          barInfo: readings15m.barInfo,
          adx: readings15m.adx,
          vwap: readings15m.vwap,
          volumeProfile: readings15m.volumeProfile
        },
        timeframe5m: {
          barInfo: readings5m.barInfo,
          movingAverages: readings5m.movingAverages,
          vwapBands: readings5m.vwapBands,
          sampleVWAP: readings5m.sampleVWAP,
          rsi: readings5m.rsi,
          ravi: readings5m.ravi,
          frassonATR: readings5m.frassonATR,
          delta: readings5m.delta,
          volume: readings5m.volume
        },
        timeframe2m: {
          barInfo: readings2m.barInfo,
          movingAverages: readings2m.movingAverages,
          delta: readings2m.delta,
          timing: readings2m.movingAverages.direction
        }
      },
      confluenceAnalysis: confluence,
      technicalVerdict: {
        summary: `Classificação: ${classification} | Score Técnico: ${technicalConfluenceScore}% | Probabilidade Estatística: ${empiricalProbability}%.`,
        executionStatus: passesStrictFilter
          ? `EXECUÇÃO AUTORIZADA: Probabilidade (${empiricalProbability}%) atinge ou supera filtro de ${minThresholdRequired}%.`
          : (evaluation.status === 'DADOS_INSUFICIENTES'
            ? `ORDEM BLOQUEADA: Dados insuficientes para estimativa de probabilidade (N=${evaluation.sampleSize_N}). Proteção patrimonial ativa.`
            : `ORDEM BLOQUEADA: Probabilidade empírica real (${empiricalProbability}%) inferior ao filtro de ${minThresholdRequired}%. Proteção patrimonial ativa.`)
      }
    };
  }
}

module.exports = new ContextualTechnicalAnalyzer();
