/**
 * candle-signal-validator.js
 * Valida sinais da regra de coloração do usuário (Candle VERDE = Compra, Candle VERMELHO = Venda)
 * cruzando com os demais indicadores visíveis na tela do ProfitPro:
 * VWAP Diária, EMA 9, EMA 21, EMA 200, Frasson ATR, IFR (RSI) Estocástico, Cumulative Delta e Volume.
 */

class CandleSignalValidator {
  constructor() {
    this.minConfirmScore = 45;
    this.executedBuckets = new Set();
  }

  getCandleBucketKey(side, now = new Date()) {
    const bucket2m = Math.floor(now.getMinutes() / 2) * 2;
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(bucket2m).padStart(2, '0');
    return `${now.toISOString().slice(0, 10)}_${hh}:${mm}_${side}`;
  }

  markExecuted(bucketKey) {
    if (bucketKey) this.executedBuckets.add(bucketKey);
  }

  validate({ candleColorSignal, currentPrice, platformIndicators = {}, cumulativeDelta = 0, aggressionRatio = 50, now = new Date() }) {
    const color = candleColorSignal && candleColorSignal.color ? String(candleColorSignal.color).toUpperCase() : 'NEUTRAL';
    if (color !== 'GREEN' && color !== 'RED') {
      return { approved: false, side: 'NONE', score: 0, status: 'AGUARDANDO_CANDLE_COLORIDO', reasons: ['Último candle sem coloração verde/vermelha.'] };
    }

    const side = color === 'GREEN' ? 'BUY' : 'SELL';
    const bucketKey = this.getCandleBucketKey(side, now);
    if (this.executedBuckets.has(bucketKey)) {
      return { approved: false, side, score: 0, status: 'CANDLE_JA_EXECUTADO', bucketKey, reasons: [`Sinal ${side} já executado neste candle (${bucketKey}).`] };
    }

    const price = Number(currentPrice || 0);
    const pi = platformIndicators || {};
    const vwap = Number(pi.vwapDaily || pi.vwap || 0);
    const ema9 = Number(pi.ema9 || 0);
    const ema21 = Number(pi.ema21 || 0);
    const ema200 = Number(pi.ema200 || 0);
    const atrUpper = Number(pi.atrUpper || 0);
    const atrLower = Number(pi.atrLower || 0);
    const stochRaw = (pi.stochRsi != null && Number(pi.stochRsi) >= 0)
      ? Number(pi.stochRsi)
      : ((pi.rsi != null && Number(pi.rsi) > 0) ? Number(pi.rsi) : null);
    const stochNorm = stochRaw != null ? (stochRaw > 1.05 ? stochRaw / 100 : stochRaw) : null;
    const delta = Number(cumulativeDelta || 0);
    const aggr = Number(aggressionRatio ?? 50);

    let score = 0;
    const reasons = [];
    const vetoes = [];
    const breakdown = {};

    if (side === 'BUY') {
      // 1. EMA 9 / EMA 21 (25 pts)
      if ((ema9 > 0 && ema21 > 0 && (ema9 >= ema21 || price > ema21)) || (ema9 > 0 && ema21 <= 0 && price >= ema9)) {
        score += 25;
        breakdown.ema = 'OK (+25)';
        reasons.push(`EMA9 (${ema9}) / Preço (${price}) alinhados para compra vs EMA21 (${ema21}).`);
      } else {
        breakdown.ema = 'CONTRA (0)';
        reasons.push(`EMA9 (${ema9}) abaixo de EMA21 (${ema21}) e preço abaixo da EMA21.`);
      }

      // 2. VWAP Diária (25 pts)
      if (vwap > 0 && price >= vwap) {
        score += 25;
        breakdown.vwap = 'OK (+25)';
        reasons.push(`Preço (${price}) acima da VWAP (${vwap}).`);
      } else if (vwap > 0) {
        breakdown.vwap = 'ABAIXO (0)';
        reasons.push(`Preço (${price}) abaixo da VWAP (${vwap}).`);
      }

      // 3. Cumulative Delta / Agressão (25 pts)
      if (delta >= 0 || aggr >= 52) {
        score += 25;
        breakdown.delta = 'OK (+25)';
        reasons.push(`Fluxo/Delta comprador confirmando (Delta=${delta}, Agressão=${aggr.toFixed(1)}%).`);
      } else {
        breakdown.delta = 'CONTRA (0)';
        if (delta < 0 && aggr <= 40) {
          vetoes.push(`VETO_DELTA_CONTRA_COMPRA: Candle VERDE rejeitado — fluxo fortemente vendedor (Delta=${delta}, Agressão=${aggr.toFixed(1)}%).`);
        }
      }

      // 4. IFR Estocástico + Frasson ATR (15 pts)
      if (atrUpper > 0 && price > atrUpper + 50) {
        vetoes.push(`VETO_ESTICADO_COMPRA: Preço (${price}) já esticado acima do Frasson ATR superior (${atrUpper}).`);
        breakdown.atrStoch = 'ESTICADO (0)';
      } else if (stochNorm === null || stochNorm <= 0.88) {
        score += 15;
        breakdown.atrStoch = 'OK (+15)';
      } else {
        breakdown.atrStoch = 'SOBRECOMPRADO (0)';
        reasons.push(`IFR Estocástico em extremo superior (${stochNorm.toFixed(2)}).`);
      }

      // 5. EMA 200 (10 pts)
      if (ema200 > 0 && price >= ema200) {
        score += 10;
        breakdown.ema200 = 'OK (+10)';
      } else {
        breakdown.ema200 = 'NEUTRO (0)';
      }
    } else {
      // SELL (Candle VERMELHO)
      // 1. EMA 9 / EMA 21 (25 pts)
      if ((ema9 > 0 && ema21 > 0 && (ema9 <= ema21 || price < ema21)) || (ema9 > 0 && ema21 <= 0 && price <= ema9)) {
        score += 25;
        breakdown.ema = 'OK (+25)';
        reasons.push(`EMA9 (${ema9}) / Preço (${price}) alinhados para venda vs EMA21 (${ema21}).`);
      } else {
        breakdown.ema = 'CONTRA (0)';
        reasons.push(`EMA9 (${ema9}) acima de EMA21 (${ema21}) e preço acima da EMA21.`);
      }

      // 2. VWAP Diária (25 pts)
      if (vwap > 0 && price <= vwap) {
        score += 25;
        breakdown.vwap = 'OK (+25)';
        reasons.push(`Preço (${price}) abaixo da VWAP (${vwap}).`);
      } else if (vwap > 0) {
        breakdown.vwap = 'ACIMA (0)';
        reasons.push(`Preço (${price}) acima da VWAP (${vwap}).`);
      }

      // 3. Cumulative Delta / Agressão (25 pts)
      if (delta <= 0 || aggr <= 48) {
        score += 25;
        breakdown.delta = 'OK (+25)';
        reasons.push(`Fluxo/Delta vendedor confirmando (Delta=${delta}, Agressão=${aggr.toFixed(1)}%).`);
      } else {
        breakdown.delta = 'CONTRA (0)';
        if (delta > 0 && aggr >= 60) {
          vetoes.push(`VETO_DELTA_CONTRA_VENDA: Candle VERMELHO rejeitado — fluxo fortemente comprador (Delta=${delta}, Agressão=${aggr.toFixed(1)}%).`);
        }
      }

      // 4. IFR Estocástico + Frasson ATR (15 pts)
      if (atrLower > 0 && price < atrLower - 50) {
        vetoes.push(`VETO_ESTICADO_VENDA: Preço (${price}) já esticado abaixo do Frasson ATR inferior (${atrLower}).`);
        breakdown.atrStoch = 'ESTICADO (0)';
      } else if (stochNorm === null || stochNorm >= 0.12) {
        score += 15;
        breakdown.atrStoch = 'OK (+15)';
      } else {
        breakdown.atrStoch = 'SOBREVENDIDO (0)';
        reasons.push(`IFR Estocástico em extremo inferior (${stochNorm.toFixed(2)}).`);
      }

      // 5. EMA 200 (10 pts)
      if (ema200 > 0 && price <= ema200) {
        score += 10;
        breakdown.ema200 = 'OK (+10)';
      } else {
        breakdown.ema200 = 'NEUTRO (0)';
      }
    }

    if (vetoes.length > 0) {
      return {
        approved: false,
        side,
        score,
        bucketKey,
        status: 'CANDLE_COLORIDO_VETADO',
        reasons: [...vetoes, ...reasons],
        breakdown
      };
    }

    if (score < this.minConfirmScore) {
      return {
        approved: false,
        side,
        score,
        bucketKey,
        status: 'CONFLUENCIA_INDICADORES_INSUFICIENTE',
        reasons: [`Candle ${color} (${side}) bloqueado: confirmação dos indicadores (${score}/100) abaixo do mínimo (${this.minConfirmScore}).`, ...reasons],
        breakdown
      };
    }

    return {
      approved: true,
      side,
      score,
      bucketKey,
      status: 'APROVADO_CANDLE_COLORIDO',
      reasons: [`Candle ${color} (${side}) CONFIRMADO pelos indicadores (${score}/100).`, ...reasons],
      breakdown
    };
  }
}

module.exports = new CandleSignalValidator();
module.exports.CandleSignalValidator = CandleSignalValidator;
