/**
 * pattern-learning-ai.js
 * Motor de Reconhecimento de Padrões Price Action + Aprendizado Contínuo por Padrão/Regime.
 *
 * Detecta padrões institucionais multi-candle (sem depender apenas de cruzamento de indicadores):
 * - ENGULFING_BULL / ENGULFING_BEAR (Engolfo de força)
 * - PIN_BAR_REJECTION_BULL / PIN_BAR_REJECTION_BEAR (Rejeição institucional / Martelo / Estrela)
 * - HIGHER_LOW_PULLBACK / LOWER_HIGH_PULLBACK (Pivô a favor da tendência após pullback)
 * - FAILED_BREAKOUT_TRAP_BULL / FAILED_BREAKOUT_TRAP_BEAR (Liquidity Sweep / Al Brooks)
 * - BREAKOUT_CONTINUATION_BULL / BREAKOUT_CONTINUATION_BEAR (Rompimento limpo de range)
 * - VWAP_RECLAIM_BULL / VWAP_RECLAIM_BEAR (Reconquista / Perda limpa da VWAP)
 *
 * Aprende com cada WIN e LOSS por (ativo, padrão, regime), ajustando o peso de confiança
 * e pausando automaticamente padrões que performam mal na prática.
 */

const fs = require('fs');
const path = require('path');

const MEMORY_PATH = path.join(__dirname, '..', 'data', 'pattern-learning-memory.json');

class PatternLearningAI {
  constructor() {
    this.memory = this._load();
  }

  _load() {
    try {
      if (fs.existsSync(MEMORY_PATH)) {
        const parsed = JSON.parse(fs.readFileSync(MEMORY_PATH, 'utf8'));
        if (parsed && typeof parsed === 'object' && parsed.stats) return parsed;
      }
    } catch { /* fallback */ }
    return {
      updatedAt: new Date().toISOString(),
      totalLearnedTrades: 0,
      stats: {}, // key: `${ativo}::${pattern}::${regime}` -> { trades, wins, losses, netPts, winRatePct, expectancyPts, weightDelta, paused }
      recentPatterns: []
    };
  }

  _save() {
    try {
      this.memory.updatedAt = new Date().toISOString();
      fs.writeFileSync(MEMORY_PATH, JSON.stringify(this.memory, null, 2), 'utf8');
    } catch { /* non-blocking */ }
  }

