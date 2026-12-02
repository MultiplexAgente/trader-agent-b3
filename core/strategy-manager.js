/**
 * strategy-manager.js
 * Gerenciador de Estratégias Quantitativas Independentes B3
 * 
 * Implementa de forma controlada os 3 setups validados na pesquisa quantitativa:
 * - 1. WIN: Rompimento VAH/VAL (Volume Profile) [Stop 2 ATR / Alvo 1 ATR]
 * - 2. WIN: Momentum da Manhã (09:15-11:30) [Stop 1 ATR / Alvo 2 ATR]
 * - 3. WDO: Rejeição no POC (Ponto de Equilíbrio) [Stop 2 ATR / Alvo 1 ATR]
 * 
 * Regras Estritas:
 * - Identificação individual por setup
 * - Controle de exposição: Proibido 2 ordens simultâneas no mesmo ativo
 * - Sem Gale ou Martingale
 * - Estatísticas separadas para WIN e WDO
 * - Execução via atalhos nativos comprovados (ALT+C, ALT+V, ALT+Z)
 * - Modo Simulador / Replay (Conta Real protegida e desabilitada)
 */

const EventEmitter = require('events');
const win32Bridge = require('./win32-bridge');
const riskManager = require('./risk-manager');
const contextualAnalyzer = require('./contextual-technical-analyzer');
const probabilityFilterManager = require('./probability-filter-manager');

class StrategyManager extends EventEmitter {
  constructor() {
    super();

    // Definição das 3 Estratégias
    this.strategies = {
      STRAT_WIN_BREAKOUT_VAH_VAL: {
        id: 'STRAT_WIN_BREAKOUT_VAH_VAL',
        name: 'WIN: Rompimento VAH/VAL',
        ativo: 'WIN',
        enabled: true,
        riskReward: { stopMult: 2.0, targetMult: 1.0 }, // Stop 2 ATR / Alvo 1 ATR
        stats: { signals: 0, trades: 0, wins: 0, losses: 0, netPnl: 0, maxDrawdown: 0 }
      },
      STRAT_WIN_MORNING_MOMENTUM: {
        id: 'STRAT_WIN_MORNING_MOMENTUM',
        name: 'WIN: Momentum da Manhã',
        ativo: 'WIN',
        enabled: true,
        riskReward: { stopMult: 1.0, targetMult: 2.0 }, // Stop 1 ATR / Alvo 2 ATR
        timeWindow: { startHour: 9, startMin: 15, endHour: 11, endMin: 30 },
        stats: { signals: 0, trades: 0, wins: 0, losses: 0, netPnl: 0, maxDrawdown: 0 }
      },
      STRAT_WDO_POC_REJECTION: {
        id: 'STRAT_WDO_POC_REJECTION',
        name: 'WDO: Rejeição no POC',
        ativo: 'WDO',
        enabled: true,
        riskReward: { stopMult: 2.0, targetMult: 1.0 }, // Stop 2 ATR / Alvo 1 ATR
        stats: { signals: 0, trades: 0, wins: 0, losses: 0, netPnl: 0, maxDrawdown: 0 }
      },
      STRAT_CONFLUENCIA_TECNICA: {
        id: 'STRAT_CONFLUENCIA_TECNICA',
        name: 'Matriz Técnica (6 Indicadores)',
        ativo: 'WIN',
        enabled: true,
        riskReward: { stopMult: 1.5, targetMult: 1.5 },
        stats: { signals: 0, trades: 0, wins: 0, losses: 0, netPnl: 0, maxDrawdown: 0 }
      }
    };

    // Controle de Exposição por Ativo (Trava de concorrência)
    this.activePositions = {
      WIN: null,
      WDO: null
    };

    this.signalsLog = [];
    this.tradesLog = [];
  }

  // ==========================================
  // AVALIAÇÃO INDIVIDUAL DOS 3 SETUPS
  // ==========================================

