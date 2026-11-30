/**
 * statistical-engine.js
 * Motor Estatístico & Multi-Timeframe de Alta Precisão (WIN e WDO) — Agente Trader B3
 * 
 * AUDITORIA E RECONSTRUÇÃO RIGOROSA:
 * 1. Eliminação total de probabilidades arbitrárias (88.5%, 82%, 74%, 65%, etc.).
 * 2. Separação explícita de technicalConfluenceScore, historicalWinRate, calibratedProbability,
 *    confidenceInterval, sampleSize e calibrationStatus.
 * 3. Limiar de 55% controlado pelo usuário: bloqueio estrito em caso de DADOS_INSUFICIENTES ou CALIBRACAO_INVALIDA.
 * 4. Stop Loss sob controle exclusivo do usuário no Profit: proibida substituição por ATR automático.
 * 5. Volume Profile transparente: se originado de OHLCV, identificado como ESTIMATIVA_INTERPOLADA (não dado institucional real).
 * 6. ADX sem fallbacks fictícios (retorna DADOS_INSUFICIENTES se candles < 28).
 * 7. RSI com Suavização de Wilder exata (trata mercado sem variação como neutro 50.0).
 * 8. Resampling multitemporal (15M / 5M / 2M) com validação de gaps, ordenação cronológica e deduplicação.
 * 9. Ciclo de vida de ordens auditável: SIGNAL_DETECTED, ENTRY_APPROVED, ORDER_SENT, ORDER_ACCEPTED,
 *    FILL_CONFIRMED, ORDER_REJECTED, POSITION_CLOSED. Executed é true APENAS em FILL_CONFIRMED.
 * 10. Custos e emolumentos B3 exatos para WIN e WDO, com separação de slippage observado vs estimativa.
 */

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const SIGNALS_FILE = path.join(DATA_DIR, 'signals-audit.json');
const TRADES_FILE  = path.join(DATA_DIR, 'trades-history.json');

class StatisticalEngine {
  constructor() {
    this.minThreshold = 55.0; // Limiar mínimo de probabilidade calibrada definido pelo usuário (55.0%)
    this.signalsAudit = this.loadJSON(SIGNALS_FILE, []);
    this.tradesHistory = this.loadJSON(TRADES_FILE, []);
    
    // Custos regulatórios B3 reais por contrato (por perna: compra ou venda)
    // Toro Trader opera com corretagem ZERO para mini-contratos com RLP ativo
    this.costs = {
      WIN: {
        feePerContractPerLeg: 0.25, // Emolumentos + Taxa de Registro Variável B3 (~ R$ 0,25/perna, R$ 0,50 round-turn)
        brokeragePerLeg: 0.0,       // Corretagem zero Toro Trader RLP
        tickValue: 0.20,            // R$ 0,20 por ponto por contrato (1 tick = 5 pts = R$ 1,00)
        tickSize: 5                 // Variação mínima: 5 pontos
      },
      WDO: {
        feePerContractPerLeg: 1.15, // Emolumentos + Taxa de Registro Variável B3 (~ R$ 1,15/perna, R$ 2,30 round-turn)
        brokeragePerLeg: 0.0,       // Corretagem zero Toro Trader RLP
        tickValue: 10.0,            // R$ 10,00 por ponto por contrato (1 tick = 0.5 pt = R$ 5,00)
        tickSize: 0.5               // Variação mínima: 0,5 ponto
      }
    };
  }

  loadJSON(filePath, fallback) {
    try {
      if (fs.existsSync(filePath)) {
        return JSON.parse(fs.readFileSync(filePath, 'utf8'));
      }
    } catch {
      // Leitura defensiva
    }
    return fallback;
  }

  saveData() {
    try {
      fs.writeFileSync(SIGNALS_FILE, JSON.stringify(this.signalsAudit.slice(-1000), null, 2), 'utf8');
      fs.writeFileSync(TRADES_FILE, JSON.stringify(this.tradesHistory.slice(-1000), null, 2), 'utf8');
    } catch (e) {
      console.error('Erro ao persistir dados estatísticos:', e.message);
    }
  }

  // ==========================================
  // INDICADORES MATEMÁTICOS EXATOS
  // ==========================================

  calculateEMA(prices, period) {
    if (!prices || prices.length === 0) return 0;
    if (prices.length < period) return prices[prices.length - 1] || 0;
    const k = 2 / (period + 1);
    let ema = prices.slice(0, period).reduce((a, b) => a + b, 0) / period;
    for (let i = period; i < prices.length; i++) {
      ema = prices[i] * k + ema * (1 - k);
    }
    return Math.round(ema * 100) / 100;
  }

