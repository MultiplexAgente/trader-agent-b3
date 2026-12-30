/**
 * active-position-exit-manager.js
 * Gestor Inteligente de Saída Ativa (Simulador ProfitPro):
 * 1. EARLY_LOSS_CUT: corta o prejuízo cedo (-2.0 a -3.0 pts no WDO / -80 a -120 pts no WIN)
 *    quando Fluxo, Mapa de Fluxo ou Médias confirmam que a entrada errou — evitando sangrar até -5.0 pts!
 * 2. SMART_PROFIT_LOCK: acompanha o MFE (máximo ganho atingido) e realiza lucro em +3.0 / +4.0+ pts
 *    quando o movimento perde força ou começa a devolver — impedindo que +4 pts volte para +1.5 pt!
 *
 * RESTRIÇÃO DE SEGURANÇA:
 * - Só dispara encerramento (ALT+Z) quando o ambiente estiver positivamente confirmado como SIMULATION.
 */

class ActivePositionExitManager {
  constructor() {
    this.mfeByPosKey = {};
    this.exitCooldownUntil = 0;
  }

  _posKey(pos) {
    return `${pos.ativo}_${pos.side}_${pos.entryPrice}_${pos.openedAt || pos.entryTime || ''}`;
  }

  resetPosition(pos) {
    if (!pos) return;
    delete this.mfeByPosKey[this._posKey(pos)];
  }

