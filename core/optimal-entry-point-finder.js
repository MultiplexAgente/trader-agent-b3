/**
 * optimal-entry-point-finder.js
 * Motor Cirúrgico de Pontos Ótimos de Entrada (Sniper 2 Fases — Trader Agent B3)
 *
 * REGRA CENTRAL (solicitada pelo usuário):
 *  - NUNCA entra no exato segundo em que o sinal aparece!
 *  - Assim que o sinal (BUY ou SELL) chega, analisa TODOS os níveis estruturais
 *    (EMA9, VWAP, EMA21, StopATR, Suporte/Resistência, TR - Pontos de Decisão)
 *    e escolhe o MELHOR PONTO DE ENTRADA (sempre >= 1.5 pt melhor que o preço do sinal no WDO / >= 60 pts no WIN):
 *      * BUY:  espera recuo para comprar MAIS BARATO (mínimo -1.5 a -2.0 pts abaixo do sinal, ou no suporte/EMA9/VWAP).
 *      * SELL: espera repique para vender MAIS CARO (mínimo +1.5 a +2.0 pts acima do sinal, ou na resistência/EMA9/VWAP).
 *  - FASE 1 (REACHED_ZONE): aguarda tick a tick o preço tocar o Ponto Ótimo (até 4 minutos).
 *  - FASE 2 (REJECTION_CONFIRM): após tocar o Ponto Ótimo, aguarda confirmação de virada de 0.5 pt (WDO) / 20 pts (WIN)
 *    a favor da direção — disparando exatamente na rejeição do topo/fundo do pullback!
 */

class OptimalEntryPointFinder {
  constructor() {
    this.pendingByAsset = {};
  }

  _roundTick(price, tickSize) {
    return Number((Math.round(price / tickSize) * tickSize).toFixed(2));
  }

