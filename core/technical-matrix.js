/**
 * technical-matrix.js
 * Matriz Técnica de Indicadores na Tela (Toro Trader / ProfitChart)
 * Cruzamento do Fluxo Técnico com o Radar Macroeconômico e Reação de Preços
 * 
 * 1. VWAP Bands: Linha central e 3 bandas de desvio (Sup 1/2/3 e Inf 1/2/3)
 * 2. Médias Móveis: EMA 9 e EMA 21 (cruzamentos e distanciamento do preço)
 * 3. Frasson ATR: Bandas extremas de volatilidade (rompimento ou teto/fundo)
 * 4. IFR (RSI) [9]: Suavização matemática de Wilder (exaustão > 80 e < 25)
 * 5. Ravi (65,7) & Cumulative Delta: Força da tendência vs lateralidade (sem proxy falso)
 * 6. Histograma e Volume de Agressão: Agressão compradora e vendedora independentes
 * 7. Ponderação Macroeconômica: Viés macro independente da agressão
 * 
 * HIERARQUIA MULTITEMPORAL:
 * - 15M: Contexto estrutural e regime macro
 * - 5M: Timeframe principal de análise e decisão técnica
 * - 2M: Confirmação de fluxo e gatilho (não autoriza contra o 5M)
 * 
 * CALIBRAÇÃO ESTATÍSTICA:
 * - technicalConfluenceScore (0-100): score ponderado dos indicadores
 * - A autorização de entrada é estritamente vinculada ao probabilityFilterManager
 * - Limiar configurado pelo usuário: 55.0%
 * - Se não houver calibração estatística ou amostra N < 15: DADOS_INSUFICIENTES (BLOQUEIO)
 */

class TechnicalMatrix {
  constructor() {
    this.history = [];
    this.minConfluenceThreshold = 55.0; // Limiar de probabilidade definido pelo usuário (55.0%)
  }

  getThreshold(ativo = 'WIN') {
    try {
      const probabilityFilterManager = require('./probability-filter-manager');
      return probabilityFilterManager.getThreshold(ativo);
    } catch {
      return this.minConfluenceThreshold;
    }
  }

  /**
   * Cálculo de Média Móvel Exponencial (EMA)
   */
  calculateEMA(prices, period) {
    if (!prices || prices.length === 0) return 0;
    if (prices.length < period) {
      return prices.reduce((a, b) => a + b, 0) / prices.length;
    }
    const k = 2 / (period + 1);
    let ema = prices.slice(0, period).reduce((a, b) => a + b, 0) / period;
    for (let i = period; i < prices.length; i++) {
      ema = prices[i] * k + ema * (1 - k);
    }
    return Math.round(ema * 100) / 100;
  }

  /**
   * Cálculo de IFR (RSI) período 9 usando Suavização de Wilder
   * Matematicamente consistente com referências clássicas (J. Welles Wilder Jr.)
   */
  calculateRSI(closes, period = 9) {
    if (!closes || closes.length <= period) return 50.0;

    // Verificar se todos os preços são rigorosamente iguais (ausência de variação)
    const firstClose = closes[0];
    const isFlat = closes.every(c => c === firstClose);
    if (isFlat) return 50.0;

    // 1. Média inicial simples de ganhos e perdas nos primeiros 'period' períodos
    let sumGain = 0;
    let sumLoss = 0;
    for (let i = 1; i <= period; i++) {
      const diff = closes[i] - closes[i - 1];
      if (diff > 0) {
        sumGain += diff;
      } else if (diff < 0) {
        sumLoss += Math.abs(diff);
      }
    }

    let avgGain = sumGain / period;
    let avgLoss = sumLoss / period;

    // 2. Suavização de Wilder para os períodos subsequentes
    for (let i = period + 1; i < closes.length; i++) {
      const diff = closes[i] - closes[i - 1];
      const gain = diff > 0 ? diff : 0;
      const loss = diff < 0 ? Math.abs(diff) : 0;

      avgGain = (avgGain * (period - 1) + gain) / period;
      avgLoss = (avgLoss * (period - 1) + loss) / period;
    }

    // Casos limites
    if (avgLoss === 0 && avgGain === 0) return 50.0;
    if (avgLoss === 0) return 100.0;
    if (avgGain === 0) return 0.0;

    const total = avgGain + avgLoss;
    const rsi = (avgGain / total) * 100;
    return Math.round(rsi * 100) / 100;
  }

