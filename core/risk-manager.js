/**
 * risk-manager.js
 * Gestão Dinâmica de Posição e Risco Operacional
 * 
 * - Breakeven Automático: Ao abrir lucro de +20 a +50 pontos (WIN), move Stop para o 0 a 0.
 * - Trailing Stop / Esticar Alvo: Se o fluxo institucional confirmar confluência, estica alvo na VWAP Band.
 * - Zerar Imediato: Se houver reversão abrupta do fluxo contrário com agressão violenta.
 * - Limite de perda diária e meta diária de ganho.
 */

const EventEmitter = require('events');

class RiskManager extends EventEmitter {
  constructor() {
    super();
    this.currentPosition = null; // { side: 'BUY' | 'SELL', ativo: 'WIN', entryPrice: 128500, contracts: 1, stopLoss: 128350, takeProfit: 128800, breakevenHit: false }
    this.tradesHistory = [];
    this.dailyPnl = 0; // Resultado financeiro acumulado em R$
    this.dailyMaxLoss = -500; // Limite de perda diária R$ 500
    this.dailyTarget = 800; // Meta de ganho diário R$ 800
    this.winCount = 0;
    this.lossCount = 0;

    // REGRA DE COOLDOWN ANTI-ORDENS ALEATÓRIAS:
    // Mínimo obrigatório de 2 minutos (120.000 ms) entre operações
    this.minIntervalBetweenTradesMs = 120000;
    this.lastTradeTime = 0;

    // Configurações por Ativo
    this.config = {
      WIN: {
        tickSize: 5,
        pointValue: 0.20, // R$ 0,20 por ponto por minicontrato
        breakevenTriggerPoints: 999999, // Desativado: o usuário decide manualmente se move o Stop Gain
        defaultStopLossPoints: 200, // ESTRITAMENTE FIXO EM 200 PTS CONFORME DIRETRIZ SOBERANA DO USUÁRIO
        defaultTakeProfitPoints: 200, // GAIN BASE EM 200 PTS (RELAÇÃO 1:1)
        trailingStepPoints: 999999 // Desativado: usuário decide manualmente se estica o gain além de 200 pts
      },
      WDO: {
        tickSize: 0.5,
        pointValue: 10.0, // R$ 10,00 por ponto por minicontrato
        breakevenTriggerPoints: 2.0, // Ao atingir +2.0 pts, move para 0 a 0
        defaultStopLossPoints: 5.0,
        defaultTakeProfitPoints: 10.0,
        trailingStepPoints: 1.5
      }
    };
  }

  /**
   * Retorna os milissegundos restantes do cooldown de 2 minutos
   */
  getCooldownRemainingMs() {
    if (!this.lastTradeTime) return 0;
    const elapsed = Date.now() - this.lastTradeTime;
    return Math.max(0, this.minIntervalBetweenTradesMs - elapsed);
  }

  /**
   * Verifica se o cooldown de 2 minutos ainda está ativo
   */
  isCooldownActive() {
    return this.getCooldownRemainingMs() > 0;
  }

  /**
   * Abre nova posição (Regra estrita: apenas se NÃO houver posição aberta e com intervalo >= 2 minutos)
   */
  openPosition(orderData) {
    if (this.currentPosition) {
      const err = new Error('REGRA ESTRITA: Já existe uma posição aberta! É ESTRITAMENTE PROIBIDO abrir nova operação antes de encerrar a atual.');
      console.warn(`[BLOQUEIO DE POSIÇÃO] ${err.message}`);
      throw err;
    }

    if (this.isCooldownActive()) {
      const remainingSec = Math.ceil(this.getCooldownRemainingMs() / 1000);
      const err = new Error(`REGRA DE COOLDOWN (ANTI-ALEATÓRIO): Intervalo obrigatório de 2 minutos entre operações não concluído. Restam ${remainingSec}s.`);
      console.warn(`[BLOQUEIO DE COOLDOWN] ${err.message}`);
      throw err;
    }

    this.lastTradeTime = Date.now();
    const { side, ativo = 'WIN', entryPrice, contracts = 1, vwapTarget, strategyId, strategyName, indicatorSnapshot, multitimeframeStatus, predictedScenario } = orderData;
    const cfg = this.config[ativo] || this.config.WIN;

    const stopDistance = cfg.defaultStopLossPoints;
    const profitDistance = cfg.defaultTakeProfitPoints;

    const stopLoss = side === 'BUY' ? entryPrice - stopDistance : entryPrice + stopDistance;
    const takeProfit = vwapTarget || (side === 'BUY' ? entryPrice + profitDistance : entryPrice - profitDistance);

    this.currentPosition = {
      id: `pos-${Date.now()}`,
      side,
      ativo,
      entryPrice,
      currentPrice: entryPrice,
      contracts,
      stopLoss,
      takeProfit,
      highestPrice: entryPrice,
      lowestPrice: entryPrice,
      breakevenHit: false,
      trailingActive: false,
      openTime: new Date().toISOString(),
      unrealizedPnl: 0,
      points: 0,
      strategyId: strategyId || null,
      strategyName: strategyName || null,
      indicatorSnapshot: indicatorSnapshot || {},
      multitimeframeStatus: multitimeframeStatus || null,
      predictedScenario: predictedScenario || null
    };

    this.emit('position_opened', this.currentPosition);
    return this.currentPosition;
  }

