/**
 * technical-matrix.js
 * Matriz Técnica de Indicadores na Tela (Toro Trader / ProfitChart)
 * Cruzamento do Fluxo Técnico com o Radar Macroeconômico e Reação de Preços
 * 
 * 1. VWAP Bands: Linha central e 3 bandas de desvio (Sup 1/2/3 e Inf 1/2/3)
 * 2. Médias Móveis: EMA 9 e EMA 21 (cruzamentos e distanciamento do preço)
 * 3. Frasson ATR: Bandas extremas de volatilidade (rompimento ou teto/fundo)
 * 4. IFR (RSI) [9]: Identificação de exaustão (> 80 sobrecompra, < 25 sobrevenda) e divergências
 * 5. Ravi (65,7) & Cumulative Delta: Força da tendência vs lateralidade
 * 6. Histograma e Volume de Agressão: Aceleração/desaceleração institucional
 * 7. Ponderação Macroeconômica (WIN & WDO):
 *    - O mercado reage à diferença entre divulgado vs precificado (surpresa).
 *    - Cruzamento obrigatório com o fluxo técnico.
 * 
 * FILTRO MÍNIMO DE CONFLUÊNCIA (PROBABILIDADE DE ACERTO CONFIGURADA PELO USUÁRIO):
 * - O agente analisa a matriz de 6 indicadores técnicos e calcula a probabilidade de acerto da indicação (0% a 100%).
 * - O limiar mínimo para autorização da entrada é DEFINIDO PELO USUÁRIO (atualmente configurado em 25.0%).
 * - Se a probabilidade calculada for >= ao filtro do usuário (>= 25.0%), a entrada é AUTORIZADA e EXECUTADA.
 * - Se for inferior ao filtro do usuário, o agente DEVE permanecer em observação (AGUARDAR).
 */

class TechnicalMatrix {
  constructor() {
    this.history = [];
    this.minConfluenceThreshold = 25.0; // Limiar de probabilidade de acerto definido pelo usuário (25.0%)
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
    if (prices.length < period) return prices[prices.length - 1] || 0;
    const k = 2 / (period + 1);
    let ema = prices.slice(0, period).reduce((a, b) => a + b, 0) / period;
    for (let i = period; i < prices.length; i++) {
      ema = prices[i] * k + ema * (1 - k);
    }
    return ema;
  }