  /**
   * Cálculo do RAVI (Range Action Verification Index) [65, 7]
   * RAVI = abs(SMA(fast, 7) - SMA(slow, 65)) / SMA(slow, 65) * 100
   * Retorna DADOS_INSUFICIENTES se closes < slowPeriod (elimina proxies fictícios)
   */
  calculateRavi(closes, fastPeriod = 7, slowPeriod = 65) {
    if (!closes || closes.length < slowPeriod) {
      return {
        status: 'DADOS_INSUFICIENTES',
        ravi: null,
        value: null,
        minRequired: slowPeriod,
        provided: closes ? closes.length : 0
      };
    }

    const fastSlice = closes.slice(-fastPeriod);
    const slowSlice = closes.slice(-slowPeriod);
    const smaFast = fastSlice.reduce((a, b) => a + b, 0) / fastPeriod;
    const smaSlow = slowSlice.reduce((a, b) => a + b, 0) / slowPeriod;

    if (smaSlow === 0) {
      return { status: 'DADOS_INSUFICIENTES', ravi: null, value: null };
    }

    const ravi = (Math.abs(smaFast - smaSlow) / smaSlow) * 100;
    const rounded = Math.round(ravi * 1000) / 1000;
    return {
      status: 'OK',
      ravi: rounded,
      value: rounded,
      smaFast: Math.round(smaFast * 100) / 100,
      smaSlow: Math.round(smaSlow * 100) / 100
    };
  }

  /**
   * Cálculo de ATR e Frasson ATR Bands (Bandas extremas de volatilidade)
   * Valida quantidade mínima de candles (necessita de pelo menos period + 1)
   */
  calculateFrassonATR(candles, period = 14, multiplier = 2.0) {
    const minRequired = period + 1;
    if (!candles || candles.length < minRequired) {
      return {
        status: 'DADOS_INSUFICIENTES',
        atr: null,
        upperBand: null,
        lowerBand: null,
        minCandlesRequired: minRequired,
        candlesProvided: candles ? candles.length : 0
      };
    }

    const trList = [];
    for (let i = 1; i < candles.length; i++) {
      const c = candles[i];
      const prev = candles[i - 1];
      const tr = Math.max(
        c.high - c.low,
        Math.abs(c.high - prev.close),
        Math.abs(c.low - prev.close)
      );
      trList.push(tr);
    }

    const recentTr = trList.slice(-period);
    const atr = recentTr.reduce((a, b) => a + b, 0) / recentTr.length;
    const lastClose = candles[candles.length - 1].close;

    return {
      status: 'OK',
      atr: Math.round(atr * 100) / 100,
      upperBand: Math.round((lastClose + (atr * multiplier)) * 100) / 100,
      lowerBand: Math.round((lastClose - (atr * multiplier)) * 100) / 100
    };
  }

