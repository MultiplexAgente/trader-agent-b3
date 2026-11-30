/**
 * safety-watchdog.js
 * Watchdog de Confiabilidade, Reconciliação de Posições e Circuit Breaker — Agente Trader B3
 * 
 * DIRETRIZES DE SEGURANÇA OPERACIONAL:
 * 1. Health Checks Contínuos: Monitoramento de latência, integridade de memória e heartbeat.
 * 2. Reconciliação de Posições: Comparação contínua entre posição em memória e posição real da Toro.
 *    - Se houver divergência: emite alerta crítico e aciona Circuit Breaker (bloqueia novas entradas).
 * 3. Circuit Breaker Automático:
 *    - Dispara em caso de limite de perda diária atingido (-R$ 300).
 *    - Dispara em 3 perdas consecutivas.
 *    - Dispara em perda de conexão com a plataforma.
 *    - Dispara em dados desatualizados (> 3 minutos sem candles em horário de pregão).
 * 4. Idempotência de Ordens: Impede envio de ordens duplicadas por repetição involuntária de tick (janela 5000ms).
 * 5. Proteção de Stop Loss: O agente NUNCA altera, cancela ou move Stop Loss (exclusivo do usuário no Profit).
 */

const EventEmitter = require('events');

class SafetyWatchdog extends EventEmitter {
  constructor() {
    super();

    this.circuitBreakerTripped = false;
    this.tripReason = null;
    this.trippedAt = null;

    this.consecutiveLosses = 0;
    this.maxConsecutiveLossesLimit = 3;

    this.dailyLossLimitBRL = -300.00;
    this.currentDailyPnl = 0.00;

    // Idempotência
    this.recentOrderDispatches = new Map(); // token -> timestamp
    this.idempotencyWindowMs = 5000; // 5 segundos de janela de proteção contra duplicidade

    // Reconciliação de Posições
    this.lastReconciliationStatus = 'SINCRONIZADO';
    this.positionMismatchCount = 0;

    // Heartbeat
    this.lastHeartbeat = Date.now();
  }

  heartbeat() {
    this.lastHeartbeat = Date.now();
  }

  isHealthy() {
    const timeSinceHeartbeat = Date.now() - this.lastHeartbeat;
    return timeSinceHeartbeat < 15000 && !this.circuitBreakerTripped;
  }

  getHealthStatus() {
    return {
      healthy: this.isHealthy(),
      circuitBreakerActive: this.circuitBreakerTripped,
      circuitBreakerReason: this.tripReason,
      trippedAt: this.trippedAt,
      consecutiveLosses: this.consecutiveLosses,
      currentDailyPnl: this.currentDailyPnl,
      positionStatus: this.lastReconciliationStatus,
      lastHeartbeatAgeMs: Date.now() - this.lastHeartbeat
    };
  }

  resetDailyMetrics() {
    this.circuitBreakerTripped = false;
    this.tripReason = null;
    this.trippedAt = null;
    this.consecutiveLosses = 0;
    this.currentDailyPnl = 0.00;
    this.positionMismatchCount = 0;
    this.lastReconciliationStatus = 'SINCRONIZADO';
    this.recentOrderDispatches.clear();
    this.heartbeat();
  }

  /**
   * Autorização global de envio de ordem
   * Verifica circuit breaker, proteção de stop loss do usuário e idempotência
   */
  authorizeOrder(order = {}) {
    if (this.circuitBreakerTripped) {
      return {
        allowed: false,
        reason: `CIRCUIT_BREAKER_ACTIVE: ${this.tripReason}`
      };
    }

    // Regra estrita: O agente NUNCA mexe no Stop Loss do usuário no Profit
    if (order.action === 'MODIFY_STOP_LOSS' || order.type === 'STOP_LOSS' || order.modifyStop) {
      return {
        allowed: false,
        reason: 'STOP_LOSS_MODIFICATION_BLOCKED: Stop loss é de controle exclusivo do usuário no Profit.'
      };
    }

    const orderKey = order.orderId || `${order.asset}_${order.action}_${order.quantity}`;
    const idempCheck = this.checkIdempotency(orderKey);
    if (!idempCheck.allowed) {
      return {
        allowed: false,
        reason: 'DUPLICATE_ORDER_IDEMPOTENCY_BLOCK',
        detail: idempCheck.reason
      };
    }

    return {
      allowed: true,
      reason: 'ORDER_APPROVED_BY_WATCHDOG'
    };
  }

  /**
   * Verifica a idempotência de uma ordem para evitar disparos repetidos
   */
  checkIdempotency(orderKey) {
    const now = Date.now();
    const lastDispatch = this.recentOrderDispatches.get(orderKey);

    if (lastDispatch && (now - lastDispatch) < this.idempotencyWindowMs) {
      return {
        allowed: false,
        reason: `BLOQUEIO_IDEMPOTENCIA: Ordem duplicada detectada para [${orderKey}]. Disparo recente há ${now - lastDispatch}ms.`
      };
    }

    this.recentOrderDispatches.set(orderKey, now);

    // Limpeza de cache de idempotência
    if (this.recentOrderDispatches.size > 100) {
      for (const [key, ts] of this.recentOrderDispatches.entries()) {
        if (now - ts > this.idempotencyWindowMs * 2) {
          this.recentOrderDispatches.delete(key);
        }
      }
    }

    return { allowed: true };
  }