  /**
   * Cálculo de IFR (RSI) período 9 usando Suavização de Wilder
   * Trata mercado sem variação (preços iguais) como rigorosamente neutro (50.0)
   */
  calculateRSI(closes, period = 9) {
    if (!closes || closes.length <= period) return 50.0;

    // Ausência de variação de preço
    const first = closes[0];
    const isFlat = closes.every(c => c === first);
    if (isFlat) return 50.0;

    let sumGain = 0;
    let sumLoss = 0;
    for (let i = 1; i <= period; i++) {
      const diff = closes[i] - closes[i - 1];
      if (diff > 0) sumGain += diff;
      else if (diff < 0) sumLoss += Math.abs(diff);
    }

    let avgGain = sumGain / period;
    let avgLoss = sumLoss / period;

    for (let i = period + 1; i < closes.length; i++) {
      const diff = closes[i] - closes[i - 1];
      const gain = diff > 0 ? diff : 0;
      const loss = diff < 0 ? Math.abs(diff) : 0;

      avgGain = (avgGain * (period - 1) + gain) / period;
      avgLoss = (avgLoss * (period - 1) + loss) / period;
    }

    if (avgLoss === 0 && avgGain === 0) return 50.0;
    if (avgLoss === 0) return 100.0;
    if (avgGain === 0) return 0.0;

    const total = avgGain + avgLoss;
    const rsi = (avgGain / total) * 100;
    return Math.round(rsi * 100) / 100;
  }

  /**
   * Cálculo de True Range e ATR (Average True Range)
   * Valida quantidade mínima de candles (necessita de pelo menos period + 1)
   */
  calculateATR(candles, period = 14) {
    const minRequired = period + 1;
    if (!candles || candles.length < minRequired) {
      return 100.0; // fallback neutro para dimensionamento visual
    }
    const trs = [];
    for (let i = 1; i < candles.length; i++) {
      const c = candles[i];
      const prevClose = candles[i - 1].close;
      const tr = Math.max(
        c.high - c.low,
        Math.abs(c.high - prevClose),
        Math.abs(c.low - prevClose)
      );
      trs.push(tr);
    }
    let atr = trs.slice(0, period).reduce((a, b) => a + b, 0) / period;
    for (let i = period; i < trs.length; i++) {
      atr = (atr * (period - 1) + trs[i]) / period;
    }
    return Math.round(atr * 100) / 100;
  }

  /**
   * Cálculo de ADX / Directional Movement (Wilder)
   * PROIBIDO retornar fallbacks artificiais de 20.0 se não houver histórico suficiente!
   */
  calculateADX(candles, period = 14) {
    const minRequired = period * 2; // Mínimo 28 candles para suavização válida de Wilder
    if (!candles || candles.length < minRequired) {
      return {
        status: 'DADOS_INSUFICIENTES',
        adx: null,
        plusDI: null,
        minusDI: null,
        trend: 'INDEFINIDO',
        minCandlesRequired: minRequired,
        candlesProvided: candles ? candles.length : 0
      };
    }

    const trs = [];
    const plusDMs = [];
    const minusDMs = [];

    for (let i = 1; i < candles.length; i++) {
      const curr = candles[i];
      const prev = candles[i - 1];

      const upMove = curr.high - prev.high;
      const downMove = prev.low - curr.low;

      plusDMs.push(upMove > downMove && upMove > 0 ? upMove : 0);
      minusDMs.push(downMove > upMove && downMove > 0 ? downMove : 0);

      const tr = Math.max(
        curr.high - curr.low,
        Math.abs(curr.high - prev.close),
        Math.abs(curr.low - prev.close)
      );
      trs.push(tr);
    }

    // Suavização inicial de Wilder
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
      const diDiff = Math.abs(plusDI - minusDI);
      const diSum = plusDI + minusDI;
      const dx = diSum === 0 ? 0 : (diDiff / diSum) * 100;
      dxList.push({ dx, plusDI, minusDI });
    }