  /**
   * Analisa o melhor ponto de entrada quando o sinal chega — SEMPRE retorna ARM_SNIPER (nunca entra no susto).
   */
  findOptimalEntry({
    ativo = 'WDO',
    side = 'BUY',
    currentPrice = 0,
    indicators = {},
    zoneReport = null,
    decisionPoints = null,
    stopAtrLevel = 0
  }) {
    if ((side !== 'BUY' && side !== 'SELL') || !(currentPrice > 0)) {
      return { action: 'ENTER_NOW', optimalPrice: currentPrice, triggerPrice: currentPrice, distPts: 0, anchorLabel: 'PRECO_ATUAL', reason: 'Preço inválido.' };
    }

    const isWdo = ativo === 'WDO';
    const isBuy = side === 'BUY';
    const tick = isWdo ? 0.5 : 5.0;
    const minBetterDist = isWdo ? 1.5 : 45;   // Exige pelo menos 1.5 pt (WDO) / 45 pts (WIN) para EMA9/fallback
    const minLineDist = isWdo ? 0.5 : 25;     // Distância mínima para linhas institucionais
    const defaultBetterDist = isWdo ? 2.5 : 110; // Fallback técnico se não houver linha estrutural
    const maxPullbackDist = isWdo ? 5.0 : 180;   // Máximo para EMA9
    const maxStructuralDist = isWdo ? 6.5 : 300; // Máximo para linhas institucionais (Ajuste, Fechamento, VWAP, EMA21, StopATR, Sup/Res)
    const invalidationExtra = isWdo ? 3.0 : 140;
    const confluenceBand = isWdo ? 1.5 : 55;     // Cluster de 2+ linhas institucionais próximas
    const obstacleDangerDist = isWdo ? 2.0 : 75; // Distância mínima livre até suporte/resistência oposto

    const vwapLvl = Number(indicators.vwapDaily || indicators.vwap || 0);
    const ema9Lvl = Number(indicators.ema9 || 0);
    const ema21Lvl = Number(indicators.ema21 || 0);
    const allStructuralLevels = [];
    const registerStruct = (label, lv) => {
      const n = Number(lv || 0);
      if (n > 0) allStructuralLevels.push({ label, level: this._roundTick(n, tick) });
    };
    registerStruct('VWAP', vwapLvl);
    registerStruct('EMA21', ema21Lvl);
    registerStruct('StopATR', stopAtrLevel);
    if (zoneReport && zoneReport.available) {
      if (zoneReport.nearestSupport) registerStruct('Suporte', zoneReport.nearestSupport.level);
      if (zoneReport.nearestResistance) registerStruct('Resistencia', zoneReport.nearestResistance.level);
    }
    if (decisionPoints && decisionPoints.available) {
      registerStruct('Ajuste_Ant', decisionPoints.priorSettlement);
      registerStruct('Fechamento_Ant', decisionPoints.priorClose);
      registerStruct('Max_Ant', decisionPoints.priorHigh);
      registerStruct('Min_Ant', decisionPoints.priorLow);
      registerStruct('Abertura_Ant', decisionPoints.priorOpen);
    }

    const candidates = [];
    const addCand = (label, lvl, weight = 1, maxDist = maxPullbackDist, minDist = minBetterDist) => {
      const lv = Number(lvl || 0);
      if (!(lv > 0)) return;
      // Para BUY: melhor ponto é ABAIXO do preço atual (dist > 0)
      // Para SELL: melhor ponto é ACIMA do preço atual (dist > 0)
      const betterDist = isBuy ? (currentPrice - lv) : (lv - currentPrice);
      if (betterDist >= minDist && betterDist <= maxDist) {
        candidates.push({
          label,
          level: this._roundTick(lv, tick),
          distPts: Number(betterDist.toFixed(2)),
          weight
        });
      }
    };

    addCand('EMA9', ema9Lvl, 2, maxPullbackDist, minBetterDist);
    addCand('VWAP', vwapLvl, 5, maxStructuralDist, minLineDist);
    addCand('EMA21', ema21Lvl, 5, maxStructuralDist, minLineDist);
    addCand('StopATR', stopAtrLevel, 3, maxStructuralDist, minLineDist);

    if (zoneReport && zoneReport.available) {
      if (isBuy && zoneReport.nearestSupport) addCand('Suporte', zoneReport.nearestSupport.level, 5, maxStructuralDist, minLineDist);
      if (!isBuy && zoneReport.nearestResistance) addCand('Resistencia', zoneReport.nearestResistance.level, 5, maxStructuralDist, minLineDist);
    }

    if (decisionPoints && decisionPoints.available) {
      addCand('Ajuste_Ant', decisionPoints.priorSettlement, 6, maxStructuralDist, minLineDist);
      addCand('Fechamento_Ant', decisionPoints.priorClose, 4, maxStructuralDist, minLineDist);
      addCand('Max_Ant', decisionPoints.priorHigh, 4, maxStructuralDist, minLineDist);
      addCand('Min_Ant', decisionPoints.priorLow, 4, maxStructuralDist, minLineDist);
      addCand('Abertura_Ant', decisionPoints.priorOpen, 3, maxStructuralDist, minLineDist);
    }

    let chosenLevel;
    let chosenLabel;
    let chosenDist;

    const isInstitutional = c => [
      'Ajuste_Ant', 'Fechamento_Ant', 'VWAP', 'EMA21',
      'Max_Ant', 'Min_Ant', 'Abertura_Ant', 'StopATR',
      'Suporte', 'Resistencia'
    ].includes(c.label);

    if (candidates.length > 0) {
      // Scoring inteligente do Sniper:
      // 1) Prioriza linhas institucionais e clusters de confluência (ex: VWAP + EMA21 ou Ajuste + EMA21 próximos).
      // 2) Penaliza fortemente armar SELL colado em cima de um suporte/fechamento abaixo (ou BUY colado embaixo de resistência acima).
      // 3) Evita EMA9 rasa quando há linha institucional real até 240 pts (WIN) / 6.0 pts (WDO).
      const scored = candidates.map(c => {
        let score = c.weight * 2;
        if (isInstitutional(c)) score += 4;

        // Bônus de confluência: outras linhas estruturais dentro da banda de confluência
        const nearbyCluster = allStructuralLevels.filter(
          s => s.label !== c.label && Math.abs(s.level - c.level) <= confluenceBand
        ).length;
        score += Math.min(8, nearbyCluster * 4);

        // Anti-Armadilha de Obstáculo: verifica se há linha estrutural oposta bloqueando o caminho logo à frente
        const opposingObstacle = allStructuralLevels.find(s => {
          if (s.label === c.label) return false;
          const roomAhead = isBuy ? (s.level - c.level) : (c.level - s.level);
          return roomAhead > 0 && roomAhead <= obstacleDangerDist;
        });
        if (opposingObstacle) score -= 7;

        // Pequena preferência por pontos atingíveis (sem sacrificar qualidade institucional)
        const distPenalty = (c.distPts / (isWdo ? 2.5 : 90));
        score -= distPenalty;

        return { ...c, score: Number(score.toFixed(2)), nearbyCluster, hasObstacle: Boolean(opposingObstacle) };
      });

      scored.sort((a, b) => (b.score - a.score) || (Math.abs(a.distPts) - Math.abs(b.distPts)));
      let best = scored[0];
      const shallowCap = isWdo ? 3.5 : 140;
      const institutionalBest = scored.find(c => isInstitutional(c) && !c.hasObstacle && c.distPts <= (isWdo ? 6.0 : 240));
      if (!isInstitutional(best) && institutionalBest && best.distPts < shallowCap) {
        best = institutionalBest;
      }
      chosenLevel = best.level;
      chosenLabel = best.nearbyCluster > 0 ? `${best.label}+CONFLUENCIA` : best.label;
      chosenDist = best.distPts;
    } else {
      // Sem linha dentro de 300 pts: verifica se EMA9/VWAP/EMA21 está na direção do pullback até 400 pts
      // para mirar na média real (evitando vender fundo esticado ou comprar topo no vazio).
      const meanCandidates = [
        { label: 'EMA9', level: ema9Lvl },
        { label: 'VWAP', level: vwapLvl },
        { label: 'EMA21', level: ema21Lvl }
      ]
        .filter(m => m.level > 0)
        .map(m => ({ ...m, distPts: isBuy ? (currentPrice - m.level) : (m.level - currentPrice) }))
        .filter(m => m.distPts >= minLineDist && m.distPts <= (isWdo ? 8.0 : 400))
        .sort((a, b) => a.distPts - b.distPts);

      if (meanCandidates.length > 0) {
        const nearestMean = meanCandidates[0];
        const cappedDist = Math.min(nearestMean.distPts, isWdo ? 6.5 : 260);
        chosenLevel = isBuy
          ? this._roundTick(currentPrice - cappedDist, tick)
          : this._roundTick(currentPrice + cappedDist, tick);
        chosenLabel = `${nearestMean.label}_PULLBACK`;
        chosenDist = Number(cappedDist.toFixed(2));
      } else {
        chosenLevel = isBuy
          ? this._roundTick(currentPrice - defaultBetterDist, tick)
          : this._roundTick(currentPrice + defaultBetterDist, tick);
        chosenLabel = isBuy ? 'RECUO_OTIMO' : 'REPIQUE_OTIMO';
        chosenDist = defaultBetterDist;
      }
    }

    const triggerPrice = chosenLevel;
    const invalidationPrice = isBuy
      ? this._roundTick(chosenLevel - invalidationExtra, tick)
      : this._roundTick(chosenLevel + invalidationExtra, tick);

    return {
      action: 'ARM_SNIPER',
      armedPrice: currentPrice,
      optimalPrice: chosenLevel,
      triggerPrice,
      invalidationPrice,
      distPts: chosenDist,
      anchorLabel: chosenLabel,
      reason: `SNIPER_CIRURGICO: sinal ${side} em ${currentPrice} NÃO executado no susto — aguardando melhor ponto em ${triggerPrice} (${chosenLabel}, ${chosenDist} pts melhor) ou rompimento confirmado!`
    };
  }