  /**
   * Detecta o padrão Price Action predominante nos últimos candles reais + localização (EMA9/EMA21/VWAP).
   */
  detect({ ativo = 'WDO', candles = [], currentPrice = 0, vwap = 0, ema9 = 0, ema21 = 0, atr = 4 }) {
    const isWdo = ativo === 'WDO';
    const minBody = isWdo ? 0.5 : 20;
    const safeAtr = Math.max(isWdo ? 2.0 : 60, Number(atr || (isWdo ? 4.0 : 120)));

    if (!Array.isArray(candles) || candles.length < 4) {
      return { pattern: 'NONE', side: 'WAIT', strength: 0, reason: 'Aguardando formação de >= 4 candles para leitura de padrão.' };
    }

    const recent = candles.slice(-8);
    const curr = recent[recent.length - 1];
    const prev = recent[recent.length - 2];
    const prev2 = recent[recent.length - 3];

    const cOpen = Number(curr.open || currentPrice);
    const cClose = Number(curr.close || currentPrice);
    const cHigh = Number(curr.high || Math.max(cOpen, cClose));
    const cLow = Number(curr.low || Math.min(cOpen, cClose));
    const cBody = Math.abs(cClose - cOpen);
    const cRange = Math.max(0.01, cHigh - cLow);
    const cBull = cClose > cOpen;
    const cBear = cClose < cOpen;
    const upperWick = Math.max(0, cHigh - Math.max(cOpen, cClose));
    const lowerWick = Math.max(0, Math.min(cOpen, cClose) - cLow);

    const pOpen = Number(prev.open || cOpen);
    const pClose = Number(prev.close || cClose);
    const pHigh = Number(prev.high || Math.max(pOpen, pClose));
    const pLow = Number(prev.low || Math.min(pOpen, pClose));
    const pBody = Math.abs(pClose - pOpen);
    const pRange = Math.max(0.01, pHigh - pLow);
    const pBull = pClose > pOpen;
    const pBear = pClose < pOpen;

    const p2Open = Number(prev2.open || pOpen);
    const p2Close = Number(prev2.close || pClose);
    const p2High = Number(prev2.high || Math.max(p2Open, p2Close));
    const p2Low = Number(prev2.low || Math.min(p2Open, p2Close));
    const p2Body = Math.abs(p2Close - p2Open);
    const p2Bull = p2Close > p2Open;
    const p2Bear = p2Close < p2Open;

    // Contexto prévio dos últimos 3 candles antes do atual (tendência/swing local para Martelo, Estrela Cadente, Doji)
    const pre3 = recent.slice(-4, -1);
    const pre3Move = pre3.length >= 2 ? (Number(pre3[pre3.length - 1].close || cOpen) - Number(pre3[0].open || cOpen)) : 0;
    const afterBearMove = pre3Move <= -(isWdo ? 1.5 : 60) || (pBear && Number(prev2.close || cOpen) < Number(prev2.open || cOpen));
    const afterBullMove = pre3Move >= (isWdo ? 1.5 : 60) || (pBull && Number(prev2.close || cOpen) > Number(prev2.open || cOpen));

    const prior5 = recent.slice(0, -1);
    const priorHigh = Math.max(...prior5.map(x => Number(x.high || x.close || 0)));
    const priorLow = Math.min(...prior5.map(x => Number(x.low || x.close || Infinity)));

    const candidates = [];
    const dojiMaxBody = Math.max(isWdo ? 0.25 : 10, cRange * 0.16);
    const isDoji = cRange >= (isWdo ? 1.0 : 40) && cBody <= dojiMaxBody;

    // 0A. DOJI LIBÉLULA (Dragonfly) e DOJI LÁPIDE (Gravestone) — rejeição extrema em suporte/resistência
    if (isDoji && lowerWick >= cRange * 0.55 && upperWick <= cRange * 0.20 && (afterBearMove || cLow <= priorLow + (isWdo ? 1.0 : 40))) {
      candidates.push({
        pattern: 'DOJI_DRAGONFLY_BULL',
        side: 'BUY',
        strength: 27,
        reason: `Doji Libélula (pavio inferior ${lowerWick.toFixed(1)} pts / ${(lowerWick / cRange * 100).toFixed(0)}% do range) rejeitando fundo.`
      });
    }
    if (isDoji && upperWick >= cRange * 0.55 && lowerWick <= cRange * 0.20 && (afterBullMove || cHigh >= priorHigh - (isWdo ? 1.0 : 40))) {
      candidates.push({
        pattern: 'DOJI_GRAVESTONE_BEAR',
        side: 'SELL',
        strength: 27,
        reason: `Doji Lápide (pavio superior ${upperWick.toFixed(1)} pts / ${(upperWick / cRange * 100).toFixed(0)}% do range) rejeitando topo.`
      });
    }

    // 0B. MARTELO (Hammer), MARTELO INVERTIDO e ESTRELA CADENTE (Shooting Star) com contexto de movimento
    const minWickFactor = Math.max(minBody * 1.3, cBody * 2.0);
    if (!isDoji && lowerWick >= minWickFactor && upperWick <= Math.max(cBody * 0.45, cRange * 0.18) && cClose >= (cLow + cRange * 0.62) && afterBearMove) {
      candidates.push({
        pattern: 'HAMMER_BULL',
        side: 'BUY',
        strength: 28,
        reason: `Martelo Comprador após queda (pavio inferior ${lowerWick.toFixed(1)} pts >= 2x corpo, fechamento no terço superior).`
      });
    }
    if (!isDoji && upperWick >= minWickFactor && lowerWick <= Math.max(cBody * 0.45, cRange * 0.18) && cClose <= (cHigh - cRange * 0.62) && afterBullMove) {
      candidates.push({
        pattern: 'SHOOTING_STAR_BEAR',
        side: 'SELL',
        strength: 28,
        reason: `Estrela Cadente Vendedora após alta (pavio superior ${upperWick.toFixed(1)} pts >= 2x corpo, fechamento no terço inferior).`
      });
    }
    if (!isDoji && upperWick >= minWickFactor && lowerWick <= Math.max(cBody * 0.40, cRange * 0.18) && afterBearMove && cLow <= priorLow + (isWdo ? 1.5 : 60)) {
      candidates.push({
        pattern: 'INVERTED_HAMMER_BULL',
        side: 'BUY',
        strength: 22,
        reason: `Martelo Invertido em zona de fundo (pavio superior ${upperWick.toFixed(1)} pts testando oferta após queda).`
      });
    }

    // 0C. ESTRELA DA MANHÃ (Morning Star) e ESTRELA DA TARDE (Evening Star) — 3 candles clássicos
    const starSmallBody = pBody <= Math.max(isWdo ? 1.0 : 40, pRange * 0.35);
    if (p2Bear && p2Body >= minBody * 1.5 && starSmallBody && cBull && cBody >= minBody * 1.5 && cClose >= (p2Close + p2Body * 0.5)) {
      candidates.push({
        pattern: 'MORNING_STAR_BULL',
        side: 'BUY',
        strength: 30,
        reason: `Estrela da Manhã (3 candles: força vendedora + estrela de indecisão + reversão compradora >50% da 1ª vela).`
      });
    }
    if (p2Bull && p2Body >= minBody * 1.5 && starSmallBody && cBear && cBody >= minBody * 1.5 && cClose <= (p2Close - p2Body * 0.5)) {
      candidates.push({
        pattern: 'EVENING_STAR_BEAR',
        side: 'SELL',
        strength: 30,
        reason: `Estrela da Tarde (3 candles: força compradora + estrela de indecisão + reversão vendedora >50% da 1ª vela).`
      });
    }

    // 1. ENGOLFO DE ALTA / BAIXA
    if (cBull && pBear && cBody >= minBody && cClose > pOpen && cOpen <= pClose && cBody >= pBody * 1.05) {
      candidates.push({
        pattern: 'ENGULFING_BULL',
        side: 'BUY',
        strength: 26,
        reason: `Engolfo de Alta (corpo ${cBody.toFixed(1)} pts engoliu candle anterior vendedor).`
      });
    }
    if (cBear && pBull && cBody >= minBody && cClose < pOpen && cOpen >= pClose && cBody >= pBody * 1.05) {
      candidates.push({
        pattern: 'ENGULFING_BEAR',
        side: 'SELL',
        strength: 26,
        reason: `Engolfo de Baixa (corpo ${cBody.toFixed(1)} pts engoliu candle anterior comprador).`
      });
    }

    // 2. PIN BAR / REJEIÇÃO INSTITUCIONAL (pavio >= 1.8x corpo)
    if (lowerWick >= Math.max(minBody * 1.5, cBody * 1.8) && cClose >= (cLow + cRange * 0.55)) {
      candidates.push({
        pattern: 'PIN_BAR_REJECTION_BULL',
        side: 'BUY',
        strength: 24,
        reason: `Pin Bar / Rejeição Compradora (pavio inferior ${lowerWick.toFixed(1)} pts absorvendo vendas).`
      });
    }
    if (upperWick >= Math.max(minBody * 1.5, cBody * 1.8) && cClose <= (cHigh - cRange * 0.55)) {
      candidates.push({
        pattern: 'PIN_BAR_REJECTION_BEAR',
        side: 'SELL',
        strength: 24,
        reason: `Pin Bar / Rejeição Vendedora (pavio superior ${upperWick.toFixed(1)} pts rejeitando topo).`
      });
    }

    // 3. FAILED BREAKOUT / LIQUIDITY SWEEP (Al Brooks)
    if (cLow < priorLow && cClose > priorLow && lowerWick >= minBody) {
      candidates.push({
        pattern: 'FAILED_BREAKOUT_TRAP_BULL',
        side: 'BUY',
        strength: 28,
        reason: `Armadilha de Fundo (varreu mínima ${priorLow.toFixed(1)} e devolveu fechando acima).`
      });
    }
    if (cHigh > priorHigh && cClose < priorHigh && upperWick >= minBody) {
      candidates.push({
        pattern: 'FAILED_BREAKOUT_TRAP_BEAR',
        side: 'SELL',
        strength: 28,
        reason: `Armadilha de Topo (varreu máxima ${priorHigh.toFixed(1)} e devolveu fechando abaixo).`
      });
    }

    // 4. HIGHER LOW PULLBACK / LOWER HIGH PULLBACK NA ZONA DE VALOR (EMA9/EMA21/VWAP)
    const nearBullZone = (ema9 > 0 && Math.abs(cLow - ema9) <= safeAtr * 0.65) ||
      (ema21 > 0 && Math.abs(cLow - ema21) <= safeAtr * 0.65) ||
      (vwap > 0 && Math.abs(cLow - vwap) <= safeAtr * 0.65);
    const nearBearZone = (ema9 > 0 && Math.abs(cHigh - ema9) <= safeAtr * 0.65) ||
      (ema21 > 0 && Math.abs(cHigh - ema21) <= safeAtr * 0.65) ||
      (vwap > 0 && Math.abs(cHigh - vwap) <= safeAtr * 0.65);

    if (cBull && cBody >= minBody && nearBullZone && cLow >= Number(prev2.low || 0) && cClose > pHigh) {
      candidates.push({
        pattern: 'HIGHER_LOW_PULLBACK',
        side: 'BUY',
        strength: 27,
        reason: `Pivô de Alta (fundo ascendente em pullback na zona EMA/VWAP rompendo máxima anterior).`
      });
    }
    if (cBear && cBody >= minBody && nearBearZone && cHigh <= Number(prev2.high || Infinity) && cClose < pLow) {
      candidates.push({
        pattern: 'LOWER_HIGH_PULLBACK',
        side: 'SELL',
        strength: 27,
        reason: `Pivô de Baixa (topo descendente em pullback na zona EMA/VWAP perdendo mínima anterior).`
      });
    }

    // 5. MARUBOZU (Vela de Força Institucional) & ROMPIMENTO LIMPO DE CONTINUAÇÃO
    if (cBull && cBody >= cRange * 0.75 && cBody >= safeAtr * 0.75 && upperWick <= cRange * 0.15) {
      candidates.push({
        pattern: 'MARUBOZU_BULL',
        side: 'BUY',
        strength: 25,
        reason: `Marubozu de Alta (corpo cheio ${cBody.toFixed(1)} pts = ${(cBody / cRange * 100).toFixed(0)}% do range, domínio comprador).`
      });
    }
    if (cBear && cBody >= cRange * 0.75 && cBody >= safeAtr * 0.75 && lowerWick <= cRange * 0.15) {
      candidates.push({
        pattern: 'MARUBOZU_BEAR',
        side: 'SELL',
        strength: 25,
        reason: `Marubozu de Baixa (corpo cheio ${cBody.toFixed(1)} pts = ${(cBody / cRange * 100).toFixed(0)}% do range, domínio vendedor).`
      });
    }
    if (cBull && cClose > priorHigh && cBody >= cRange * 0.55 && cBody >= minBody) {
      candidates.push({
        pattern: 'BREAKOUT_CONTINUATION_BULL',
        side: 'BUY',
        strength: 22,
        reason: `Rompimento de Alta com corpo cheio acima de ${priorHigh.toFixed(1)}.`
      });
    }
    if (cBear && cClose < priorLow && cBody >= cRange * 0.55 && cBody >= minBody) {
      candidates.push({
        pattern: 'BREAKOUT_CONTINUATION_BEAR',
        side: 'SELL',
        strength: 22,
        reason: `Rompimento de Baixa com corpo cheio abaixo de ${priorLow.toFixed(1)}.`
      });
    }

    // 6. HARAMI (Inside Bar direcional após vela forte)
    if (pBear && pBody >= minBody * 1.5 && cBull && cHigh <= pHigh && cLow >= pLow && cBody <= pBody * 0.65) {
      candidates.push({
        pattern: 'HARAMI_BULL',
        side: 'BUY',
        strength: 18,
        reason: `Harami de Alta (Inside Bar comprador dentro da vela vendedora anterior).`
      });
    }
    if (pBull && pBody >= minBody * 1.5 && cBear && cHigh <= pHigh && cLow >= pLow && cBody <= pBody * 0.65) {
      candidates.push({
        pattern: 'HARAMI_BEAR',
        side: 'SELL',
        strength: 18,
        reason: `Harami de Baixa (Inside Bar vendedor dentro da vela compradora anterior).`
      });
    }

    // 7. RECONQUISTA / PERDA LIMPA DA VWAP
    if (vwap > 0 && cBull && pClose < vwap && cClose > vwap && cBody >= minBody) {
      candidates.push({
        pattern: 'VWAP_RECLAIM_BULL',
        side: 'BUY',
        strength: 25,
        reason: `Reconquista limpa da VWAP (${vwap.toFixed(1)}) com candle comprador.`
      });
    }
    if (vwap > 0 && cBear && pClose > vwap && cClose < vwap && cBody >= minBody) {
      candidates.push({
        pattern: 'VWAP_RECLAIM_BEAR',
        side: 'SELL',
        strength: 25,
        reason: `Perda limpa da VWAP (${vwap.toFixed(1)}) com candle vendedor.`
      });
    }

    // 8. DOJI CLÁSSICO DE INDECISÃO (quando não gerou padrão direcional mais forte — evita rompimento falso!)
    if (candidates.length === 0 && isDoji) {
      return {
        pattern: 'DOJI_INDECISION',
        side: 'WAIT',
        strength: 15,
        reason: `Doji de Indecisão (corpo ${cBody.toFixed(1)} pts / range ${cRange.toFixed(1)} pts) — equilíbrio comprador/vendedor, evitar rompimento no susto.`
      };
    }

    if (candidates.length === 0) {
      return { pattern: 'NONE', side: 'WAIT', strength: 0, reason: 'Nenhum padrão institucional claro formado neste candle.' };
    }

    candidates.sort((a, b) => b.strength - a.strength);
    return candidates[0];
  }