  /**
   * Cálculo de VWAP Bands (Linha Central + 3 Bandas de Desvio Padrão)
   * PROIBIDO substituir volume por 1 ou inventar liquidez artificial
   */
  calculateVWAP(candles) {
    if (!candles || candles.length === 0) {
      return {
        status: 'DADOS_INSUFICIENTES',
        vwap: null,
        stdDev: null,
        upper1: null, upper2: null, upper3: null,
        lower1: null, lower2: null, lower3: null,
        reason: 'Nenhum candle fornecido'
      };
    }

    let cumulativeVP = 0;
    let cumulativeVolume = 0;
    const validPoints = [];

    for (const c of candles) {
      const vol = typeof c.volume === 'number' && !isNaN(c.volume) && c.volume > 0 ? c.volume : 0;
      if (vol > 0) {
        const tp = (c.high + c.low + c.close) / 3;
        cumulativeVP += tp * vol;
        cumulativeVolume += vol;
        validPoints.push({ tp, vol });
      }
    }

    if (cumulativeVolume <= 0 || validPoints.length === 0) {
      const fallbackPrice = candles[candles.length - 1].close;
      return {
        status: 'DADOS_INSUFICIENTES',
        vwap: fallbackPrice,
        stdDev: 0,
        upper1: fallbackPrice, upper2: fallbackPrice, upper3: fallbackPrice,
        lower1: fallbackPrice, lower2: fallbackPrice, lower3: fallbackPrice,
        reason: 'Volume nulo ou ausente nos candles'
      };
    }

    const vwap = cumulativeVP / cumulativeVolume;

    // Desvio padrão ponderado pelo volume real
    let varianceSum = 0;
    for (const pt of validPoints) {
      varianceSum += pt.vol * Math.pow(pt.tp - vwap, 2);
    }
    const stdDev = Math.sqrt(varianceSum / cumulativeVolume);

    return {
      status: 'OK',
      vwap: Math.round(vwap * 100) / 100,
      stdDev: Math.round(stdDev * 100) / 100,
      upper1: Math.round((vwap + stdDev) * 100) / 100,
      upper2: Math.round((vwap + (stdDev * 2)) * 100) / 100,
      upper3: Math.round((vwap + (stdDev * 3)) * 100) / 100,
      lower1: Math.round((vwap - stdDev) * 100) / 100,
      lower2: Math.round((vwap - (stdDev * 2)) * 100) / 100,
      lower3: Math.round((vwap - (stdDev * 3)) * 100) / 100
    };
  }

  /**
   * Ordena cronologicamente, remove duplicatas e valida candles
   */
  sanitizeCandles(candles) {
    if (!Array.isArray(candles) || candles.length === 0) return [];
    
    const valid = candles.filter(c => c && typeof c.close === 'number' && !isNaN(c.close));
    if (valid.length === 0) return [];

    if (valid[0].time) {
      const uniqueMap = new Map();
      for (const c of valid) {
        uniqueMap.set(c.time, c);
      }
      return Array.from(uniqueMap.values()).sort((a, b) => new Date(a.time) - new Date(b.time));
    }

    return valid;
  }

