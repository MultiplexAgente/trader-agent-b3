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
   * Avalia a posição aberta tick a tick.
   * Quando earlyLossOnly = true (regra atual do usuário):
   *  - NUNCA toca em operações positivas (Gain/Trailing Stop 100% sob controle do ProfitPro OCO do usuário!).
   *  - Atua EXCLUSIVAMENTE para cortar prejuízo cedo (EARLY_LOSS_CUT em -2.0 / -2.5 / -3.5 pts e Stop Loss Diário -R$ 120/c).
   */
  evaluate({ pos, currentPrice, indicators = {}, bookMapFlow = null, powerMeterPixel = null, domStructure = null, realizedDayBRL = 0, contracts = null, earlyLossOnly = true, nowMs = Date.now() }) {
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

    const qty = Math.max(1, Number(contracts || pos.contracts || 1));
    const pointValueBRL = isWdo ? 10.0 : 0.20;
    const openPnlBRL = Number((curPts * pointValueBRL * qty).toFixed(2));
    const dayRealized = Number.isFinite(Number(realizedDayBRL)) ? Number(realizedDayBRL) : 0;
    const projectedDayBRL = Number((dayRealized + openPnlBRL).toFixed(2));
    const dailyGainLimitBRL = Number((90.0 * qty).toFixed(2));
    const dailyLossLimitBRL = Number((-120.0 * qty).toFixed(2));

    // Stop Loss Diário (-R$ 120/contrato) sempre ativo para proteção patrimonial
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
        reason: `STOP_LOSS_DIARIO_ATINGIDO (${qty}c): operação em R$ ${openPnlBRL.toFixed(2)} | Dia projetado R$ ${projectedDayBRL.toFixed(2)} <= Limite R$ ${dailyLossLimitBRL.toFixed(2)} — zerando por proteção diária!`
      };
    }

    // MODO EARLY_LOSS_ONLY: se a operação está positiva ou no 0x0, NÃO MEXE (Trailing Stop do usuário no ProfitPro comanda!)
    if (earlyLossOnly && curPts >= 0) {
      return {
        action: 'HOLD',
        curPts,
        mfePts,
        givebackPts,
        reason: `Operação positiva (+${curPts.toFixed(1)} pts) — Gain/Trailing 100% sob controle do usuário no ProfitPro.`
      };
    }

    if (!earlyLossOnly && (openPnlBRL >= dailyGainLimitBRL || projectedDayBRL >= dailyGainLimitBRL)) {
      return {
        action: 'EXIT',
        exitType: 'DAILY_STOP_GAIN_HIT',
        curPts,
        mfePts,
        givebackPts,
        openPnlBRL,
        projectedDayBRL,
        dailyGainLimitBRL,
        reason: `STOP_GAIN_DIARIO_ATINGIDO (${qty}c): operação pagando R$ ${openPnlBRL.toFixed(2)} | Dia projetado R$ ${projectedDayBRL.toFixed(2)} >= Meta +R$ ${dailyGainLimitBRL.toFixed(2)} — zerando com GAIN!`
      };
    }

    const rawOpened = pos.openTime || pos.openedAt || pos.entryTime;
    const openedTs = rawOpened ? new Date(rawOpened).getTime() : (nowMs - 30000);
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
    const emaBreakMargin = isWdo ? 1.0 : 30;
    const lostBothEmas = (ema9 > 0 && ema21 > 0) && (
      isBuy
        ? (currentPrice < ema9 - emaBreakMargin && currentPrice < ema21 - emaBreakMargin)
        : (currentPrice > ema9 + emaBreakMargin && currentPrice > ema21 + emaBreakMargin)
    );

    const againstSignals = [];
    if (pmAgainstStrong) againstSignals.push(`PM_Agressor contrário (${pmAggr}%)`);
    if (bmAgainstStrong) againstSignals.push(`MapaFluxo contrário (${bmScore})`);
    if (lostBothEmas) againstSignals.push(`perdeu EMA9 (${ema9}) e EMA21 (${ema21})`);

    // =========================================================================
    // 1. STOP GAIN MÓVEL (TRAILING GAIN) — SÓ EXECUTA SE earlyLossOnly === false!
    // Quando earlyLossOnly === true (regra do usuário), o Gain/Trailing/0x0 fica 100% no OCO do ProfitPro.
    // =========================================================================
    if (!earlyLossOnly) {
    const tierHighPts = isWdo ? 4.5 : 180;
    const tierMidPts = isWdo ? 3.5 : 140;
    const tierEarlyPts = isWdo ? 2.5 : 100;
    const lockFloorPts = isWdo ? 1.5 : 60;
    const gbTight = isWdo ? 0.75 : 30;
    const gbMid = isWdo ? 1.0 : 40;

    // Degrau 3 (>= +4.5 pts WDO / +180 WIN): Trailing de 0.75 pt (sobe junto com o MFE: +4.5 -> piso +3.75!)
    if (mfePts >= tierHighPts && curPts >= lockFloorPts) {
      const trailingFloor = Number((mfePts - gbTight).toFixed(2));
      if (curPts <= trailingFloor || (bmAgainstStrong && pmAgainstStrong)) {
        return {
          action: 'EXIT',
          exitType: 'SMART_PROFIT_LOCK_4PTS',
          curPts,
          mfePts,
          givebackPts,
          trailingFloor,
          reason: `STOP_GAIN_MOVEL (+4.5+): pico +${mfePts.toFixed(1)} pts | piso móvel +${trailingFloor.toFixed(1)} pts | atual +${curPts.toFixed(1)} pts — zerando com lucro cheio!`
        };
      }
    }

    // Degrau 2 (>= +3.5 pts WDO / +140 WIN): Trailing de 1.0 pt (trava +2.5+ pts, deixa tendência saudável continuar!)
    if (mfePts >= tierMidPts && curPts >= lockFloorPts) {
      const trailingFloor = Number((mfePts - gbMid).toFixed(2));
      const strongReversal = (bmAgainstStrong && pmAgainstStrong) || (lostBothEmas && (bmAgainstMod || pmAgainstMod));
      if (curPts <= trailingFloor || strongReversal) {
        return {
          action: 'EXIT',
          exitType: 'SMART_PROFIT_LOCK_3PTS',
          curPts,
          mfePts,
          givebackPts,
          trailingFloor,
          reason: `STOP_GAIN_MOVEL (+3.5+): pagou +${mfePts.toFixed(1)} pts e recuou p/ +${curPts.toFixed(1)} pts — garantindo +${curPts.toFixed(1)} pts no bolso!`
        };
      }
    }

    // Degrau 1 (>= +2.5 pts WDO / +100 WIN): Trava piso de +1.5 pt (permite respiro normal de 1.0 pt sem enforcar!)
    if (mfePts >= tierEarlyPts) {
      const floor25 = isWdo ? 1.5 : 60;
      const strongReversal = (bmAgainstStrong && pmAgainstStrong && curPts <= (isWdo ? 2.0 : 80));
      if (curPts <= floor25 || strongReversal) {
        return {
          action: 'EXIT',
          exitType: 'SMART_PROFIT_LOCK_2_5PTS',
          curPts,
          mfePts,
          givebackPts,
          reason: `STOP_GAIN_MOVEL (+2.5): pagou +${mfePts.toFixed(1)} pts e voltou ao piso +${curPts.toFixed(1)} pts — garantindo lucro sem virar loss!`
        };
      }
    }

    // Degrau 0 — ESCUDO 0x0 APÓS +1.5 PT (WDO) / +60 PTS (WIN):
    // Deixa o trade respirar normalmente (+1.5 -> +0.5 NÃO sai por ruído!),
    // mas se realmente voltar ao 0x0 (curPts <= 0.0) OU perder EMA9+EMA21 com fluxo forte contra -> zera no 0x0 sem tomar loss!
    const shieldTriggerMfe = isWdo ? 1.5 : 60;
    if (mfePts >= shieldTriggerMfe) {
      const confirmedReversal = lostBothEmas && (bmAgainstStrong || pmAgainstStrong) && curPts <= (isWdo ? 0.5 : 20);
      if (curPts <= 0 || confirmedReversal) {
        return {
          action: 'EXIT',
          exitType: 'BREAKEVEN_PROFIT_SHIELD_1_5PTS',
          curPts,
          mfePts,
          givebackPts,
          reason: `ESCUDO_0X0 (+1.5): operação já pagou +${mfePts.toFixed(1)} pts e voltou p/ ${curPts >= 0 ? '+' : ''}${curPts.toFixed(1)} pts — zerando no 0x0 para não tomar loss!`
        };
      }
    }
    } // fim if (!earlyLossOnly)

    // =========================================================================
    // 2. STOP LOSS ANTECIPADO (EARLY_LOSS_CUT) — SAI ANTES DO STOP DE -5.0 PTS!
    // =========================================================================
    const domImbNow = Number((domStructure && domStructure.weightedImbalancePct) || 50);
    const domTotalL10 = domStructure
      ? (Number(domStructure.bidL1L10Total || 0) + Number(domStructure.askL1L10Total || 0))
      : 0;
    const domReliable = domTotalL10 >= (isWdo ? 200 : 120);
    const domAgainst = domReliable && (isBuy ? (domImbNow <= 45) : (domImbNow >= 55));
    if (domAgainst) againstSignals.push(`SuperDOM contrário (${domImbNow}%)`);

    // WIN: saída 100% sob controle do OCO/Trailing Stop do usuário no ProfitPro (dados reais: 50% WR no OCO vs 0W x 8L no corte antecipado)
    if (!isWdo && earlyLossOnly) {
      return {
        action: 'HOLD',
        curPts,
        mfePts,
        givebackPts,
        reason: `WIN em ${curPts.toFixed(1)} pts — Stop/Gain 100% sob controle do OCO/Trailing do usuário no ProfitPro.`
      };
    }

    // Aguarda 20s no WDO após a entrada para não ser violinado pelo ruído normal do 5Min
    const minCutElapsedSec = isWdo ? 20 : 45;
    if (elapsedSec >= minCutElapsedSec) {
      const cutSoftPts = isWdo ? -2.5 : -140;
      const cutMidPts = isWdo ? -3.0 : -160;
      const cutMaxGuardPts = isWdo ? -3.8 : -175;
      const flowClearlyAgainst = againstSignals.length >= 2;
      const anyConfirmedAgainst = againstSignals.length >= 1 || bmAgainstMod || pmAgainstMod;

      // Proteção antecipada extrema (-3.8 pts WDO / -175 pts WIN): só corta se houver confirmação real contra (nunca corta pavio sem fluxo contra)
      if (elapsedSec >= (isWdo ? 25 : 60) && curPts <= cutMaxGuardPts && anyConfirmedAgainst) {
        return {
          action: 'EXIT',
          exitType: 'EARLY_LOSS_CUT_GUARD',
          curPts,
          mfePts,
          givebackPts,
          reason: `STOP_LOSS_ANTECIPADO (${cutMaxGuardPts}): operação atingiu ${curPts.toFixed(1)} pts com fluxo/estrutura contra (${againstSignals.join(' + ') || 'agressão contrária'}) — encerrando antes do stop cheio!`
        };
      }

      // Corte em -3.0 pts (WDO) / -160 pts (WIN): exige >= 2 sinais fortes confirmando que vai ao stop
      if (curPts <= cutMidPts && flowClearlyAgainst) {
        return {
          action: 'EXIT',
          exitType: 'EARLY_LOSS_CUT_2_5PTS',
          curPts,
          mfePts,
          givebackPts,
          reason: `EARLY_LOSS_CUT (${cutMidPts}): operação em ${curPts.toFixed(1)} pts com múltipla confirmação contra (${againstSignals.join(' + ')}) — saindo antes do stop cheio!`
        };
      }

      // Corte em -2.5 pts (WDO) / -140 pts (WIN): exige >= 2 sinais fortes + fluxo agressor contrário (PM ou Bookmap) OU preso >= 8 min sem reação
      if (curPts <= cutSoftPts && ((flowClearlyAgainst && (pmAgainstStrong || bmAgainstStrong)) || (elapsedSec >= 480 && flowClearlyAgainst))) {
        return {
          action: 'EXIT',
          exitType: 'EARLY_LOSS_CUT_2PTS',
          curPts,
          mfePts,
          givebackPts,
          reason: `EARLY_LOSS_CUT (${cutSoftPts}): erro claro confirmado em ${curPts.toFixed(1)} pts (${againstSignals.join(' + ')}) — cortando loss antes do stop cheio!`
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