  evaluateStrategies(marketFeed) {
    const {
      ativo = 'WIN',
      currentPrice,
      base1mCandles = [],
      platformIndicators = null,
      cumulativeDelta: liveCumDelta = null,
      aggressionRatio: liveAggression = null,
      platformClock = null
    } = marketFeed;

    // Probabilidade calibrada (walk-forward) só vale para o sinal medido: VAH/VAL do perfil de volume real
    // com candles de 1 minuto. Sem 90 candles reais acumulados NÃO há sinal (nada de bandas proxy).
    if (!base1mCandles || base1mCandles.length < 90) {
      return {
        triggered: false,
        reason: `Aquecimento do feed ao vivo: ${base1mCandles ? base1mCandles.length : 0}/90 candles reais de 1 minuto. Sem perfil de volume válido não há sinal calibrado.`
      };
    }

    // REGRA ESTRITA: Se já houver QUALQUER posição aberta, bloqueia 100% novos sinais
    const hasActivePosition = riskManager.currentPosition || (this.activePositions && Object.values(this.activePositions).some(pos => pos !== null));
    if (hasActivePosition) {
      return {
        triggered: false,
        reason: `REGRA DE POSIÇÃO ÚNICA: Posição aberta já detectada em andamento. Proibido abrir nova operação!`
      };
    }

    // REGRA DE COOLDOWN ANTI-ALEATÓRIO (2 MINUTOS OBRIGATÓRIOS ENTRE TRADES):
    if (riskManager.isCooldownActive()) {
      const remainingSec = Math.ceil(riskManager.getCooldownRemainingMs() / 1000);
      return {
        triggered: false,
        reason: `COOLDOWN OBRIGATÓRIO (2 MINUTOS): Intervalo mínimo entre trades em andamento. Faltam ${remainingSec}s.`
      };
    }

    const lastCandle = (base1mCandles && base1mCandles.length > 0)
      ? base1mCandles[base1mCandles.length - 1]
      : { time: new Date().toISOString(), close: currentPrice };

    let timePart = '09:30';
    if (platformClock && /^\d{2}:\d{2}/.test(platformClock)) {
      timePart = platformClock.slice(0, 5);
    } else if (lastCandle.time && lastCandle.time.includes('T')) {
      timePart = lastCandle.time.split('T')[1].slice(0, 5);
    }
    const hour = parseInt(timePart.slice(0, 2), 10);
    const minute = parseInt(timePart.slice(3, 5), 10);

    let technicalReport = null;
    let atr, vwap, poc, vah, val, ema9, ema21, candleDelta, aggressionRatio, rsiVal, raviVal;

    if (base1mCandles && base1mCandles.length >= 90) {
      technicalReport = contextualAnalyzer.analyzeFullContext({
        ativo,
        currentPrice,
        base1mCandles,
        platformIndicators
      });
      const m5 = technicalReport.detailedReadings.timeframe5m || {};
      const m30 = technicalReport.detailedReadings.timeframe30m || technicalReport.detailedReadings.timeframe60m || technicalReport.detailedReadings.timeframe15m || {};
      const pi = platformIndicators || {};

      atr = Math.max(ativo === 'WIN' ? 40 : 3.0, m5.frassonATR ? m5.frassonATR.atr : 50);
      vwap = pi.vwap > 0 ? pi.vwap : (m5.vwapBands ? m5.vwapBands.bands.vwap : currentPrice);
      poc = (m30.volumeProfile && m30.volumeProfile.poc > 0) ? m30.volumeProfile.poc : (pi.poc > 0 ? pi.poc : currentPrice);
      vah = (m30.volumeProfile && m30.volumeProfile.vah > 0) ? m30.volumeProfile.vah : (pi.vah > 0 ? pi.vah : currentPrice);
      val = (m30.volumeProfile && m30.volumeProfile.val > 0) ? m30.volumeProfile.val : (pi.val > 0 ? pi.val : currentPrice);
      ema9 = pi.ema9 > 0 ? pi.ema9 : (m5.movingAverages ? m5.movingAverages.ema9 : currentPrice);
      ema21 = pi.ema21 > 0 ? pi.ema21 : (m5.movingAverages ? m5.movingAverages.ema21 : currentPrice);
      candleDelta = (m5.delta && m5.delta.candleDelta !== 0) ? m5.delta.candleDelta : (pi.candleDeltaSaldo || liveCumDelta || 0);
      aggressionRatio = (m5.delta && m5.delta.aggressionRatio !== 50.0) ? m5.delta.aggressionRatio : (liveAggression || 50.0);
      rsiVal = m5.rsi ? (m5.rsi.rsi !== undefined ? m5.rsi.rsi : m5.rsi.value) : 50;
      raviVal = m5.ravi ? m5.ravi.ravi : 0;
    } else {
      return { triggered: false, reason: 'Candles insuficientes (mínimo 90 barras reais).' };
    }

    // Snapshot individual dos 6 indicadores no instante da avaliação (Dimensão 1)
    const indicatorSnapshot = {
      vwapBands: {
        signal: currentPrice > vwap ? 'BUY' : 'SELL',
        value: vwap
      },
      movingAverages: {
        signal: ema9 > ema21 ? 'BUY' : 'SELL',
        value: `${ema9}/${ema21}`
      },
      frassonATR: {
        signal: platformIndicators && platformIndicators.atrLower > 0 && currentPrice <= platformIndicators.atrLower ? 'BUY' : (platformIndicators && platformIndicators.atrUpper > 0 && currentPrice >= platformIndicators.atrUpper ? 'SELL' : 'NEUTRAL'),
        value: atr
      },
      rsi: {
        signal: rsiVal <= 35 ? 'BUY' : (rsiVal >= 65 ? 'SELL' : 'NEUTRAL'),
        value: rsiVal
      },
      ravi: {
        signal: raviVal > 0.15 ? (ema9 > ema21 ? 'BUY' : 'SELL') : 'NEUTRAL',
        value: raviVal
      },
      deltaVolume: {
        signal: candleDelta > 0 && aggressionRatio >= 52 ? 'BUY' : (candleDelta < 0 && aggressionRatio <= 48 ? 'SELL' : 'NEUTRAL'),
        value: `${candleDelta} / ${aggressionRatio.toFixed(1)}%`
      }
    };

    let triggeredSignal = null;

    // -------------------------------------------------------------
    // ESTRATÉGIA 1: WIN — Rompimento VAH/VAL
    // -------------------------------------------------------------
    if (ativo === 'WIN' && this.strategies.STRAT_WIN_BREAKOUT_VAH_VAL.enabled) {
      const strat = this.strategies.STRAT_WIN_BREAKOUT_VAH_VAL;
      const upperExhausted = (platformIndicators && platformIndicators.atrUpper > 0 && currentPrice >= platformIndicators.atrUpper) || rsiVal >= 75;
      const lowerExhausted = (platformIndicators && platformIndicators.atrLower > 0 && currentPrice <= platformIndicators.atrLower) || rsiVal <= 25;
      // Melhor preço: só entra perto da borda rompida. Passou de 35% do ATR além do VAH/VAL = perseguição de preço.
      const maxChasePts = Math.max(40, Math.round(atr * 0.35));
      const buyChasing = currentPrice - vah > maxChasePts;
      const sellChasing = val - currentPrice > maxChasePts;
      // Alinhamento com o preço justo do dia: compra só acima da VWAP, venda só abaixo da VWAP
      const buyAligned = currentPrice > vwap && ema9 >= ema21;
      const sellAligned = currentPrice < vwap && ema9 <= ema21;

      // Compra: Rompimento acima do VAH, agressão >= 62%, candle delta positivo, sem exaustão e sem perseguir preço
      if (currentPrice > vah && aggressionRatio >= 62.0 && candleDelta > 0 && !upperExhausted && !buyChasing && buyAligned) {
        triggeredSignal = {
          strategyId: strat.id,
          strategyName: strat.name,
          ativo,
          side: 'BUY',
          price: currentPrice,
          stopPoints: ativo === 'WIN' ? 200 : Math.round(atr * strat.riskReward.stopMult),
          targetPoints: ativo === 'WIN' ? 200 : Math.round(atr * strat.riskReward.targetMult),
          conditionsMet: [
            `Rompimento acima do VAH (${vah})`,
            `Agressão Compradora institucional (${aggressionRatio.toFixed(1)}% >= 62%)`,
            `Delta positivo (+${candleDelta}) com espaço antes da exaustão ATR`
          ]
        };
      }
      // Venda: Rompimento abaixo do VAL, agressão vendedora >= 62% (ratio <= 38%), candle delta negativo, sem exaustão no fundo
      else if (currentPrice < val && aggressionRatio <= 38.0 && candleDelta < 0 && !lowerExhausted && !sellChasing && sellAligned) {
        triggeredSignal = {
          strategyId: strat.id,
          strategyName: strat.name,
          ativo,
          side: 'SELL',
          price: currentPrice,
          stopPoints: ativo === 'WIN' ? 200 : Math.round(atr * strat.riskReward.stopMult),
          targetPoints: ativo === 'WIN' ? 200 : Math.round(atr * strat.riskReward.targetMult),
          conditionsMet: [
            `Rompimento abaixo do VAL (${val})`,
            `Agressão Vendedora institucional (${(100 - aggressionRatio).toFixed(1)}% >= 62%)`,
            `Delta por candle negativo (${candleDelta})`
          ]
        };
      }
    }

    // -------------------------------------------------------------
    // ESTRATÉGIA 2: WIN — Momentum da Manhã (09:15 às 11:30)
    // -------------------------------------------------------------
    if (!triggeredSignal && ativo === 'WIN' && this.strategies.STRAT_WIN_MORNING_MOMENTUM.enabled) {
      const strat = this.strategies.STRAT_WIN_MORNING_MOMENTUM;
      const inWindow = (hour === 9 && minute >= 15) || hour === 10 || (hour === 11 && minute <= 30);

      if (inWindow) {
        // Compra: Preço acima da VWAP, MM9 > MM21, agressão compradora >= 60%
        if (currentPrice > vwap && ema9 > ema21 && aggressionRatio >= 60.0) {
          triggeredSignal = {
            strategyId: strat.id,
            strategyName: strat.name,
            ativo,
            side: 'BUY',
            price: currentPrice,
            stopPoints: Math.round(atr * strat.riskReward.stopMult),
            targetPoints: Math.round(atr * strat.riskReward.targetMult),
            conditionsMet: [
              `Janela da manhã ativa (${String(hour).padStart(2,'0')}:${String(minute).padStart(2,'0')})`,
              `Preço acima da VWAP diária (${vwap})`,
              `Alinhamento de médias (MM9: ${ema9} > MM21: ${ema21})`,
              `Agressão Compradora institucional (${aggressionRatio.toFixed(1)}% >= 60%)`
            ]
          };
        }
        // Venda: Preço abaixo da VWAP, MM9 < MM21, agressão vendedora >= 60% (ratio <= 40%)
        else if (currentPrice < vwap && ema9 < ema21 && aggressionRatio <= 40.0) {
          triggeredSignal = {
            strategyId: strat.id,
            strategyName: strat.name,
            ativo,
            side: 'SELL',
            price: currentPrice,
            stopPoints: Math.round(atr * strat.riskReward.stopMult),
            targetPoints: Math.round(atr * strat.riskReward.targetMult),
            conditionsMet: [
              `Janela da manhã ativa (${String(hour).padStart(2,'0')}:${String(minute).padStart(2,'0')})`,
              `Preço abaixo da VWAP diária (${vwap})`,
              `Alinhamento de médias (MM9: ${ema9} < MM21: ${ema21})`,
              `Agressão Vendedora institucional (${(100 - aggressionRatio).toFixed(1)}% >= 60%)`
            ]
          };
        }
      }
    }

    // -------------------------------------------------------------
    // ESTRATÉGIA 3: WDO — Rejeição no POC
    // -------------------------------------------------------------
    if (!triggeredSignal && ativo === 'WDO' && this.strategies.STRAT_WDO_POC_REJECTION.enabled) {
      const strat = this.strategies.STRAT_WDO_POC_REJECTION;
      const distPoc = Math.abs(currentPrice - poc);
      const isNearPoc = distPoc <= atr * 0.3;

      if (isNearPoc) {
        // Rejeição em Suporte no POC: Preço testa POC por cima com agressão compradora e delta positivo
        if (currentPrice >= poc && aggressionRatio >= 58.0 && candleDelta > 0) {
          triggeredSignal = {
            strategyId: strat.id,
            strategyName: strat.name,
            ativo,
            side: 'BUY',
            price: currentPrice,
            stopPoints: Math.round(atr * strat.riskReward.stopMult),
            targetPoints: Math.round(atr * strat.riskReward.targetMult),
            conditionsMet: [
              `Teste de proximidade do POC (${poc}), distância: ${distPoc.toFixed(1)} <= 0.3 ATR (${(atr * 0.3).toFixed(1)})`,
              `Rejeição de suporte confirmada com agressão compradora (${aggressionRatio.toFixed(1)}% >= 58%)`,
              `Delta por candle positivo (+${candleDelta})`
            ]
          };
        }
        // Rejeição em Resistência no POC: Preço testa POC por baixo com agressão vendedora e delta negativo
        else if (currentPrice <= poc && aggressionRatio <= 42.0 && candleDelta < 0) {
          triggeredSignal = {
            strategyId: strat.id,
            strategyName: strat.name,
            ativo,
            side: 'SELL',
            price: currentPrice,
            stopPoints: Math.round(atr * strat.riskReward.stopMult),
            targetPoints: Math.round(atr * strat.riskReward.targetMult),
            conditionsMet: [
              `Teste de proximidade do POC (${poc}), distância: ${distPoc.toFixed(1)} <= 0.3 ATR`,
              `Rejeição de resistência confirmada com agressão vendedora (${(100 - aggressionRatio).toFixed(1)}% >= 58%)`,
              `Delta por candle negativo (${candleDelta})`
            ]
          };
        }
      }
    }

    if (triggeredSignal) {
      triggeredSignal.indicatorSnapshot = indicatorSnapshot;

      // Validação estrita do filtro de probabilidade configurável
      const probEval = probabilityFilterManager.evaluateSetup({
        setupId: triggeredSignal.strategyId,
        ativo: triggeredSignal.ativo
      });

      triggeredSignal.probabilityEvaluation = probEval;

      if (!probEval.approved) {
        return {
          triggered: false,
          blockedByProbabilityFilter: true,
          signal: triggeredSignal,
          indicatorSnapshot,
          reason: `Sinal [${triggeredSignal.strategyName}] BLOQUEADO pelo filtro de probabilidade: ${probEval.reason}`
        };
      }

      this.strategies[triggeredSignal.strategyId].stats.signals++;
      this.signalsLog.push({
        id: `sig-${Date.now()}`,
        timestamp: lastCandle.time,
        ...triggeredSignal
      });
      return { triggered: true, signal: triggeredSignal };
    }

    // -------------------------------------------------------------
    // ESTRATÉGIA 4: Confluência da Matriz Técnica de 6 Indicadores (VWAP, EMA, RSI, ATR, RAVI, Delta)
    // -------------------------------------------------------------
    if (!triggeredSignal && technicalReport && technicalReport.approvedForExecution) {
      const isBuy = technicalReport.classification.includes('COMPRA');
      const isSell = technicalReport.classification.includes('VENDA');
      if (isBuy || isSell) {
        const strat = this.strategies.STRAT_CONFLUENCIA_TECNICA;
        const side = isBuy ? 'BUY' : 'SELL';
        const conds = (technicalReport.confluenceAnalysis.favorableFactors && technicalReport.confluenceAnalysis.favorableFactors.length > 0)
          ? technicalReport.confluenceAnalysis.favorableFactors
          : [`Classificação Técnica: ${technicalReport.classification}`];

        // Validação estatística rigorosa via probability filter manager
        const probEval = probabilityFilterManager.evaluateSetup({
          setupId: strat.id,
          ativo,
          technicalConfluenceScore: technicalReport.technicalConfluenceScore,
          qualitativeClassification: technicalReport.classification
        });

        if (!probEval.approved) {
          return {
            triggered: false,
            blockedByProbabilityFilter: true,
            reason: `Sinal [${strat.name}] BLOQUEADO: ${probEval.reason}`,
            indicatorSnapshot
          };
        }

        triggeredSignal = {
          strategyId: strat.id,
          strategyName: strat.name,
          ativo,
          side,
          price: currentPrice,
          stopPoints: ativo === 'WIN' ? 200 : Math.round(atr * strat.riskReward.stopMult),
          targetPoints: ativo === 'WIN' ? 200 : Math.round(atr * strat.riskReward.targetMult),
          conditionsMet: [
            ...conds,
            `Confluência Técnica (${technicalReport.technicalConfluenceScore}%) com calibração validada`
          ],
          probabilityEvaluation: probEval,
          indicatorSnapshot
        };

        strat.stats.signals++;
        this.signalsLog.push({
          id: `sig-${Date.now()}`,
          timestamp: lastCandle.time,
          ...triggeredSignal
        });
        return { triggered: true, signal: triggeredSignal };
      }
    }

    return { triggered: false, indicatorSnapshot, reason: 'Nenhum setup atingiu as condições exatas de gatilho.' };
  }