  /**
   * Avalia a posição aberta tick a tick e decide: HOLD ou EXIT
   * (DAILY_STOP_GAIN_HIT / DAILY_STOP_LOSS_HIT / SMART_PROFIT_LOCK / EARLY_LOSS_CUT).
   */
  evaluate({ pos, currentPrice, indicators = {}, bookMapFlow = null, powerMeterPixel = null, realizedDayBRL = 0, contracts = null, nowMs = Date.now() }) {
    if (!pos || !(currentPrice > 0) || !(pos.entryPrice > 0)) {
      return { action: 'HOLD', reason: 'Posição inválida.' };
    }
    if (nowMs < this.exitCooldownUntil) {
      return { action: 'HOLD', reason: 'Cooldown de saída ativo.' };
    }

    const isWdo = (pos.ativo || 'WDO') === 'WDO';
    const isBuy = pos.side === 'BUY';
    const curPts = isBuy
      ? Number((currentPrice - pos.entryPrice).toFixed(2))
      : Number((pos.entryPrice - currentPrice).toFixed(2));

    const key = this._posKey(pos);
    const prevMfe = Number(this.mfeByPosKey[key] ?? curPts);
    const mfePts = Math.max(prevMfe, curPts);
    this.mfeByPosKey[key] = mfePts;
    const givebackPts = Number((mfePts - curPts).toFixed(2));

    // =========================================================================
    // 0. PRIORIDADE MÁXIMA: STOP GAIN DIÁRIO (+R$ 90/contrato) E STOP LOSS DIÁRIO (-R$ 120/contrato)
    // =========================================================================
    const qty = Math.max(1, Number(contracts || pos.contracts || 1));
    const pointValueBRL = isWdo ? 10.0 : 0.20;
    const openPnlBRL = Number((curPts * pointValueBRL * qty).toFixed(2));
    const dayRealized = Number.isFinite(Number(realizedDayBRL)) ? Number(realizedDayBRL) : 0;
    const projectedDayBRL = Number((dayRealized + openPnlBRL).toFixed(2));
    const dailyGainLimitBRL = Number((90.0 * qty).toFixed(2));
    const dailyLossLimitBRL = Number((-120.0 * qty).toFixed(2));

    if (openPnlBRL >= dailyGainLimitBRL || projectedDayBRL >= dailyGainLimitBRL) {
      return {
        action: 'EXIT',
        exitType: 'DAILY_STOP_GAIN_HIT',
        curPts,
        mfePts,
        givebackPts,
        openPnlBRL,
        projectedDayBRL,
        dailyGainLimitBRL,
        reason: `STOP_GAIN_DIARIO_ATINGIDO (${qty}c): operação pagando R$ ${openPnlBRL.toFixed(2)} | Dia projetado R$ ${projectedDayBRL.toFixed(2)} >= Meta +R$ ${dailyGainLimitBRL.toFixed(2)} — zerando imediatamente com GAIN!`
      };
    }

    if (openPnlBRL <= dailyLossLimitBRL || projectedDayBRL <= dailyLossLimitBRL) {
      return {
        action: 'EXIT',
        exitType: 'DAILY_STOP_LOSS_HIT',
        curPts,
        mfePts,
        givebackPts,
        openPnlBRL,
        projectedDayBRL,
        dailyLossLimitBRL,
        reason: `STOP_LOSS_DIARIO_ATINGIDO (${qty}c): operação em R$ ${openPnlBRL.toFixed(2)} | Dia projetado R$ ${projectedDayBRL.toFixed(2)} <= Limite R$ ${dailyLossLimitBRL.toFixed(2)} — zerando imediatamente por proteção diária!`
      };
    }

    const openedTs = pos.openedAt ? new Date(pos.openedAt).getTime() : (pos.entryTime ? new Date(pos.entryTime).getTime() : nowMs - 30000);
    const elapsedSec = Math.max(0, Math.round((nowMs - (Number.isFinite(openedTs) ? openedTs : nowMs - 30000)) / 1000));

    // Extrai sinais de fluxo e estrutura atuais
    const bmScore = Number((bookMapFlow && bookMapFlow.available && bookMapFlow.directionalScore) || 0);
    const pmAggr = (powerMeterPixel && powerMeterPixel.available && Number(powerMeterPixel.aggrBuyPct) > 0)
      ? Number(powerMeterPixel.aggrBuyPct)
      : 50;
    const ema9 = Number(indicators.ema9 || 0);
    const ema21 = Number(indicators.ema21 || 0);

    const bmAgainstStrong = isBuy ? (bmScore <= -18) : (bmScore >= 18);
    const bmAgainstMod = isBuy ? (bmScore <= -10) : (bmScore >= 10);
    const pmAgainstStrong = isBuy ? (pmAggr <= 43) : (pmAggr >= 57);
    const pmAgainstMod = isBuy ? (pmAggr <= 47) : (pmAggr >= 53);
    const lostBothEmas = (ema9 > 0 && ema21 > 0) && (
      isBuy ? (currentPrice < ema9 && currentPrice < ema21) : (currentPrice > ema9 && currentPrice > ema21)
    );

    const againstSignals = [];
    if (pmAgainstStrong) againstSignals.push(`PM_Agressor contrário (${pmAggr}%)`);
    if (bmAgainstStrong) againstSignals.push(`MapaFluxo contrário (${bmScore})`);
    if (lostBothEmas) againstSignals.push(`perdeu EMA9 (${ema9}) e EMA21 (${ema21})`);

    // =========================================================================
    // 1. STOP GAIN MÓVEL (TRAILING GAIN) — PROTEGE +2.5 / +3.0 / +4.0+ PTS!
    // =========================================================================
    const tierHighPts = isWdo ? 4.0 : 160;
    const tierMidPts = isWdo ? 3.0 : 120;
    const tierEarlyPts = isWdo ? 2.5 : 100;
    const lockFloorPts = isWdo ? 1.5 : 60;
    const gbTight = isWdo ? 0.5 : 25;
    const gbMid = isWdo ? 0.75 : 35;

    // Degrau 3 (>= +4.0 pts WDO / +160 WIN): Trailing apertado de 0.5 pt (sobe junto com o MFE!)
    if (mfePts >= tierHighPts && curPts >= lockFloorPts) {
      const trailingFloor = Number((mfePts - gbTight).toFixed(2));
      if (curPts <= trailingFloor || givebackPts >= gbTight || bmAgainstMod || pmAgainstMod) {
        return {
          action: 'EXIT',
          exitType: 'SMART_PROFIT_LOCK_4PTS',
          curPts,
          mfePts,
          givebackPts,
          trailingFloor,
          reason: `STOP_GAIN_MOVEL (+4+): pico +${mfePts.toFixed(1)} pts | piso móvel +${trailingFloor.toFixed(1)} pts | atual +${curPts.toFixed(1)} pts — zerando com lucro no bolso!`
        };
      }
    }

    // Degrau 2 (>= +3.0 pts WDO / +120 WIN): Trailing de 0.75 pt ou fluxo contra (não deixa voltar p/ +1.5!)
    if (mfePts >= tierMidPts && curPts >= lockFloorPts) {
      const trailingFloor = Number((mfePts - gbMid).toFixed(2));
      const stalling = (curPts <= trailingFloor) || (givebackPts >= gbMid) || (bmAgainstMod && pmAgainstMod) || bmAgainstStrong || pmAgainstStrong;
      if (stalling) {
        return {
          action: 'EXIT',
          exitType: 'SMART_PROFIT_LOCK_3PTS',
          curPts,
          mfePts,
          givebackPts,
          trailingFloor,
          reason: `STOP_GAIN_MOVEL (+3+): pagou +${mfePts.toFixed(1)} pts e perdeu força (atual +${curPts.toFixed(1)} pts) — realizando antes de voltar para +1.5 pt!`
        };
      }
    }

    // Degrau 1 (>= +2.5 pts WDO / +100 WIN): NUNCA DEIXAR TRADE DE +2.5 PTS VIRAR LOSS!
    // Se devolver >= 0.75 pt (caiu p/ +1.75 pt) OU fluxo virar contra + devolução >= 0.5 pt -> zera no lucro!
    if (mfePts >= tierEarlyPts && curPts >= (isWdo ? 1.0 : 40)) {
      const strongReversal = (bmAgainstStrong || pmAgainstStrong || bmAgainstMod || pmAgainstMod || lostBothEmas) && givebackPts >= gbTight;
      const givebackGuard = givebackPts >= gbMid;
      if (strongReversal || givebackGuard) {
        return {
          action: 'EXIT',
          exitType: 'SMART_PROFIT_LOCK_2_5PTS',
          curPts,
          mfePts,
          givebackPts,
          reason: `STOP_GAIN_MOVEL (+2.5): pagou +${mfePts.toFixed(1)} pts e recuou p/ +${curPts.toFixed(1)} pts (${againstSignals.join(' + ') || 'devolução de lucro'}) — zerando no positivo sem deixar virar loss!`
        };
      }
    }

    // Degrau 0 — ESCUDO ABSOLUTO +1.5 PT (WDO) / +60 PTS (WIN):
    // NUNCA MAIS DEIXAR UM TRADE QUE JÁ PAGOU +1.5 PT VIRAR PREJUÍZO!
    // Se o preço voltar para <= +0.5 pt (ou <= +1.0 pt com fluxo virando contra) -> zera IMEDIATAMENTE via ALT+Z!
    const shieldTriggerMfe = isWdo ? 1.5 : 60;
    const shieldHardFloor = isWdo ? 0.5 : 20;
    const shieldFlowFloor = isWdo ? 1.0 : 40;
    if (mfePts >= shieldTriggerMfe) {
      const flowTurningAgainst = bmAgainstMod || pmAgainstMod || lostBothEmas;
      if (curPts <= shieldHardFloor || (flowTurningAgainst && curPts <= shieldFlowFloor)) {
        return {
          action: 'EXIT',
          exitType: 'BREAKEVEN_PROFIT_SHIELD_1_5PTS',
          curPts,
          mfePts,
          givebackPts,
          reason: `ESCUDO_ANTI_LOSS (+1.5): operação já pagou +${mfePts.toFixed(1)} pts e voltou p/ ${curPts >= 0 ? '+' : ''}${curPts.toFixed(1)} pts (${againstSignals.join(' + ') || 'mercado virando'}) — zerando para NUNCA virar loss!`
        };
      }
    }

    // =========================================================================
    // 2. STOP LOSS ANTECIPADO (EARLY_LOSS_CUT) — SAI ANTES DO STOP DE -5.0 PTS!
    // =========================================================================
    // Aguarda 20s após a entrada para não sair por ruído instantâneo de spread
    if (elapsedSec >= 20) {
      const cutSoftPts = isWdo ? -2.0 : -80;
      const cutHardPts = isWdo ? -3.0 : -120;
      const cutMaxGuardPts = isWdo ? -3.5 : -140;

      // Proteção dura antecipada em -3.5 pts (nunca deixa sangrar até -5.0 pts!)
      if (elapsedSec >= 25 && curPts <= cutMaxGuardPts) {
        return {
          action: 'EXIT',
          exitType: 'EARLY_LOSS_CUT_GUARD',
          curPts,
          mfePts,
          givebackPts,
          reason: `STOP_LOSS_ANTECIPADO: operação atingiu ${curPts.toFixed(1)} pts — encerrando antes do stop cheio de -5.0 pts!`
        };
      }

      // Corte em -3.0 pts com qualquer 1 sinal claro contra (salva 2.0 pts vs stop de -5.0!)
      if (curPts <= cutHardPts && (againstSignals.length >= 1 || bmAgainstMod || pmAgainstMod)) {
        return {
          action: 'EXIT',
          exitType: 'EARLY_LOSS_CUT_3PTS',
          curPts,
          mfePts,
          givebackPts,
          reason: `EARLY_LOSS_CUT: operação em ${curPts.toFixed(1)} pts com confirmação contra (${againstSignals.join(' + ') || 'fluxo contrário'}) — saindo com stop menor antes de -5.0 pts!`
        };
      }

      // Corte em -2.0 pts quando >= 2 sinais fortes confirmam erro OU preso >= 8 min no prejuízo
      if (curPts <= cutSoftPts && (againstSignals.length >= 2 || (elapsedSec >= 480 && (againstSignals.length >= 1 || bmAgainstMod)))) {
        return {
          action: 'EXIT',
          exitType: 'EARLY_LOSS_CUT_2PTS',
          curPts,
          mfePts,
          givebackPts,
          reason: `EARLY_LOSS_CUT: erro confirmado em ${curPts.toFixed(1)} pts (${againstSignals.join(' + ') || 'sem reação em 8min'}) — cortando loss cedo!`
        };
      }
    }

    return {
      action: 'HOLD',
      curPts,
      mfePts,
      givebackPts,
      elapsedSec,
      reason: `Mantendo ${pos.side} (${curPts >= 0 ? '+' : ''}${curPts.toFixed(1)} pts | Pico MFE: +${mfePts.toFixed(1)} pts | ${elapsedSec}s).`
    };
  }
}

module.exports = { ActivePositionExitManager };