  /**
   * Atualiza a posição a cada variação de preço / snapshot técnico
   * Avalia: Breakeven Automático, Trailing Stop e Zerar Imediato
   */
  updatePosition(currentPrice, technicalSnapshot = {}) {
    if (!this.currentPosition) return null;

    const pos = this.currentPosition;
    const cfg = this.config[pos.ativo] || this.config.WIN;
    pos.currentPrice = currentPrice;

    // Cálculo de pontos e PnL não realizado
    let points = 0;
    if (pos.side === 'BUY') {
      points = currentPrice - pos.entryPrice;
      if (currentPrice > pos.highestPrice) pos.highestPrice = currentPrice;
    } else {
      points = pos.entryPrice - currentPrice;
      if (currentPrice < pos.lowestPrice) pos.lowestPrice = currentPrice;
    }

    pos.points = points;
    pos.unrealizedPnl = points * cfg.pointValue * pos.contracts;

    // 1. REGRA: BREAKEVEN AUTOMÁTICO (+20 a +50 pontos no WIN)
    if (!pos.breakevenHit && points >= cfg.breakevenTriggerPoints) {
      pos.breakevenHit = true;
      // Coloca Stop no preço de entrada (0 a 0)
      pos.stopLoss = pos.entryPrice;
      this.emit('breakeven_triggered', {
        positionId: pos.id,
        newStopLoss: pos.stopLoss,
        pointsGain: points,
        message: `BREAKEVEN ATIVADO (+${points} pts)! Stop Loss ajustado para 0 a 0 (${pos.stopLoss}).`
      });
    }

    // 2. REGRA: TRAILING STOP / ESTICAR ALVO NA VWAP BAND
    if (pos.breakevenHit && points >= cfg.breakevenTriggerPoints * 1.8) {
      pos.trailingActive = true;
      if (pos.side === 'BUY') {
        const potentialNewStop = currentPrice - cfg.trailingStepPoints;
        if (potentialNewStop > pos.stopLoss) {
          pos.stopLoss = potentialNewStop;
          this.emit('trailing_stop_moved', { positionId: pos.id, newStop: pos.stopLoss });
        }
      } else {
        const potentialNewStop = currentPrice + cfg.trailingStepPoints;
        if (potentialNewStop < pos.stopLoss) {
          pos.stopLoss = potentialNewStop;
          this.emit('trailing_stop_moved', { positionId: pos.id, newStop: pos.stopLoss });
        }
      }
    }

    // 3. REGRA ESTRITA: O AGENTE NÃO TEM PERMISSÃO DE ENCERRAR OU ZERAR OPERAÇÕES!
    // Abertura é a única autorização do agente.
    // Todas as saídas e encerramentos são de controle exclusivo manual do usuário.
    return { action: 'HOLD', position: pos, userControlsExit: true };
  }

  /**
   * Encerra a posição atual e arquiva no histórico
   */
  closePosition(exitPrice, reason = 'Normal') {
    if (!this.currentPosition) return null;

    const pos = this.currentPosition;
    const cfg = this.config[pos.ativo] || this.config.WIN;

    let points = 0;
    if (pos.side === 'BUY') {
      points = exitPrice - pos.entryPrice;
    } else {
      points = pos.entryPrice - exitPrice;
    }

    const pnl = points * cfg.pointValue * pos.contracts;
    this.dailyPnl += pnl;

    if (pnl > 0) this.winCount++;
    else if (pnl < 0) this.lossCount++;

    const closedTrade = {
      ...pos,
      exitPrice,
      closeTime: new Date().toISOString(),
      closedPnl: pnl,
      closedPoints: points,
      closeReason: reason,
      isWin: pnl > 0
    };

    this.tradesHistory.unshift(closedTrade);
    this.currentPosition = null;
    this.lastTradeTime = Date.now(); // Inicia novo cooldown obrigatório de 2 minutos após encerramento

    this.emit('position_closed', closedTrade);
    return closedTrade;
  }

  /**
   * Resumo de métricas operacionais
   */
  getTelemetryStats() {
    const totalTrades = this.winCount + this.lossCount;
    const winRate = totalTrades > 0 ? (this.winCount / totalTrades) * 100 : 0;

    return {
      dailyPnl: Number(this.dailyPnl.toFixed(2)),
      dailyTarget: this.dailyTarget,
      dailyMaxLoss: this.dailyMaxLoss,
      targetReached: this.dailyPnl >= this.dailyTarget,
      maxLossReached: this.dailyPnl <= this.dailyMaxLoss,
      winRate: Number(winRate.toFixed(1)),
      winCount: this.winCount,
      lossCount: this.lossCount,
      totalTrades,
      currentPosition: this.currentPosition,
      cooldown: {
        active: this.isCooldownActive(),
        remainingSeconds: Math.ceil(this.getCooldownRemainingMs() / 1000),
        minIntervalSeconds: 120
      },
      recentTrades: this.tradesHistory.slice(0, 15)
    };
  }
}

module.exports = new RiskManager();