  /**
   * Consulta o desempenho aprendido desse (ativo, padrão, regime) para calibrar o peso ou pausar padrão perdedor.
   */
  getLearnedEdge(ativo, pattern, regime) {
    if (!pattern || pattern === 'NONE') {
      return { sampleSize: 0, winRatePct: null, expectancyPts: 0, weightDelta: 0, paused: false };
    }
    const exactKey = `${ativo}::${pattern}::${regime}`;
    const broadKey = `${ativo}::${pattern}::ALL`;
    const st = (this.memory.stats[exactKey] && this.memory.stats[exactKey].trades >= 3)
      ? this.memory.stats[exactKey]
      : this.memory.stats[broadKey];

    if (!st || st.trades < 3) {
      return { sampleSize: st ? st.trades : 0, winRatePct: st ? st.winRatePct : null, expectancyPts: st ? st.expectancyPts : 0, weightDelta: 0, paused: false };
    }
    return {
      sampleSize: st.trades,
      winRatePct: st.winRatePct,
      expectancyPts: st.expectancyPts,
      weightDelta: st.weightDelta,
      paused: Boolean(st.paused)
    };
  }

  /**
   * Registra o resultado real de um trade (WIN/LOSS) para o padrão e recalcula peso/pausa automaticamente.
   */
  recordOutcome({ ativo = 'WDO', pattern = 'NONE', regime = 'UNKNOWN', pnlPoints = 0 }) {
    if (!pattern || pattern === 'NONE') return null;
    const pnl = Number(pnlPoints || 0);
    const isWin = pnl > 0;
    const keys = [`${ativo}::${pattern}::${regime}`, `${ativo}::${pattern}::ALL`];

    for (const k of keys) {
      if (!this.memory.stats[k]) {
        this.memory.stats[k] = { trades: 0, wins: 0, losses: 0, netPts: 0, winRatePct: 0, expectancyPts: 0, weightDelta: 0, paused: false };
      }
      const s = this.memory.stats[k];
      s.trades++;
      if (isWin) s.wins++;
      else s.losses++;
      s.netPts = Number((s.netPts + pnl).toFixed(2));
      s.winRatePct = Number(((s.wins / s.trades) * 100).toFixed(1));
      s.expectancyPts = Number((s.netPts / s.trades).toFixed(2));

      if (s.trades >= 3) {
        if (s.winRatePct >= 58 && s.expectancyPts > 0) {
          s.weightDelta = 15;
          s.paused = false;
        } else if (s.winRatePct >= 50 && s.expectancyPts >= 0) {
          s.weightDelta = 6;
          s.paused = false;
        } else if (s.trades >= 8 && s.winRatePct < 35 && s.expectancyPts < 0) {
          s.weightDelta = -25;
          s.paused = true; // Auto-pausa apenas padrão comprovadamente tóxico (< 35% WR em >= 8 trades)
        } else {
          s.weightDelta = -10;
          s.paused = false;
        }
      } else {
        // Reforço progressivo inicial (1-2 trades) sem auto-pausar prematuramente
        if (s.winRatePct >= 60 && s.expectancyPts > 0) s.weightDelta = 6;
        else if (s.expectancyPts < 0) s.weightDelta = -6;
        else s.weightDelta = 0;
        s.paused = false;
      }
    }

    this.memory.totalLearnedTrades = (this.memory.totalLearnedTrades || 0) + 1;
    this.memory.recentPatterns.unshift({
      at: new Date().toISOString(),
      ativo,
      pattern,
      regime,
      pnlPoints: pnl,
      outcome: isWin ? 'WIN' : 'LOSS'
    });
    this.memory.recentPatterns = this.memory.recentPatterns.slice(0, 50);
    this._save();
    return this.getLearnedEdge(ativo, pattern, regime);
  }

  getSummary() {
    return {
      totalLearnedTrades: this.memory.totalLearnedTrades || 0,
      patternsTracked: Object.keys(this.memory.stats || {}).length,
      stats: this.memory.stats,
      recentPatterns: (this.memory.recentPatterns || []).slice(0, 10)
    };
  }
}

module.exports = { PatternLearningAI };