  /**
   * Avaliação Completa da Matriz Técnica de Confluência
   * Integrando 15M (contexto), 5M (decisão principal) e 2M (gatilho/confirmação)
   * Cruzando fluxo técnico com Viés Macroeconômico e Calibração Estatística Obrigatória
   */
  evaluate(marketSnapshot) {
    const {
      ativo = 'WIN',
      currentPrice,
      candles = [],
      base1mCandles,
      multiTimeframe,
      cumulativeDelta = 0,
      aggressionRatio = 50.0, // % de agressão compradora vs vendedora (0 a 100)
      macroBias = 0 // -100 a +100 vindo do Radar Macro dedicado
    } = marketSnapshot;

    // Resolução dos 3 timeframes
    let candles15m = [];
    let candles5m = [];
    let candles2m = [];

    if (multiTimeframe && multiTimeframe.candles5m) {
      candles15m = this.sanitizeCandles(multiTimeframe.candles15m || []);
      candles5m = this.sanitizeCandles(multiTimeframe.candles5m);
      candles2m = this.sanitizeCandles(multiTimeframe.candles2m || []);
    } else {
      const sourceCandles = this.sanitizeCandles(base1mCandles || candles);
      if (sourceCandles.length > 0 && sourceCandles[0].time) {
        try {
          const statisticalEngine = require('./statistical-engine');
          candles15m = statisticalEngine.resampleCandles(sourceCandles, 15);
          candles5m = statisticalEngine.resampleCandles(sourceCandles, 5);
          candles2m = statisticalEngine.resampleCandles(sourceCandles, 2);
        } catch {
          candles5m = sourceCandles;
        }
      } else {
        candles5m = sourceCandles;
      }
    }

    if (!candles5m || candles5m.length === 0) {
      return {
        ativo,
        decision: 'AGUARDAR',
        side: null,
        technicalConfluenceScore: 0,
        probability: 0,
        calibratedProbability: null,
        calibrationStatus: 'DADOS_INSUFICIENTES',
        minThreshold: this.getThreshold(ativo),
        isTriggered: false,
        reason: 'Aguardando histórico suficiente de candles/tela.',
        confluences: [],
        indicators: null,
        scores: { buy: 0, sell: 0 },
        timestamp: new Date().toISOString()
      };
    }

    const closes5m = candles5m.map(c => c.close);
    const lastPrice = currentPrice || closes5m[closes5m.length - 1];

    // 1. VWAP Bands no 5M
    const vwapData = this.calculateVWAP(candles5m);

    // 2. Médias Móveis (EMA 9 e EMA 21) no 5M
    const ema9_5m = this.calculateEMA(closes5m, 9);
    const ema21_5m = this.calculateEMA(closes5m, 21);

    // 3. Frasson ATR no 5M
    const frasson = this.calculateFrassonATR(candles5m, 14, 2.0);

    // 4. IFR (RSI 9) no 5M (Wilder's Smoothing)
    const rsi9_5m = this.calculateRSI(closes5m, 9);

    // 5. RAVI (65, 7) no 5M
    const raviResult = this.calculateRavi(closes5m, 7, 65);

    // Contexto 15M (Regime Macro)
    let regime15m = 'NEUTRO';
    if (candles15m.length >= 21) {
      const closes15m = candles15m.map(c => c.close);
      const ema9_15m = this.calculateEMA(closes15m, 9);
      const ema21_15m = this.calculateEMA(closes15m, 21);
      if (ema9_15m > ema21_15m) regime15m = 'TENDENCIA_ALTA';
      else if (ema9_15m < ema21_15m) regime15m = 'TENDENCIA_BAIXA';
      else regime15m = 'LATERAL';
    }

    // Confirmação 2M (Gatilho)
    let trigger2m = 'NEUTRO';
    if (candles2m.length >= 9) {
      const closes2m = candles2m.map(c => c.close);
      const ema9_2m = this.calculateEMA(closes2m, 9);
      const ema21_2m = this.calculateEMA(closes2m, 21);
      if (ema9_2m > ema21_2m) trigger2m = 'ALTA';
      else if (ema9_2m < ema21_2m) trigger2m = 'BAIXA';
    }

    // PONTUAÇÃO DE CONFLUÊNCIA TÉCNICA (0 a 100)
    let buyScore = 0;
    let sellScore = 0;
    const confluences = [];

    // --- CRITÉRIO 1: VWAP Bands (Peso máximo: 25%) ---
    if (vwapData.status === 'OK') {
      if (lastPrice <= vwapData.lower2) {
        buyScore += 25;
        confluences.push('Preço na VWAP Band Inferior 2/3 (Zona de Suporte Extremo)');
      } else if (lastPrice <= vwapData.lower1 && lastPrice > vwapData.lower2) {
        buyScore += 15;
        confluences.push('Preço na VWAP Band Inferior 1');
      } else if (lastPrice >= vwapData.upper2) {
        sellScore += 25;
        confluences.push('Preço na VWAP Band Superior 2/3 (Zona de Resistência Extrema)');
      } else if (lastPrice >= vwapData.upper1 && lastPrice < vwapData.upper2) {
        sellScore += 15;
        confluences.push('Preço na VWAP Band Superior 1');
      } else if (lastPrice > vwapData.vwap && ema9_5m > ema21_5m) {
        buyScore += 10;
        confluences.push('Preço sustentado acima da VWAP Central');
      } else if (lastPrice < vwapData.vwap && ema9_5m < ema21_5m) {
        sellScore += 10;
        confluences.push('Preço abaixo da VWAP Central');
      }
    } else {
      confluences.push('VWAP: Volume nulo/insuficiente para cálculo de bandas');
    }

    // --- CRITÉRIO 2: Médias Móveis EMA 9 x EMA 21 (Peso máximo: 15% - SEM DUPLICAÇÃO) ---
    if (ema9_5m > ema21_5m) {
      const spread = ema9_5m - ema21_5m;
      buyScore += (spread > 0) ? 15 : 10;
      confluences.push('Alinhamento altista EMA 9 > EMA 21');
    } else if (ema9_5m < ema21_5m) {
      const spread = ema21_5m - ema9_5m;
      sellScore += (spread > 0) ? 15 : 10;
      confluences.push('Alinhamento baixista EMA 9 < EMA 21');
    }

    // --- CRITÉRIO 3: Frasson ATR Volatilidade (Peso máximo: 15%) ---
    if (frasson.status === 'OK') {
      if (lastPrice <= frasson.lowerBand) {
        buyScore += 15;
        confluences.push('Preço tocou Frasson ATR Banda Inferior (Exaustão Vendedora)');
      } else if (lastPrice >= frasson.upperBand) {
        sellScore += 15;
        confluences.push('Preço tocou Frasson ATR Banda Superior (Exaustão Compradora)');
      } else {
        buyScore += 5;
        sellScore += 5;
      }
    } else {
      confluences.push('Frasson ATR: Histórico insuficiente de candles (< 15)');
    }

    // --- CRITÉRIO 4: IFR (RSI 9) Wilder (Peso máximo: 15%) ---
    if (rsi9_5m < 25) {
      buyScore += 15;
      confluences.push(`IFR(9) em Sobrevenda Extrema (${rsi9_5m.toFixed(1)} < 25)`);
    } else if (rsi9_5m < 35) {
      buyScore += 10;
      confluences.push(`IFR(9) em Zona Compradora (${rsi9_5m.toFixed(1)})`);
    } else if (rsi9_5m > 80) {
      sellScore += 15;
      confluences.push(`IFR(9) em Sobrecompra Extrema (${rsi9_5m.toFixed(1)} > 80)`);
    } else if (rsi9_5m > 65) {
      sellScore += 10;
      confluences.push(`IFR(9) em Zona Vendedora (${rsi9_5m.toFixed(1)})`);
    } else {
      buyScore += 5;
      sellScore += 5;
    }

    // --- CRITÉRIO 5: RAVI & Cumulative Delta (Peso máximo: 15%) ---
    const raviVal = raviResult.status === 'OK' ? raviResult.ravi : 0;
    if (cumulativeDelta > 500 && raviVal > 0.25) {
      buyScore += 15;
      confluences.push(`Cumulative Delta Comprador (+${cumulativeDelta}) com RAVI em Tendência (${raviVal.toFixed(2)})`);
    } else if (cumulativeDelta < -500 && raviVal > 0.25) {
      sellScore += 15;
      confluences.push(`Cumulative Delta Vendedor (${cumulativeDelta}) com RAVI em Tendência (${raviVal.toFixed(2)})`);
    } else if (cumulativeDelta > 0) {
      buyScore += 8;
    } else if (cumulativeDelta < 0) {
      sellScore += 8;
    }
    if (raviResult.status !== 'OK') {
      confluences.push('RAVI(65,7): Amostra insuficiente (< 65 candles)');
    }

    // --- CRITÉRIO 6: Histograma e Volume de Agressão (Peso máximo: 15%) ---
    // Agressão Compradora avaliada de forma independente
    if (aggressionRatio >= 60.0) {
      buyScore += 15;
      confluences.push(`Agressão Compradora Forte (${aggressionRatio.toFixed(1)}%)`);
    } else if (aggressionRatio >= 55.0) {
      buyScore += 10;
      confluences.push(`Agressão Compradora Predominante (${aggressionRatio.toFixed(1)}%)`);
    }

    // Agressão Vendedora avaliada de forma independente
    if (aggressionRatio <= 40.0) {
      sellScore += 15;
      confluences.push(`Agressão Vendedora Forte (${(100 - aggressionRatio).toFixed(1)}%)`);
    } else if (aggressionRatio <= 45.0) {
      sellScore += 10;
      confluences.push(`Agressão Vendedora Predominante (${(100 - aggressionRatio).toFixed(1)}%)`);
    }

    // Zona Neutra de Agressão (45.0% < aggressionRatio < 55.0%)
    if (aggressionRatio > 45.0 && aggressionRatio < 55.0) {
      buyScore += 5;
      sellScore += 5;
      confluences.push(`Agressão Institucional Neutra (${aggressionRatio.toFixed(1)}%)`);
    }

    // --- CRITÉRIO 7: AJUSTE DO RADAR MACROECONÔMICO & SURPRESA DE MERCADO ---
    // Totalmente independente da agressão
    if (macroBias > 20) {
      buyScore += 10;
      confluences.push(`Radar Macro com Viés Altista (+${macroBias}) apoiando fluxo`);
    } else if (macroBias < -20) {
      sellScore += 10;
      confluences.push(`Radar Macro com Viés Baixista (${macroBias}) pressionando fluxo`);
    }

    // Normalização das pontuações técnicas (0 a 100)
    const technicalBuyScore = Math.min(100, Math.max(0, Math.round(buyScore)));
    const technicalSellScore = Math.min(100, Math.max(0, Math.round(sellScore)));

    let candidateSide = null;
    let technicalConfluenceScore = 0;

    if (technicalBuyScore > technicalSellScore) {
      candidateSide = 'COMPRA';
      technicalConfluenceScore = technicalBuyScore;
    } else if (technicalSellScore > technicalBuyScore) {
      candidateSide = 'VENDA';
      technicalConfluenceScore = technicalSellScore;
    } else {
      candidateSide = null;
      technicalConfluenceScore = technicalBuyScore;
    }

    // MULTITEMPORAL: 2M NÃO pode autorizar sozinho uma operação contrária à estrutura do 5M
    let multitemporalDivergence = false;
    if (candidateSide === 'COMPRA' && trigger2m === 'BAIXA') {
      multitemporalDivergence = true;
      confluences.push('DIVERGÊNCIA MULTITEMPORAL: 2M com fluxo vendedor divergindo da estrutura 5M de compra');
    } else if (candidateSide === 'VENDA' && trigger2m === 'ALTA') {
      multitemporalDivergence = true;
      confluences.push('DIVERGÊNCIA MULTITEMPORAL: 2M com fluxo comprador divergindo da estrutura 5M de venda');
    }

    // CALIBRAÇÃO ESTATÍSTICA FORA DA AMOSTRA VIA PROBABILITY-FILTER-MANAGER
    const effectiveThreshold = this.getThreshold(ativo);
    let decision = 'AGUARDAR';
    let isAuthorized = false;
    let calibratedProbability = null;
    let calibrationQuality = 'DADOS_INSUFICIENTES';
    let blockReason = null;

    try {
      const probabilityFilterManager = require('./probability-filter-manager');
      const setupId = candidateSide === 'COMPRA' ? 'MATRIZ_TECNICA_COMPRA' : (candidateSide === 'VENDA' ? 'MATRIZ_TECNICA_VENDA' : 'MATRIZ_TECNICA_NEUTRO');
      const evalSetup = probabilityFilterManager.evaluateSetup({
        setupId,
        ativo,
        technicalConfluenceScore,
        qualitativeClassification: candidateSide ? `FORTE_${candidateSide}` : 'SEM_ENTRADA',
        marketRegime: regime15m
      });

      calibratedProbability = evalSetup.calibratedProbability;
      calibrationQuality = evalSetup.calibrationQuality;

      // Só autoriza se:
      // 1. Passar no probabilityFilterManager (amostra OOS N >= 15 e probabilidade calibrada >= threshold)
      // 2. Não houver divergência multitemporal bloqueadora
      // 3. Score técnico atender o limiar
      if (evalSetup.isAuthorized && !multitemporalDivergence) {
        if (candidateSide === 'COMPRA') {
          decision = 'BUY_MARKET';
          isAuthorized = true;
        } else if (candidateSide === 'VENDA') {
          decision = 'SELL_MARKET';
          isAuthorized = true;
        }
      } else {
        decision = 'AGUARDAR';
        isAuthorized = false;
        blockReason = multitemporalDivergence
          ? 'BLOQUEADO: Divergência entre gatilho 2M e estrutura 5M.'
          : (evalSetup.blockReason || 'BLOQUEADO: Amostra estatística insuficiente ou probabilidade calibrada abaixo do limiar de 55%.');
      }
    } catch (err) {
      decision = 'AGUARDAR';
      isAuthorized = false;
      calibrationQuality = 'ERRO_CALIBRACAO';
      blockReason = `Erro na calibração: ${err.message}`;
    }

    return {
      ativo,
      decision,
      side: candidateSide,
      technicalConfluenceScore,
      probability: calibratedProbability !== null ? calibratedProbability : technicalConfluenceScore, // Retrocompatibilidade
      calibratedProbability,
      calibrationStatus: calibrationQuality,
      minThreshold: effectiveThreshold,
      isTriggered: decision !== 'AGUARDAR',
      blockReason: decision === 'AGUARDAR' ? blockReason : null,
      confluences,
      lastPrice,
      macroBias,
      multiTimeframe: {
        regime15m,
        structure5m: candidateSide || 'NEUTRO',
        trigger2m,
        divergenceDetected: multitemporalDivergence
      },
      indicators: {
        vwap: {
          central: vwapData.vwap !== null ? Math.round(vwapData.vwap) : null,
          upper1: vwapData.upper1 !== null ? Math.round(vwapData.upper1) : null,
          upper2: vwapData.upper2 !== null ? Math.round(vwapData.upper2) : null,
          upper3: vwapData.upper3 !== null ? Math.round(vwapData.upper3) : null,
          lower1: vwapData.lower1 !== null ? Math.round(vwapData.lower1) : null,
          lower2: vwapData.lower2 !== null ? Math.round(vwapData.lower2) : null,
          lower3: vwapData.lower3 !== null ? Math.round(vwapData.lower3) : null,
          stdDev: vwapData.stdDev !== null ? Math.round(vwapData.stdDev) : null,
          status: vwapData.status
        },
        movingAverages: {
          ema9: Math.round(ema9_5m),
          ema21: Math.round(ema21_5m),
          trend: ema9_5m > ema21_5m ? 'ALTA' : (ema9_5m < ema21_5m ? 'BAIXA' : 'NEUTRA'),
          spread: Math.abs(Math.round(ema9_5m - ema21_5m))
        },
        frassonATR: {
          atr: frasson.atr !== null ? Math.round(frasson.atr) : null,
          upper: frasson.upperBand !== null ? Math.round(frasson.upperBand) : null,
          lower: frasson.lowerBand !== null ? Math.round(frasson.lowerBand) : null,
          status: frasson.status
        },
        rsi9: Number(rsi9_5m.toFixed(1)),
        ravi: raviResult.ravi !== null ? Number(raviResult.ravi.toFixed(3)) : null,
        raviStatus: raviResult.status,
        cumulativeDelta,
        aggressionRatio: Number(aggressionRatio.toFixed(1))
      },
      scores: {
        buy: technicalBuyScore,
        sell: technicalSellScore
      },
      timestamp: new Date().toISOString()
    };
  }
}

module.exports = new TechnicalMatrix();
