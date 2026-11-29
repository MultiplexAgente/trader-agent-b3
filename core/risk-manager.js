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

    // Configurações por Ativo
    this.config = {
      WIN: {
        tickSize: 5,
        pointValue: 0.20, // R$ 0,20 por ponto por minicontrato
        breakevenTriggerPoints: 35, // Ao atingir +35 pts, move para 0 a 0
        defaultStopLossPoints: 120,
        defaultTakeProfitPoints: 200,
        trailingStepPoints: 25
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
   * Abre nova posição
   */
  openPosition(orderData) {
    const { side, ativo = 'WIN', entryPrice, contracts = 1, vwapTarget } = orderData;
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
      points: 0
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

    // 3. REGRA: ZERAR IMEDIATO (REVERSÃO ABRUPTA DO FLUXO INSTITUCIONAL)
    // Se agressão contrária for violenta (> 68% contra nós) com delta oposto
    if (technicalSnapshot.aggressionRatio !== undefined) {
      const isReversalAgainstBuy = pos.side === 'BUY' && technicalSnapshot.aggressionRatio <= 32.0;
      const isReversalAgainstSell = pos.side === 'SELL' && technicalSnapshot.aggressionRatio >= 68.0;

      if (isReversalAgainstBuy || isReversalAgainstSell) {
        return {
          action: 'ZERAR_IMEDIATO',
          reason: 'Fluxo institucional reverteu agressivamente contra a posição aberta!',
          position: pos
        };
      }
    }

    // 4. Verificação de Stop Loss ou Take Profit atingidos
    if (pos.side === 'BUY') {
      if (currentPrice <= pos.stopLoss) {
        return { action: 'STOP_LOSS_HIT', reason: 'Preço tocou Stop Loss / Breakeven', position: pos };
      }
      if (currentPrice >= pos.takeProfit) {
        return { action: 'TAKE_PROFIT_HIT', reason: 'Preço atingiu Alvo / VWAP Band', position: pos };
      }
    } else {
      if (currentPrice >= pos.stopLoss) {
        return { action: 'STOP_LOSS_HIT', reason: 'Preço tocou Stop Loss / Breakeven', position: pos };
      }
      if (currentPrice <= pos.takeProfit) {
        return { action: 'TAKE_PROFIT_HIT', reason: 'Preço atingiu Alvo / VWAP Band', position: pos };
      }
    }

    return { action: 'HOLD', position: pos };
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
      recentTrades: this.tradesHistory.slice(0, 15)
    };
  }
}

module.exports = new RiskManager();