  // ==========================================
  // DISPARO SEGURO VIA ATALHOS NATIVOS
  // ==========================================

  /**
   * Executa um sinal aprovado.
   * - dataSource 'LIVE_FEED': envia ordem à plataforma pelo execution-router no ambiente
   *   selecionado pelo usuário (SIMULATION ou REAL), usando a quantidade definida pelo usuário.
   * - dataSource 'HISTORICAL_REPLAY': execução VIRTUAL isolada (zero envio à plataforma).
   */
  async executeSignal(signal, contracts = 1, options = {}) {
    const dataSource = options.dataSource || 'HISTORICAL_REPLAY';
    if (riskManager.currentPosition) {
      console.warn('[BLOQUEIO] Tentativa de disparo com posição já aberta. Abertura rejeitada.');
      return { blocked: true, reason: 'Já existe posição aberta' };
    }
    if (riskManager.isCooldownActive()) {
      const remainingSec = Math.ceil(riskManager.getCooldownRemainingMs() / 1000);
      console.warn(`[BLOQUEIO DE COOLDOWN] Tentativa de disparo antes de 120 segundos. Faltam ${remainingSec}s.`);
      return { blocked: true, reason: `Aguarde ${remainingSec}s de cooldown.` };
    }
    const { strategyId, ativo, side, price, stopPoints, targetPoints } = signal;

    let execution;
    let executedContracts = Math.max(1, parseInt(contracts, 10) || 1);
    if (dataSource === 'LIVE_FEED') {
      const router = options.router || require('./execution-router');
      execution = await router.dispatch({ signal, dataSource });
      if (!execution.dispatched || !execution.executionConfirmed) {
        return { blocked: true, reason: execution.reason || 'Ordem enviada, aguardando confirmação real de abertura de posição na boleta.', execution };
      }
      executedContracts = execution.contracts;
    } else {
      execution = {
        dispatched: false,
        virtual: true,
        status: 'EXECUCAO_VIRTUAL_REPLAY',
        reason: 'Replay histórico: posição virtual isolada para aprendizado, sem envio à plataforma.'
      };
    }

    this.activePositions[ativo] = {
      strategyId,
      side,
      entryPrice: price,
      contracts: executedContracts,
      entryTime: new Date().toISOString(),
      virtual: !!execution.virtual,
      platformConfirmed: !!(execution && execution.executionConfirmed)
    };

    if (this.strategies[strategyId]) this.strategies[strategyId].stats.trades++;

    riskManager.openPosition({
      side,
      ativo,
      entryPrice: price,
      userPlatformStopLoss: null,
      isStopConfirmedOnPlatform: false,
      userPlatformTakeProfit: side === 'BUY' ? price + targetPoints : price - targetPoints,
      strategyId,
      strategyName: signal.strategyName,
      indicatorSnapshot: signal.indicatorSnapshot || {},
      multitimeframeStatus: signal.multitimeframeStatus || null,
      predictedScenario: {
        side,
        entryPrice: price,
        targetPoints,
        stopPoints,
        estimatedProbability: signal.probabilityEvaluation ? signal.probabilityEvaluation.calibratedProbability : null
      }
    });

    this.emit('strategy_trade_opened', {
      strategyId,
      ativo,
      side,
      entryPrice: price,
      stopPoints,
      targetPoints,
      contracts: executedContracts,
      dataSource,
      execution
    });

    return { executed: true, execution };
  }

  // Notificação de encerramento de trade (chamada quando zerado ou atingido stop/alvo)
  notifyPositionClosed(ativo, exitPrice, isWin, netPnl) {
    const openPos = this.activePositions[ativo];
    if (openPos) {
      const strat = this.strategies[openPos.strategyId];
      if (strat) {
        if (isWin) strat.stats.wins++;
        else strat.stats.losses++;
        strat.stats.netPnl += netPnl;
      }
      this.activePositions[ativo] = null; // Libera trava de exposição
    }
  }

  getStatus() {
    return {
      activePositions: this.activePositions,
      strategies: this.strategies,
      totalSignals: this.signalsLog.length,
      totalTrades: this.tradesLog.length
    };
  }
}

module.exports = new StrategyManager();