  /**
   * Cálculo de IFR (RSI) período 9
   */
  calculateRSI(closes, period = 9) {
    if (closes.length <= period) return 50.0;
    let gains = 0;
    let losses = 0;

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
        avgLoss = (avgLoss * (period - 1)) - diff / period;
      }
    }

    if (avgLoss === 0) return 100.0;
    const rs = avgGain / avgLoss;
    return 100 - (100 / (1 + rs));
  }

  /**
   * Cálculo do RAVI (Range Action Verification Index) [65, 7]
   * RAVI = abs(SMA(fast, 7) - SMA(slow, 65)) / SMA(slow, 65) * 100
   */
  calculateRavi(closes, fastPeriod = 7, slowPeriod = 65) {
    if (closes.length < slowPeriod) {
      // Proxy aproximado se histórico inicial for menor que 65
      const fast = closes.slice(-Math.min(fastPeriod, closes.length)).reduce((a, b) => a + b, 0) / Math.min(fastPeriod, closes.length);
      const slow = closes.reduce((a, b) => a + b, 0) / closes.length;
      return (Math.abs(fast - slow) / slow) * 100;
    }
    const fastSlice = closes.slice(-fastPeriod);
    const slowSlice = closes.slice(-slowPeriod);
    const smaFast = fastSlice.reduce((a, b) => a + b, 0) / fastPeriod;
    const smaSlow = slowSlice.reduce((a, b) => a + b, 0) / slowPeriod;
    return (Math.abs(smaFast - smaSlow) / smaSlow) * 100;
  }

  /**
   * Cálculo de ATR e Frasson ATR Bands (Bandas extremas de volatilidade)
   */
  calculateFrassonATR(candles, period = 14, multiplier = 2.0) {
    if (candles.length < 2) {
      return { atr: 50, upperBand: 0, lowerBand: 0 };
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
      atr,
      upperBand: lastClose + (atr * multiplier),
      lowerBand: lastClose - (atr * multiplier)
    };
  }

  /**
   * Cálculo de VWAP Bands (Linha Central + 3 Bandas de Desvio)
   */
  calculateVWAP(candles) {
    let cumulativeVP = 0;
    let cumulativeVolume = 0;
    const typicalPrices = [];

    candles.forEach(c => {
      const tp = (c.high + c.low + c.close) / 3;
      const vol = c.volume || 1;
      cumulativeVP += tp * vol;
      cumulativeVolume += vol;
      typicalPrices.push(tp);
    });

    const vwap = cumulativeVolume > 0 ? cumulativeVP / cumulativeVolume : candles[candles.length - 1].close;

    // Cálculo do desvio padrão ponderado por volume
    let varianceSum = 0;
    candles.forEach((c, idx) => {
      const tp = typicalPrices[idx];
      const vol = c.volume || 1;
      varianceSum += vol * Math.pow(tp - vwap, 2);
    });
    const stdDev = Math.sqrt(varianceSum / cumulativeVolume);

    return {
      vwap,
      stdDev,
      upper1: vwap + stdDev,
      upper2: vwap + (stdDev * 2),
      upper3: vwap + (stdDev * 3),
      lower1: vwap - stdDev,
      lower2: vwap - (stdDev * 2),
      lower3: vwap - (stdDev * 3)
    };
  }

  /**
   * Avaliação Completa da Matriz Técnica de Confluência
   * @param {Object} marketSnapshot - dados consolidados da tela do Profit/Toro
   * Cruzando fluxo técnico da tela do Profit com o Viés Macroeconômico
   */
  evaluate(marketSnapshot) {
    const {
      ativo = 'WIN',
      currentPrice,
      candles = [],
      cumulativeDelta = 0,
      aggressionRatio = 50.0, // % de agressão compradora vs vendedora (0 a 100)
      macroBias = 0 // -100 a +100 vindo do Radar Macro dedicado
    } = marketSnapshot;

    if (!candles || candles.length === 0) {
      return {
        decision: 'AGUARDAR',
        probability: 0,
        reason: 'Aguardando histórico suficiente de candles/tela.',
        indicators: null
      };
    }

    const closes = candles.map(c => c.close);
    const lastPrice = currentPrice || closes[closes.length - 1];

    // 1. VWAP Bands
    const vwapData = this.calculateVWAP(candles);

    // 2. Médias Móveis (EMA 9 e EMA 21)
    const ema9 = this.calculateEMA(closes, 9);
    const ema21 = this.calculateEMA(closes, 21);

    // 3. Frasson ATR
    const frasson = this.calculateFrassonATR(candles, 14, 2.0);

    // 4. IFR (RSI) [9]
    const rsi9 = this.calculateRSI(closes, 9);

    // 5. RAVI (65, 7)
    const ravi = this.calculateRavi(closes, 7, 65);

    // Confluência Ponderada: Pontuações de 0 a 100 para Compra e Venda
    let buyScore = 0;
    let sellScore = 0;
    const confluences = [];

    // --- CRITÉRIO 1: VWAP Bands (Peso: 25%) ---
    // Preço no suporte da Banda Inferior 2 ou 3 -> Forte compra por reversão
    // Preço na resistência da Banda Superior 2 ou 3 -> Forte venda por exaustão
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
    } else if (lastPrice > vwapData.vwap && ema9 > ema21) {
      buyScore += 10;
      confluences.push('Preço sustentado acima da VWAP Central');
    } else if (lastPrice < vwapData.vwap && ema9 < ema21) {
      sellScore += 10;
      confluences.push('Preço abaixo da VWAP Central');
    }

    // --- CRITÉRIO 2: Médias Móveis EMA 9 x EMA 21 (Peso: 15%) ---
    if (ema9 > ema21) {
      const slope = ema9 - ema21;
      buyScore += (slope > 0) ? 15 : 10;
      buyScore += 15;
      confluences.push('Alinhamento altista EMA 9 > EMA 21');
    } else if (ema9 < ema21) {
      const slope = ema21 - ema9;
      sellScore += (slope > 0) ? 15 : 10;
      sellScore += 15;
      confluences.push('Alinhamento baixista EMA 9 < EMA 21');
    }

    // --- CRITÉRIO 3: Frasson ATR Volatilidade (Peso: 15%) ---
    if (lastPrice <= frasson.lowerBand) {
      buyScore += 15;
      confluences.push('Preço tocou Frasson ATR Banda Inferior (Exaustão Vendedora)');
      confluences.push('Toque na Banda Inferior Frasson ATR (Exaustão Vendedora)');
    } else if (lastPrice >= frasson.upperBand) {
      sellScore += 15;
      confluences.push('Preço tocou Frasson ATR Banda Superior (Exaustão Compradora)');
      confluences.push('Toque na Banda Superior Frasson ATR (Exaustão Compradora)');
    } else {
      // Range normal
      buyScore += 5;
      sellScore += 5;
    }

    // --- CRITÉRIO 4: IFR (RSI 9) Exaustão e Divergência (Peso: 15%) ---
    if (rsi9 < 25) {
      buyScore += 15;
      confluences.push(`IFR(9) em Sobrevenda Extrema (${rsi9.toFixed(1)} < 25)`);
    } else if (rsi9 < 35) {
      buyScore += 10;
      confluences.push(`IFR(9) em Zona Compradora (${rsi9.toFixed(1)})`);
    } else if (rsi9 > 80) {
      sellScore += 15;
      confluences.push(`IFR(9) em Sobrecompra Extrema (${rsi9.toFixed(1)} > 80)`);
    } else if (rsi9 > 65) {
      sellScore += 10;
      confluences.push(`IFR(9) em Zona Vendedora (${rsi9.toFixed(1)})`);
    } else {
      buyScore += 5;
      sellScore += 5;
    }

    // --- CRITÉRIO 5: RAVI & Cumulative Delta (Peso: 15%) ---
    // RAVI > 0.3 indica tendência definida; Delta positivo confirma agressão compradora
    if (cumulativeDelta > 500 && ravi > 0.25) {
      buyScore += 15;
      confluences.push(`Cumulative Delta Comprador (+${cumulativeDelta}) com RAVI em Tendência (${ravi.toFixed(2)})`);
      confluences.push(`Delta Comprador (+${cumulativeDelta}) com RAVI em Tendência (${ravi.toFixed(2)})`);
    } else if (cumulativeDelta < -500 && ravi > 0.25) {
      sellScore += 15;
      confluences.push(`Cumulative Delta Vendedor (${cumulativeDelta}) com RAVI em Tendência (${ravi.toFixed(2)})`);
      confluences.push(`Delta Vendedor (${cumulativeDelta}) com RAVI em Tendência (${ravi.toFixed(2)})`);
    } else if (cumulativeDelta > 0) {
      buyScore += 8;
    } else if (cumulativeDelta < 0) {
      sellScore += 8;
    }

    // --- CRITÉRIO 6: Histograma e Volume de Agressão (Peso: 15%) ---
    // Agressão > 58% compradora ou > 58% vendedora
    if (aggressionRatio >= 62.0) {
      // --- CRITÉRIO 6: Volume de Agressão Institucional (Peso: 15%) ---
      if (aggressionRatio >= 60.0) {
        buyScore += 15;
        confluences.push(`Agressão Compradora Forte (${aggressionRatio.toFixed(1)}%)`);
      } else if (aggressionRatio >= 55.0) {
        buyScore += 10;
        confluences.push(`Agressão Compradora Predominante (${aggressionRatio.toFixed(1)}%)`);
      } else if (aggressionRatio <= 38.0) {
      } else if (aggressionRatio <= 40.0) {
        sellScore += 15;
        confluences.push(`Agressão Vendedora Forte (${(100 - aggressionRatio).toFixed(1)}%)`);
      } else if (aggressionRatio <= 45.0) {
        sellScore += 10;
        confluences.push(`Agressão Vendedora Predominante (${(100 - aggressionRatio).toFixed(1)}%)`);
      } else {
        buyScore += 5;
        sellScore += 5;
      }

      // Normalização das Probabilidades (0 a 100%)
      // --- CRITÉRIO 7: AJUSTE DO RADAR MACROECONÔMICO & SURPRESA DE MERCADO ---
      // A reação do preço em relação ao esperado (consenso x realizado)
      if (macroBias > 20) {
        buyScore += 10;
        confluences.push(`Radar Macro com Viés Altista (+${macroBias}) apoiando fluxo`);
      } else if (macroBias < -20) {
        sellScore += 10;
        confluences.push(`Radar Macro com Viés Baixista (${macroBias}) pressionando fluxo`);
      }

      const buyProbability = Math.min(100, Math.round(buyScore));
      const sellProbability = Math.min(100, Math.round(sellScore));

      let decision = 'AGUARDAR';
      let probability = Math.max(buyProbability, sellProbability);
      let side = null;

      const effectiveThreshold = this.getThreshold(ativo);

      // REGRA DO USUÁRIO: Disparo autorizado quando a probabilidade calculada for >= ao filtro definido pelo usuário (25%)
      if (buyProbability >= effectiveThreshold && buyProbability > sellProbability) {
        decision = 'BUY_MARKET';
        side = 'COMPRA';
        probability = buyProbability;
      } else if (sellProbability >= effectiveThreshold && sellProbability > buyProbability) {
        decision = 'SELL_MARKET';
        side = 'VENDA';
        probability = sellProbability;
      } else {
        decision = 'AGUARDAR';
        side = null;
      }

      return {
        ativo,
        decision,
        side,
        probability,
        minThreshold: effectiveThreshold,
        isTriggered: decision !== 'AGUARDAR',
        confluences,
        lastPrice,
        macroBias,
        indicators: {
          vwap: {
            central: Math.round(vwapData.vwap),
            upper1: Math.round(vwapData.upper1),
            upper2: Math.round(vwapData.upper2),
            upper3: Math.round(vwapData.upper3),
            lower1: Math.round(vwapData.lower1),
            lower2: Math.round(vwapData.lower2),
            lower3: Math.round(vwapData.lower3),
            stdDev: Math.round(vwapData.stdDev)
          },
          movingAverages: {
            ema9: Math.round(ema9),
            ema21: Math.round(ema21),
            trend: ema9 > ema21 ? 'ALTA' : 'BAIXA',
            spread: Math.abs(Math.round(ema9 - ema21))
          },
          frassonATR: {
            atr: Math.round(frasson.atr),
            upper: Math.round(frasson.upperBand),
            lower: Math.round(frasson.lowerBand)
          },
          rsi9: Number(rsi9.toFixed(1)),
          ravi: Number(ravi.toFixed(3)),
          cumulativeDelta,
          aggressionRatio: Number(aggressionRatio.toFixed(1))
        },
        scores: {
          buy: buyProbability,
          sell: sellProbability
        },
        timestamp: new Date().toISOString()
      };
    }
  }
}

module.exports = new TechnicalMatrix();