  armSniper({ ativo, side, optimalPlan, signalPayload, ttlMs = 360000, nowMs = Date.now() }) {
    this.pendingByAsset[ativo] = {
      ativo,
      side,
      armedPrice: Number(optimalPlan.armedPrice || 0),
      optimalPrice: optimalPlan.optimalPrice,
      triggerPrice: optimalPlan.triggerPrice,
      invalidationPrice: optimalPlan.invalidationPrice,
      anchorLabel: optimalPlan.anchorLabel,
      armedAt: nowMs,
      expiresAt: nowMs + ttlMs,
      zoneTouched: false,
      extremeInZone: null,
      signalPayload
    };
    return this.pendingByAsset[ativo];
  }

  clearSniper(ativo) {
    delete this.pendingByAsset[ativo];
  }

  getPending(ativo) {
    return this.pendingByAsset[ativo] || null;
  }

  /**
   * Monitora tick a tick as 2 fases do Sniper Cirúrgico:
   *  - Fase 1: aguarda o preço tocar o Ponto Ótimo (triggerPrice).
   *  - Fase 2: após tocar, acompanha o extremo no pullback e dispara assim que vira 0.5 pt (WDO) / 20 pts (WIN) a favor!
   */
  checkPendingTick({ ativo, currentPrice, indicators = {}, bookMapFlow = null, powerMeterPixel = null, domStructure = null, nowMs = Date.now() }) {
    const p = this.pendingByAsset[ativo];
    if (!p || !(currentPrice > 0)) return { status: 'NONE' };

    if (nowMs > p.expiresAt) {
      delete this.pendingByAsset[ativo];
      return { status: 'EXPIRED', reason: `Sniper ${p.side} @ ${p.triggerPrice} (${p.anchorLabel}) expirou (4 min) sem atingir o ponto ótimo.` };
    }

    const isWdo = ativo === 'WDO';
    const isBuy = p.side === 'BUY';
    const tick = isWdo ? 0.5 : 5.0;
    const turnConfirmPts = isWdo ? 0.5 : 40;
    const ema9 = Number((indicators && indicators.ema9) || 0);
    const ema21 = Number((indicators && indicators.ema21) || 0);
    const vwapLive = Number((indicators && (indicators.vwapDaily || indicators.vwap)) || 0);
    const stochRsi = Number((indicators && indicators.stochRsi) !== undefined ? indicators.stochRsi : -1);
    const pmAvailable = Boolean(powerMeterPixel && powerMeterPixel.available && Number(powerMeterPixel.aggrBuyPct) > 0);
    const pmAggr = pmAvailable ? Number(powerMeterPixel.aggrBuyPct) : 50;
    const domImb = Number((domStructure && domStructure.weightedImbalancePct) || 50);
    const domTotalL10 = domStructure
      ? (Number(domStructure.bidL1L10Total || 0) + Number(domStructure.askL1L10Total || 0))
      : 0;
    const domReliable = domTotalL10 >= (isWdo ? 200 : 120);
    const bmAvailable = Boolean(bookMapFlow && bookMapFlow.available);
    const bmScore = Number((bmAvailable && bookMapFlow.directionalScore) || 0);

    // 0. Rastreamento dinâmico de linha móvel (VWAP / EMA21 / EMA9) enquanto ainda não tocou a zona ótima
    if (!p.zoneTouched) {
      const baseAnchor = String(p.anchorLabel || '').split('+')[0].replace('_PULLBACK', '');
      const liveAnchorLvl = baseAnchor === 'VWAP'
        ? vwapLive
        : (baseAnchor === 'EMA21' ? ema21 : (baseAnchor === 'EMA9' ? ema9 : 0));
      if (liveAnchorLvl > 0) {
        const roundedLive = this._roundTick(liveAnchorLvl, tick);
        const shiftPts = Math.abs(roundedLive - p.triggerPrice);
        const maxDynamicShift = isWdo ? 3.0 : 90;
        const stillBetterSide = isBuy ? (roundedLive <= currentPrice) : (roundedLive >= currentPrice);
        if (shiftPts >= tick && shiftPts <= maxDynamicShift && stillBetterSide) {
          const invExtra = isWdo ? 3.0 : 140;
          p.triggerPrice = roundedLive;
          p.optimalPrice = roundedLive;
          p.invalidationPrice = isBuy
            ? this._roundTick(roundedLive - invExtra, tick)
            : this._roundTick(roundedLive + invExtra, tick);
        }
      }
    }

    // 1. Invalidação estrutural: rompeu invalidação OU perdeu EMA21 com folga real (nunca cancela no próprio toque da EMA21!)
    const ema21BreakMargin = isWdo ? 2.5 : 100;
    const minTriggerBuffer = isWdo ? 1.5 : 60;
    const ema21InvalidBuy = Math.min(ema21 - ema21BreakMargin, p.triggerPrice - minTriggerBuffer);
    const ema21InvalidSell = Math.max(ema21 + ema21BreakMargin, p.triggerPrice + minTriggerBuffer);
    const lostEma21 = ema21 > 0 && (
      (isBuy && currentPrice < ema21InvalidBuy) ||
      (!isBuy && currentPrice > ema21InvalidSell)
    );
    if (lostEma21) {
      delete this.pendingByAsset[ativo];
      return {
        status: 'INVALIDATED',
        reason: `Sniper ${p.side} cancelado: preço (${currentPrice}) perdeu EMA21 (${ema21}) — estrutura invalidada (proteção anti-faca caindo)!`
      };
    }
    if ((isBuy && currentPrice <= p.invalidationPrice) || (!isBuy && currentPrice >= p.invalidationPrice)) {
      delete this.pendingByAsset[ativo];
      return {
        status: 'INVALIDATED',
        reason: `Sniper ${p.side} cancelado: preço (${currentPrice}) rompeu invalidação ${p.invalidationPrice} (${p.anchorLabel} ${p.optimalPrice}).`
      };
    }

    // 3. FASE 1 — Verifica se o preço tocou o Ponto Ótimo OU confirmou rompimento forte a favor
    if (!p.zoneTouched) {
      if ((isBuy && currentPrice <= p.triggerPrice) || (!isBuy && currentPrice >= p.triggerPrice)) {
        p.zoneTouched = true;
        p.extremeInZone = currentPrice;
        return {
          status: 'WAITING',
          pending: p,
          distRemaining: 0,
          remSec: Math.max(0, Math.ceil((p.expiresAt - nowMs) / 1000)),
          reason: `PONTO ÓTIMO TOCADO (${p.side} @ ${currentPrice} em ${p.anchorLabel} ${p.optimalPrice}) — aguardando virada de +${turnConfirmPts} pt a favor para disparo cirúrgico!`
        };
      }

      // GATILHO DE CONTINUAÇÃO/ROMPIMENTO CONFIRMADO:
      // Apenas no WDO quando perto da EMA9! No WIN, rompimentos sem pullback fazem reteste de 100 pts e violam stop (0% WR) —
      // portanto no WIN o Sniper exige SEMPRE pullback ao ponto ótimo + virada confirmada!
      const probNow = Number((p.signalPayload && p.signalPayload.finalProb) || 0);
      const isStretchedPullbackOnly = Boolean(p.signalPayload && p.signalPayload.sig && p.signalPayload.sig.strategyId === 'SNIPER_PULLBACK_5M');
      const ema9Now = Number((indicators && indicators.ema9) || 0);
      const distFromEma9 = (ema9Now > 0)
        ? (isBuy ? (currentPrice - ema9Now) : (ema9Now - currentPrice))
        : 0;
      const maxBreakoutEma9Dist = isWdo ? 6.0 : 250;
      const favorMove = p.armedPrice > 0
        ? (isBuy ? (currentPrice - p.armedPrice) : (p.armedPrice - currentPrice))
        : 0;
      const minBreakoutPts = isWdo ? 1.5 : 45;
      const maxBreakoutPts = isWdo ? 5.0 : 200;
      if (isWdo && !isStretchedPullbackOnly && distFromEma9 <= maxBreakoutEma9Dist && probNow >= 74 && favorMove >= minBreakoutPts && favorMove <= maxBreakoutPts) {
        const pmConfirmed = isBuy ? pmAggr >= 51 : pmAggr <= 49;
        const bmConfirmed = isBuy ? bmScore >= -10 : bmScore <= 10;
        const domConfirmed = !domReliable || (isBuy ? domImb > 45 : domImb < 55);
        if (pmConfirmed && bmConfirmed && domConfirmed) {
          const triggered = { ...p };
          delete this.pendingByAsset[ativo];
          return {
            status: 'TRIGGER_NOW',
            pending: triggered,
            reason: `SNIPER_ROMPIMENTO_CONFIRMADO: ${triggered.side} em ${currentPrice} (+${Number(favorMove.toFixed(1))} pts a favor do sinal ${triggered.armedPrice} | Prob ${probNow}% | PM=${pmAggr}% | Bookmap=${bmScore})!`
          };
        }
      }

      const distRemaining = Number(Math.abs(currentPrice - p.triggerPrice).toFixed(2));
      const remSec = Math.max(0, Math.ceil((p.expiresAt - nowMs) / 1000));
      return {
        status: 'WAITING',
        pending: p,
        distRemaining,
        remSec,
        reason: `Aguardando melhor ponto ${p.side} @ ${p.triggerPrice} (${p.anchorLabel}) | Atual: ${currentPrice} (faltam ${distRemaining} pts | ${remSec}s).`
      };
    }

    // 4. FASE 2 — Já tocou o Ponto Ótimo! Atualiza o extremo e dispara na virada de 0.5 pt a favor!
    if (isBuy) {
      if (currentPrice < p.extremeInZone) {
        p.extremeInZone = currentPrice;
        return {
          status: 'WAITING',
          pending: p,
          distRemaining: 0,
          remSec: Math.max(0, Math.ceil((p.expiresAt - nowMs) / 1000)),
          reason: `BUY no ponto ótimo buscando melhor fundo (${currentPrice}) — aguardando virada +${turnConfirmPts} pt para entrar no fundo exato!`
        };
      }
      if ((currentPrice - p.extremeInZone) >= turnConfirmPts) {
        const maxChaseFromTrigger = isWdo ? 2.5 : 85;
        if (currentPrice >= (p.triggerPrice + maxChaseFromTrigger)) {
          delete this.pendingByAsset[ativo];
          return {
            status: 'INVALIDATED',
            reason: `Sniper BUY cancelado: preço disparou para ${currentPrice} (+${(currentPrice - p.triggerPrice).toFixed(1)} pts acima do ponto ótimo ${p.triggerPrice}) — proibido perseguir movimento!`
          };
        }
        // Re-validação no instante exato do disparo: nunca dispara BUY se PowerMeter/SuperDOM/Bookmap estiverem vendedores
        // OU se o preço já tiver perdido a EMA9 com folga OR se o IFR Estocástico estiver zerado em queda vertical!
        const baseAnchor = String(p.anchorLabel || '').split('+')[0].replace('_PULLBACK', '');
        const isDeepAnchor = ['VWAP', 'EMA21', 'Ajuste_Ant', 'Fechamento_Ant', 'Abertura_Ant', 'Max_Ant', 'Min_Ant', 'StopATR', 'Suporte', 'Resistencia'].includes(baseAnchor);
        const structuralRef = ema21 > 0 ? ema21 : ema9;
        const bearishImpulseCrash = !isDeepAnchor && stochRsi >= 0 && stochRsi <= 0.15 && ema9 > 0 && currentPrice < ema9;
        const lostEma9OnTrigger = isDeepAnchor
          ? (structuralRef > 0 && currentPrice < (structuralRef - (isWdo ? 1.5 : 40)))
          : (ema9 > 0 && currentPrice < (ema9 - (isWdo ? 1.0 : 20)));
        if ((pmAvailable && pmAggr < 50) || (domReliable && domImb <= 47) || (bmAvailable && bmScore < 0) || bearishImpulseCrash || lostEma9OnTrigger) {
          return {
            status: 'WAITING',
            pending: p,
            distRemaining: 0,
            remSec: Math.max(0, Math.ceil((p.expiresAt - nowMs) / 1000)),
            reason: `Virada BUY em ${currentPrice} segurada: ${lostEma9OnTrigger ? `preço abaixo de ${isDeepAnchor ? 'EMA21' : 'EMA9'} (${isDeepAnchor ? structuralRef : ema9})` : (bearishImpulseCrash ? `vela de queda vertical (StochRSI=${stochRsi} abaixo EMA9 ${ema9})` : `fluxo ainda vendedor (PM=${pmAggr}% | DOM=${domImb}% | Bookmap=${bmScore})`)} — aguardando compradores assumirem!`
          };
        }
        const triggered = { ...p };
        delete this.pendingByAsset[ativo];
        return {
          status: 'TRIGGER_NOW',
          pending: triggered,
          reason: `SNIPER_CIRURGICO_DISPARADO: BUY em ${currentPrice} após rejeição confirmada no fundo ${triggered.extremeInZone} (${triggered.anchorLabel} ${triggered.optimalPrice}) + fluxo comprador!`
        };
      }
    } else {
      if (currentPrice > p.extremeInZone) {
        p.extremeInZone = currentPrice;
        return {
          status: 'WAITING',
          pending: p,
          distRemaining: 0,
          remSec: Math.max(0, Math.ceil((p.expiresAt - nowMs) / 1000)),
          reason: `SELL no ponto ótimo buscando melhor topo (${currentPrice}) — aguardando virada -${turnConfirmPts} pt para entrar no topo exato!`
        };
      }
      if ((p.extremeInZone - currentPrice) >= turnConfirmPts) {
        const maxChaseFromTrigger = isWdo ? 2.5 : 85;
        if (currentPrice <= (p.triggerPrice - maxChaseFromTrigger)) {
          delete this.pendingByAsset[ativo];
          return {
            status: 'INVALIDATED',
            reason: `Sniper SELL cancelado: preço despencou para ${currentPrice} (-${(p.triggerPrice - currentPrice).toFixed(1)} pts abaixo do ponto ótimo ${p.triggerPrice}) — proibido vender no fundo!`
          };
        }
        // Re-validação no instante exato do disparo: nunca dispara SELL se PowerMeter/SuperDOM/Bookmap estiverem compradores
        // OU se o preço já tiver rompido acima da EMA9 (reversão compradora ativa) OR vela explosiva de alta!
        const baseAnchor = String(p.anchorLabel || '').split('+')[0].replace('_PULLBACK', '');
        const isDeepAnchor = ['VWAP', 'EMA21', 'Ajuste_Ant', 'Fechamento_Ant', 'Abertura_Ant', 'Max_Ant', 'Min_Ant', 'StopATR', 'Suporte', 'Resistencia'].includes(baseAnchor);
        const structuralRef = ema21 > 0 ? ema21 : ema9;
        const bullishImpulseRally = !isDeepAnchor && stochRsi >= 0.85 && ema9 > 0 && currentPrice >= ema9 - (isWdo ? 1.0 : 30);
        const brokeAboveEma9OnTrigger = isDeepAnchor
          ? (structuralRef > 0 && currentPrice > (structuralRef + (isWdo ? 1.5 : 40)))
          : (ema9 > 0 && currentPrice > (ema9 + (isWdo ? 1.0 : 20)));
        if ((pmAvailable && pmAggr > 50) || (domReliable && domImb >= 53) || (bmAvailable && bmScore > 0) || bullishImpulseRally || brokeAboveEma9OnTrigger) {
          return {
            status: 'WAITING',
            pending: p,
            distRemaining: 0,
            remSec: Math.max(0, Math.ceil((p.expiresAt - nowMs) / 1000)),
            reason: `Virada SELL em ${currentPrice} segurada: ${brokeAboveEma9OnTrigger ? `preço rompeu acima de ${isDeepAnchor ? 'EMA21' : 'EMA9'} (${isDeepAnchor ? structuralRef : ema9})` : (bullishImpulseRally ? `vela explosiva de alta (StochRSI=${stochRsi} na/acima EMA9 ${ema9})` : `fluxo ainda comprador (PM=${pmAggr}% | DOM=${domImb}% | Bookmap=${bmScore})`)} — aguardando vendedores assumirem!`
          };
        }
        const triggered = { ...p };
        delete this.pendingByAsset[ativo];
        return {
          status: 'TRIGGER_NOW',
          pending: triggered,
          reason: `SNIPER_CIRURGICO_DISPARADO: SELL em ${currentPrice} após rejeição confirmada no topo ${triggered.extremeInZone} (${triggered.anchorLabel} ${triggered.optimalPrice}) + fluxo vendedor!`
        };
      }
    }

    return {
      status: 'WAITING',
      pending: p,
      distRemaining: 0,
      remSec: Math.max(0, Math.ceil((p.expiresAt - nowMs) / 1000)),
      reason: `Na zona ótima ${p.side} (extremo ${p.extremeInZone}) — aguardando virada de ${turnConfirmPts} pt a favor.`
    };
  }
}

module.exports = { OptimalEntryPointFinder };