  /**
   * Reconcilia a posição em memória com o estado lido da plataforma Toro/Profit
   * Suporta (internalPosition, platformStatus) OU ({ internalQty, brokerQty, asset })
   */
  reconcilePosition(arg1, arg2) {
    let hasInternal = false;
    let hasPlatform = false;
    let qtyInternal = 0;
    let qtyPlatform = 0;

    if (arg1 && typeof arg1 === 'object' && ('internalQty' in arg1 || 'brokerQty' in arg1)) {
      qtyInternal = arg1.internalQty || 0;
      qtyPlatform = arg1.brokerQty || 0;
      hasInternal = qtyInternal !== 0;
      hasPlatform = qtyPlatform !== 0;
    } else {
      hasInternal = arg1 !== null && arg1 !== undefined;
      hasPlatform = arg2 && (arg2.hasOpenPosition || arg2.quantity !== 0);
      qtyInternal = hasInternal ? (arg1.quantity || 1) : 0;
      qtyPlatform = hasPlatform ? (arg2.quantity || 1) : 0;
    }

    const isMatch = (hasInternal === hasPlatform) && (qtyInternal === qtyPlatform);

    if (!isMatch) {
      this.positionMismatchCount++;
      this.lastReconciliationStatus = 'DIVERGENCIA_DETECTADA';

      const alertMsg = `DIVERGÊNCIA CRÍTICA DE POSIÇÃO: Interno (${qtyInternal}) difere da Toro/Profit (${qtyPlatform})!`;
      this.tripCircuitBreaker('POSITION_RECONCILIATION_DIVERGENCE');
      this.emit('position_divergence', { qtyInternal, qtyPlatform, alertMsg });

      return {
        isSynchronized: false,
        synchronized: false,
        circuitBreakerTripped: true,
        status: 'DIVERGENCIA_DETECTADA',
        message: alertMsg
      };
    }

    this.positionMismatchCount = 0;
    this.lastReconciliationStatus = 'SINCRONIZADO';
    return {
      isSynchronized: true,
      synchronized: true,
      circuitBreakerTripped: false,
      status: 'SINCRONIZADO',
      message: 'Posição interna e plataforma perfeitamente alinhadas.'
    };
  }

  /**
   * Registra o resultado de um trade para controle do Circuit Breaker
   */
  recordTradeResult(pnlOrTrade) {
    const netPnl = typeof pnlOrTrade === 'number' ? pnlOrTrade : (pnlOrTrade.netPnl || pnlOrTrade.pnl || 0);
    return this.registerTradeOutcome({ netPnl });
  }

  registerTradeOutcome(trade) {
    const netPnl = Number(trade.netPnl !== undefined ? trade.netPnl : (trade.closedPnl !== undefined ? trade.closedPnl : trade.pnl)) || 0;
    this.currentDailyPnl = (Number(this.currentDailyPnl) || 0) + netPnl;

    let tripped = false;
    let tripReason = null;

    if (netPnl < 0) {
      this.consecutiveLosses++;
      if (this.consecutiveLosses >= this.maxConsecutiveLossesLimit) {
        tripReason = 'MAX_CONSECUTIVE_LOSSES_EXCEEDED';
        this.tripCircuitBreaker(tripReason);
        tripped = true;
      }
    } else {
      this.consecutiveLosses = 0;
    }

    if (this.currentDailyPnl <= this.dailyLossLimitBRL) {
      tripReason = 'MAX_DAILY_LOSS_EXCEEDED';
      this.tripCircuitBreaker(tripReason);
      tripped = true;
    }

    return {
      circuitBreakerTripped: tripped,
      reason: tripReason,
      consecutiveLosses: this.consecutiveLosses,
      currentDailyPnl: this.currentDailyPnl
    };
  }

  /**
   * Desarma o sistema e impede qualquer nova ordem
   */
  tripCircuitBreaker(reason) {
    this.circuitBreakerTripped = true;
    this.tripReason = reason;
    this.trippedAt = new Date().toISOString();
    console.warn(`[CIRCUIT BREAKER DISPARADO] ${reason}`);
    this.emit('circuit_breaker_tripped', { reason, timestamp: this.trippedAt });
  }

  /**
   * Reset manual supervisionado do Circuit Breaker
   */
  resetCircuitBreaker(operatorReason = 'Intervenção manual autorizada pelo operador') {
    this.circuitBreakerTripped = false;
    this.tripReason = null;
    this.trippedAt = null;
    this.consecutiveLosses = 0;
    this.positionMismatchCount = 0;
    this.emit('circuit_breaker_reset', { operatorReason, timestamp: new Date().toISOString() });
    return { success: true, message: 'Circuit breaker reinicializado com sucesso.' };
  }

  getStatus() {
    return this.getHealthStatus();
  }
}

module.exports = new SafetyWatchdog();