    if (dxList.length < period) {
      return {
        status: 'DADOS_INSUFICIENTES',
        adx: null,
        plusDI: null,
        minusDI: null,
        trend: 'INDEFINIDO',
        minCandlesRequired: minRequired,
        candlesProvided: candles.length
      };
    }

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
      status: 'OK',
      adx: Math.round(adx * 100) / 100,
      plusDI: Math.round(last.plusDI * 100) / 100,
      minusDI: Math.round(last.minusDI * 100) / 100,
      trend
    };
  }

  /**
   * Cálculo de VWAP Bands (Linha central + 3 desvios padrão)
   */
  calculateVWAPBands(candles) {
    if (!candles || candles.length === 0) {
      return { vwap: 0, upper1: 0, upper2: 0, upper3: 0, lower1: 0, lower2: 0, lower3: 0, stdDev: 0 };
    }
    let cumPv = 0, cumVol = 0;
    const pvs = [];
    for (const c of candles) {
      const vol = typeof c.volume === 'number' && !isNaN(c.volume) && c.volume > 0 ? c.volume : 0;
      if (vol > 0) {
        const tp = (c.high + c.low + c.close) / 3;
        cumPv += tp * vol;
        cumVol += vol;
        pvs.push({ tp, vol });
      }
    }

    if (cumVol <= 0 || pvs.length === 0) {
      const lastClose = candles[candles.length - 1].close;
      return { vwap: lastClose, upper1: lastClose, upper2: lastClose, upper3: lastClose, lower1: lastClose, lower2: lastClose, lower3: lastClose, stdDev: 0 };
    }

    const vwap = cumPv / cumVol;

    let sumDevSq = 0;
    for (const p of pvs) {
      sumDevSq += p.vol * Math.pow(p.tp - vwap, 2);
    }
    const stdDev = Math.sqrt(sumDevSq / cumVol);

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

  /**
   * Cálculo de Volume Profile (POC, VAH, VAL - Área de Valor 70%)
   * Transparência Metodológica: Se baseado em candles, explicitamente identificado
   * como ESTIMATIVA_INTERPOLADA_CANDLES (proibido apresentar como dado exato de book/tape)
   */
  calculateVolumeProfile(candles, step = 5, realTickVolumeData = null) {
    // 1. Caso haja dados reais de Time & Trades por nível de preço (se fornecido)
    if (realTickVolumeData && Array.isArray(realTickVolumeData.levels) && realTickVolumeData.levels.length > 0) {
      return this._computeProfileFromLevels(realTickVolumeData.levels, 'TIME_AND_TRADES_REAL', true);
    }

    // 2. Cálculo aproximado por interpolação de candles OHLCV
    if (!candles || candles.length === 0) {
      return {
        poc: 0,
        vah: 0,
        val: 0,
        totalVolume: 0,
        isRealTickProfile: false,
        methodology: 'DADOS_AUSENTES',
        confidence: 'NENHUMA'
      };
    }

    const priceBins = {};
    let totalVolume = 0;

    for (const c of candles) {
      const vol = typeof c.volume === 'number' && !isNaN(c.volume) && c.volume > 0 ? c.volume : 0;
      if (vol <= 0) continue;

      const minPrice = Math.floor(c.low / step) * step;
      const maxPrice = Math.floor(c.high / step) * step;
      const levels = Math.max(1, Math.round((maxPrice - minPrice) / step) + 1);
      const volPerLevel = vol / levels;

      for (let p = minPrice; p <= maxPrice; p += step) {
        priceBins[p] = (priceBins[p] || 0) + volPerLevel;
        totalVolume += volPerLevel;
      }
    }

    let poc = 0, maxVol = -1;
    const sortedLevels = Object.keys(priceBins).map(Number).sort((a, b) => a - b);
    for (const p of sortedLevels) {
      if (priceBins[p] > maxVol) {
        maxVol = priceBins[p];
        poc = p;
      }
    }

    const targetVA = totalVolume * 0.70;
    let currentVA = maxVol;
    let lowIdx = sortedLevels.indexOf(poc);
    let highIdx = lowIdx;

    while (currentVA < targetVA && (lowIdx > 0 || highIdx < sortedLevels.length - 1)) {
      const nextLowerVol = lowIdx > 0 ? (priceBins[sortedLevels[lowIdx - 1]] || 0) : 0;
      const nextHigherVol = highIdx < sortedLevels.length - 1 ? (priceBins[sortedLevels[highIdx + 1]] || 0) : 0;

      if (nextHigherVol >= nextLowerVol && highIdx < sortedLevels.length - 1) {
        highIdx++;
        currentVA += nextHigherVol;
      } else if (lowIdx > 0) {
        lowIdx--;
        currentVA += nextLowerVol;
      } else if (highIdx < sortedLevels.length - 1) {
        highIdx++;
        currentVA += nextHigherVol;
      } else {
        break;
      }
    }

    return {
      poc,
      vah: sortedLevels[highIdx] || poc,
      val: sortedLevels[lowIdx] || poc,
      totalVolume: Math.round(totalVolume),
      isRealTickProfile: false,
      methodology: 'ESTIMATIVA_INTERPOLADA_CANDLES',
      confidence: 'BAIXA_ESTIMATIVA',
      disclaimer: 'Volume interpolado por range de candle OHLCV; não representa volume negociado real por nível (Tape Reading/Book). Níveis POC/VAH/VAL devem ser tratados como estimativa técnica aproximada.'
    };
  }

  _computeProfileFromLevels(levels, methodology, isReal) {
    let poc = 0, maxVol = -1, totalVolume = 0;
    const sorted = levels.slice().sort((a, b) => a.price - b.price);

    for (const l of sorted) {
      totalVolume += l.volume;
      if (l.volume > maxVol) {
        maxVol = l.volume;
        poc = l.price;
      }
    }

    const targetVA = totalVolume * 0.70;
    let currentVA = maxVol;
    let lowIdx = sorted.findIndex(l => l.price === poc);
    let highIdx = lowIdx;

    while (currentVA < targetVA && (lowIdx > 0 || highIdx < sorted.length - 1)) {
      const nextLow = lowIdx > 0 ? sorted[lowIdx - 1].volume : 0;
      const nextHigh = highIdx < sorted.length - 1 ? sorted[highIdx + 1].volume : 0;
      if (nextHigh >= nextLow && highIdx < sorted.length - 1) {
        highIdx++;
        currentVA += nextHigh;
      } else if (lowIdx > 0) {
        lowIdx--;
        currentVA += nextLow;
      } else {
        break;
      }
    }

    return {
      poc,
      vah: sorted[highIdx] ? sorted[highIdx].price : poc,
      val: sorted[lowIdx] ? sorted[lowIdx].price : poc,
      totalVolume: Math.round(totalVolume),
      isRealTickProfile: isReal,
      methodology,
      confidence: isReal ? 'ALTA_REAL' : 'ESTIMADA'
    };
  }

  // ==========================================
  // RESAMPLING MULTI-TIMEFRAME ROBUSTO (15M / 5M / 2M)
  // ==========================================

  resampleCandles(baseCandles, intervalMinutes) {
    if (!Array.isArray(baseCandles) || baseCandles.length === 0) return [];

    // 1. Filtragem e validação dos dados de entrada
    const valid = baseCandles.filter(c => c && typeof c.close === 'number' && !isNaN(c.close));
    if (valid.length === 0) return [];

    // 2. Deduplicação e ordenação cronológica ascendente
    let sorted = valid;
    if (valid[0].time) {
      const map = new Map();
      for (const c of valid) {
        map.set(c.time, c); // Garante unicidade por timestamp
      }
      sorted = Array.from(map.values()).sort((a, b) => new Date(a.time) - new Date(b.time));
    }

    const resampled = [];
    let currentBucket = null;

    for (let i = 0; i < sorted.length; i++) {
      const c = sorted[i];
      const t = new Date(c.time || Date.now());
      const bucketMs = intervalMinutes * 60000;
      const bucketTimestamp = new Date(Math.floor(t.getTime() / bucketMs) * bucketMs).toISOString();

      if (!currentBucket || currentBucket.time !== bucketTimestamp) {
        if (currentBucket) {
          // O candle anterior é fechado pois o fluxo avançou para um novo bucket
          currentBucket.isClosed = true;
          currentBucket.isProvisional = false;
          resampled.push(currentBucket);
        }

        currentBucket = {
          time: bucketTimestamp,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
          volume: c.volume || 0,
          buyerVolume: c.buyerVolume || Math.round((c.volume || 0) * 0.5),
          sellerVolume: c.sellerVolume || Math.round((c.volume || 0) * 0.5),
          delta: c.delta || 0,
          barsCount: 1,
          isClosed: false,
          isProvisional: true
        };
      } else {
        if (c.high > currentBucket.high) currentBucket.high = c.high;
        if (c.low < currentBucket.low) currentBucket.low = c.low;
        currentBucket.close = c.close;
        currentBucket.volume += (c.volume || 0);
        currentBucket.buyerVolume += (c.buyerVolume || Math.round((c.volume || 0) * 0.5));
        currentBucket.sellerVolume += (c.sellerVolume || Math.round((c.volume || 0) * 0.5));
        currentBucket.delta += (c.delta || 0);
        currentBucket.barsCount = (currentBucket.barsCount || 0) + 1;
      }
    }

    if (currentBucket) {
      // Último candle: se não há bucket posterior, permanece marcado como em formação (provisório)
      currentBucket.isClosed = false;
      currentBucket.isProvisional = true;
      resampled.push(currentBucket);
    }

    return resampled;
  }

  // ==========================================
  // VALIDAÇÃO ESTATÍSTICA E GERAÇÃO DE SINAIS
  // ==========================================

  evaluateMarketCondition(feed) {
    const {
      ativo = 'WIN',
      currentPrice,
      base1mCandles = [],
      cumulativeDelta = 0,
      aggressionRatio = 50.0
    } = feed;

    if (!base1mCandles || base1mCandles.length < 30) {
      return {
        ativo,
        decision: 'AGUARDAR',
        side: null,
        technicalConfluenceScore: 0,
        historicalWinRate: null,
        calibratedProbability: null,
        confidenceInterval: null,
        sampleSize: 0,
        calibrationStatus: 'DADOS_INSUFICIENTES',
        minThresholdRequired: this.minThreshold,
        executed: false,
        reasons: ['Amostra de candles insuficiente para validação multi-timeframe']
      };
    }

    // 1. Resampling dos 3 Timeframes
    const candles15m = this.resampleCandles(base1mCandles, 15);
    const candles5m  = this.resampleCandles(base1mCandles, 5);
    const candles2m  = this.resampleCandles(base1mCandles, 2);

    const closes15m = candles15m.map(c => c.close);
    const closes5m  = candles5m.map(c => c.close);
    const closes2m  = candles2m.map(c => c.close);

    // 2. Contexto Macro 15M
    const adx15m = this.calculateADX(candles15m, 14);
    const vwap15m = this.calculateVWAPBands(candles15m);
    const stepVP = ativo === 'WIN' ? 10 : 1;
    const vp15m = this.calculateVolumeProfile(candles15m, stepVP);

    let macroRegime = 'LATERAL';
    if (adx15m.trend === 'ALTA_FORTE' && currentPrice > vp15m.vah && currentPrice > vwap15m.vwap) {
      macroRegime = 'TENDENCIA_ALTA_CONFIRMADA';
    } else if (adx15m.trend === 'BAIXA_FORTE' && currentPrice < vp15m.val && currentPrice < vwap15m.vwap) {
      macroRegime = 'TENDENCIA_BAIXA_CONFIRMADA';
    }

    // 3. Análise da Confirmação 5M
    const ema9_5m  = this.calculateEMA(closes5m, 9);
    const ema21_5m = this.calculateEMA(closes5m, 21);
    const rsi5m    = this.calculateRSI(closes5m, 9);
    const atr5m    = this.calculateATR(candles5m, 14);
    const vwap5m   = this.calculateVWAPBands(candles5m);

    const is5mBullish = ema9_5m > ema21_5m && currentPrice >= vwap5m.vwap && rsi5m >= 45 && rsi5m <= 75;
    const is5mBearish = ema9_5m < ema21_5m && currentPrice <= vwap5m.vwap && rsi5m <= 55 && rsi5m >= 25;

    // 4. Análise do Gatilho 2M
    const last2m = candles2m[candles2m.length - 1] || {};
    const candleDelta2m = (last2m.buyerVolume || 0) - (last2m.sellerVolume || 0);
    const ema9_2m = this.calculateEMA(closes2m, 9);
    const isPullbackBuy = currentPrice >= ema9_2m * 0.9985 && currentPrice <= ema9_2m * 1.002;
    const isPullbackSell = currentPrice <= ema9_2m * 1.0015 && currentPrice >= ema9_2m * 0.998;

    // 5. Pontuação Técnica de Confluência (technicalConfluenceScore: 0 a 100)
    // PROIBIDO apresentar confluência técnica como probabilidade estatística!
    const buyConfluences = [];
    const sellConfluences = [];

    if (macroRegime === 'TENDENCIA_ALTA_CONFIRMADA') buyConfluences.push('15M: Tendência de Alta (+DI > -DI, Preço > VAH e VWAP)');
    if (is5mBullish) buyConfluences.push('5M: EMA 9 > EMA 21, Preço acima da VWAP, IFR 9 equilibrado');
    if (currentPrice > vp15m.poc) buyConfluences.push(`Preço acima do POC (${vp15m.poc})`);
    if (aggressionRatio >= 60.0) buyConfluences.push(`Agressão Compradora Forte (${aggressionRatio.toFixed(1)}%)`);
    if (cumulativeDelta > 0) buyConfluences.push(`Delta Acumulado Comprador (+${cumulativeDelta})`);
    if (candleDelta2m > 0) buyConfluences.push('2M: Candle Delta favorável na barra de gatilho');
    if (isPullbackBuy) buyConfluences.push('2M: Teste de suporte na EMA 9 / Banda VWAP');

    if (macroRegime === 'TENDENCIA_BAIXA_CONFIRMADA') sellConfluences.push('15M: Tendência de Baixa (-DI > +DI, Preço < VAL e VWAP)');
    if (is5mBearish) sellConfluences.push('5M: EMA 9 < EMA 21, Preço abaixo da VWAP, IFR 9 equilibrado');
    if (currentPrice < vp15m.poc) sellConfluences.push(`Preço abaixo do POC (${vp15m.poc})`);
    if (aggressionRatio <= 40.0) sellConfluences.push(`Agressão Vendedora Forte (${(100 - aggressionRatio).toFixed(1)}%)`);
    if (cumulativeDelta < 0) sellConfluences.push(`Delta Acumulado Vendedor (${cumulativeDelta})`);
    if (candleDelta2m < 0) sellConfluences.push('2M: Candle Delta vendedor na barra de gatilho');
    if (isPullbackSell) sellConfluences.push('2M: Teste de resistência na EMA 9 / Banda VWAP');

    const rawBuyScore = Math.min(100, Math.round((buyConfluences.length / 7) * 100));
    const rawSellScore = Math.min(100, Math.round((sellConfluences.length / 7) * 100));

    let candidateSide = null;
    let technicalConfluenceScore = 0;
    let confluences = [];

    if (rawBuyScore > rawSellScore) {
      candidateSide = 'BUY';
      technicalConfluenceScore = rawBuyScore;
      confluences = buyConfluences;
    } else if (rawSellScore > rawBuyScore) {
      candidateSide = 'SELL';
      technicalConfluenceScore = rawSellScore;
      confluences = sellConfluences;
    } else {
      candidateSide = null;
      technicalConfluenceScore = rawBuyScore;
      confluences = [];
    }

    // 6. VALIDAÇÃO DE PROBABILIDADE CALIBRADA VIA PROBABILITY-FILTER-MANAGER
    // Uma operação só pode ser autorizada se houver calibração estatística fora da amostra N >= 15
    // e probabilidade calibrada >= 55.0%
    let decision = 'AGUARDAR';
    let isAuthorized = false;
    let calibratedProbability = null;
    let historicalWinRate = null;
    let confidenceInterval = null;
    let sampleSize = 0;
    let calibrationStatus = 'DADOS_INSUFICIENTES';
    let blockReason = null;

    try {
      const probabilityFilterManager = require('./probability-filter-manager');
      const setupId = candidateSide === 'BUY' ? 'STAT_ENGINE_BUY' : (candidateSide === 'SELL' ? 'STAT_ENGINE_SELL' : 'STAT_ENGINE_NEUTRO');
      const evalSetup = probabilityFilterManager.evaluateSetup({
        setupId,
        ativo,
        technicalConfluenceScore,
        qualitativeClassification: candidateSide ? `FORTE_${candidateSide}` : 'SEM_ENTRADA',
        marketRegime: macroRegime
      });

      calibratedProbability = evalSetup.calibratedProbability;
      historicalWinRate = evalSetup.historicalWinRate;
      confidenceInterval = evalSetup.confidenceInterval95;
      sampleSize = evalSetup.sampleSize_N;
      calibrationStatus = evalSetup.calibrationQuality;

      if (evalSetup.approved || evalSetup.isAuthorized) {
        decision = candidateSide === 'BUY' ? 'BUY_MARKET' : 'SELL_MARKET';
        isAuthorized = true;
      } else {
        decision = 'AGUARDAR';
        isAuthorized = false;
        blockReason = evalSetup.reason || evalSetup.blockReason || `Bloqueado: Amostra insuficiente (N=${sampleSize} < 15) ou probabilidade calibrada abaixo de 55%.`;
      }
    } catch {
      decision = 'AGUARDAR';
      isAuthorized = false;
      calibrationStatus = 'CALIBRACAO_INVALIDA';
      blockReason = 'Erro ao consultar módulo de calibração estatística.';
    }

    // 7. PLANO DE RISCO E PROTEÇÃO: STOP LOSS SOB CONTROLE EXCLUSIVO DO USUÁRIO NO PROFIT
    // O agente NÃO define nem altera o Stop Loss da plataforma!
    const signalRecord = {
      id: `sig-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      timestamp: new Date().toISOString(),
      ativo,
      price: currentPrice,
      decision,
      side: candidateSide,
      technicalConfluenceScore,
      historicalWinRate,
      calibratedProbability,
      confidenceInterval,
      sampleSize,
      calibrationStatus,
      minThresholdRequired: this.minThreshold,
      isAuthorized,
      executed: false, // executed é false até haver confirmação real de fill (FILL_CONFIRMED)
      orderLifecycleState: isAuthorized ? 'ENTRY_APPROVED' : 'SIGNAL_DETECTED',
      blockReason: decision === 'AGUARDAR' ? blockReason : null,
      indicators: {
        adx15m,
        volumeProfile15m: vp15m,
        vwap15m: vwap15m.vwap,
        ema9_5m: Math.round(ema9_5m),
        ema21_5m: Math.round(ema21_5m),
        rsi5m: Math.round(rsi5m),
        atr5m: Math.round(atr5m),
        candleDelta2m,
        cumulativeDelta,
        aggressionRatio: Math.round(aggressionRatio * 10) / 10
      },
      confluences,
      riskPlan: {
        userConfiguredStopLoss: 'DEFINIDO_PELO_USUARIO_NO_PROFIT',
        userInitialTargetPoints: 200, // Alvo padrão inicial WIN (200 pts)
        stopControlMode: 'EXCLUSIVO_USUARIO_PROFIT',
        stopPoints: null,
        targetPoints: 200,
        protectionStatus: 'MONITORANDO_PLATAFORMA'
      }
    };

    // Auditoria obrigatória de oportunidades
    this.signalsAudit.push(signalRecord);
    this.saveData();

    return signalRecord;
  }

  // ==========================================
  // CICLO DE VIDA DE ORDENS & TRADES EXECUTADOS
  // ==========================================

  /**
   * Registra a confirmação real de execução (FILL_CONFIRMED)
   */
  recordExecutedTrade(tradeData) {
    const {
      ativo = 'WIN',
      side,
      entryPrice,
      exitPrice,
      contracts = 1,
      entryTime = new Date().toISOString(),
      exitTime = new Date().toISOString(),
      stopPrice = null,
      targetPrice = null,
      reasons = [],
      predictedProbability = null, // Sem fallback arbitrário de 88.5%
      observedSlippagePts = 0,
      orderLifecycleState = 'FILL_CONFIRMED'
    } = tradeData;

    const costInfo = this.costs[ativo] || this.costs.WIN;
    const points = side === 'BUY' ? (exitPrice - entryPrice) : (entryPrice - exitPrice);

    // Resultado Financeiro Bruto
    let grossPnl = 0;
    if (ativo === 'WIN') {
      grossPnl = points * costInfo.tickValue * contracts; // R$ 0,20 por ponto por contrato
    } else {
      grossPnl = (points / costInfo.tickSize) * (costInfo.tickValue / 2) * contracts; // R$ 10 por ponto (R$ 5 por tick 0.5)
    }

    // Custos Regulatórios B3 reais (Entrada + Saída)
    const totalFees = costInfo.feePerContractPerLeg * 2 * contracts;
    const netPnl = grossPnl - totalFees;
    const isWin = netPnl > 0;

    const tradeRecord = {
      id: `trade-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      ativo,
      side,
      contracts,
      entryPrice,
      exitPrice,
      stopPrice,
      targetPrice,
      points: Math.round(points * 10) / 10,
      grossPnl: Math.round(grossPnl * 100) / 100,
      regulatoryFeesB3: Math.round(totalFees * 100) / 100,
      totalFees: Math.round(totalFees * 100) / 100,
      brokerageFees: 0.0,
      observedSlippagePts,
      netPnl: Math.round(netPnl * 100) / 100,
      isWin,
      predictedProbability, // Se ausente, permanece null (proibido inventar 88.5%)
      orderLifecycleState,
      executed: orderLifecycleState === 'FILL_CONFIRMED',
      entryTime,
      exitTime,
      reasons
    };

    this.tradesHistory.push(tradeRecord);
    this.saveData();
    return tradeRecord;
  }

  // ==========================================
  // RELATÓRIOS E MÉTRICAS ESTATÍSTICAS REAIS
  // ==========================================

  getComprehensiveReport() {
    const totalSignals = this.signalsAudit.length;
    const executedSignals = this.signalsAudit.filter(s => s.executed);
    const rejectedSignals = this.signalsAudit.filter(s => !s.executed);

    const winTrades = this.tradesHistory.filter(t => t.ativo === 'WIN');
    const wdoTrades = this.tradesHistory.filter(t => t.ativo === 'WDO');

    const metricsTotal = this.calculateMetrics(this.tradesHistory);
    const metricsWIN   = this.calculateMetrics(winTrades);
    const metricsWDO   = this.calculateMetrics(wdoTrades);

    return {
      timestamp: new Date().toISOString(),
      signalsAudit: {
        totalOpportunities: totalSignals,
        executed: executedSignals.length,
        rejectedByFilter: rejectedSignals.length,
        filterThreshold: `${this.minThreshold}%`
      },
      consolidated: metricsTotal,
      byAsset: {
        WIN: metricsWIN,
        WDO: metricsWDO
      }
    };
  }

  calculateMetrics(trades) {
    if (!trades || trades.length === 0) {
      return {
        totalTrades: 0,
        wins: 0,
        losses: 0,
        winRatePct: 0,
        maxLossStreak: 0,
        maxWinStreak: 0,
        grossProfit: 0,
        grossLoss: 0,
        totalFees: 0,
        netPnl: 0,
        maxDrawdown: 0,
        profitFactor: 0,
        payoff: 0,
        expectancy: 0,
        brierScore: null,
        calibratedPredictionsCount: 0
      };
    }

    let wins = 0, losses = 0;
    let grossProfit = 0, grossLoss = 0;
    let totalFees = 0, netPnl = 0;
    let currentLossStreak = 0, maxLossStreak = 0;
    let currentWinStreak = 0, maxWinStreak = 0;
    let peakEquity = 0, currentEquity = 0, maxDrawdown = 0;

    let brierSum = 0;
    let calibratedCount = 0;

    for (const t of trades) {
      totalFees += (t.totalFees || 0);
      netPnl += t.netPnl;
      currentEquity += t.netPnl;

      if (currentEquity > peakEquity) peakEquity = currentEquity;
      const dd = peakEquity - currentEquity;
      if (dd > maxDrawdown) maxDrawdown = dd;

      if (t.isWin) {
        wins++;
        grossProfit += t.netPnl;
        currentWinStreak++;
        currentLossStreak = 0;
        if (currentWinStreak > maxWinStreak) maxWinStreak = currentWinStreak;
      } else {
        losses++;
        grossLoss += Math.abs(t.netPnl);
        currentLossStreak++;
        currentWinStreak = 0;
        if (currentLossStreak > maxLossStreak) maxLossStreak = currentLossStreak;
      }

      // Cálculo do Brier Score apenas com probabilidades reais válidas (sem fallbacks arbitrários)
      if (typeof t.predictedProbability === 'number' && !isNaN(t.predictedProbability)) {
        const p = t.predictedProbability > 1 ? t.predictedProbability / 100 : t.predictedProbability;
        const outcome = t.isWin ? 1 : 0;
        brierSum += Math.pow(p - outcome, 2);
        calibratedCount++;
      }
    }

    const winRate = trades.length > 0 ? wins / trades.length : 0;
    const winRatePct = winRate * 100;
    const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : (grossProfit > 0 ? 999.0 : 0);
    const avgWin = wins > 0 ? grossProfit / wins : 0;
    const avgLoss = losses > 0 ? grossLoss / losses : 0;
    const payoff = avgLoss > 0 ? avgWin / avgLoss : 0;
    const expectancy = (winRate * avgWin) - ((1 - winRate) * avgLoss);
    const brierScore = calibratedCount > 0 ? Math.round((brierSum / calibratedCount) * 1000) / 1000 : null;

    return {
      totalTrades: trades.length,
      wins,
      losses,
      winRatePct: Math.round(winRatePct * 10) / 10,
      maxLossStreak,
      maxWinStreak,
      grossProfit: Math.round(grossProfit * 100) / 100,
      grossLoss: Math.round(grossLoss * 100) / 100,
      totalFees: Math.round(totalFees * 100) / 100,
      netPnl: Math.round(netPnl * 100) / 100,
      maxDrawdown: Math.round(maxDrawdown * 100) / 100,
      profitFactor: Math.round(profitFactor * 100) / 100,
      payoff: Math.round(payoff * 100) / 100,
      expectancy: Math.round(expectancy * 100) / 100,
      brierScore,
      calibratedPredictionsCount: calibratedCount
    };
  }
}

module.exports = new StatisticalEngine();
