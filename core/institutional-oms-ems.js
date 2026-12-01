/**
 * institutional-oms-ems.js
 * OMS (Order Management System), EMS (Execution Management System), Vigilância Pré/Pós-Trade e TCA
 *
 * CAPACIDADES INSTITUCIONAIS:
 * 1. OMS com máquina de estados determinística auditável:
 *    NEW -> PRE_TRADE_APPROVED -> ROUTED -> WORKING -> PARTIALLY_FILLED -> FILLED -> CLOSED
 *    (Terminais de exceção: REJECTED, CANCELLED, EXPIRED)
 * 2. clOrdId único determinístico e deduplicação persistida (idempotência sobrevivente a restart).
 * 3. Contabilidade real de Execuções Parciais (cumQty, leavesQty, avgFillPrice ponderado por lote).
 * 4. Vigilância Pré-Negociação & Anomalias:
 *    - Fat-finger de quantidade e de banda de preço (túnel de oscilação B3);
 *    - Rate-limit de ordens por minuto e por hora (anti-runaway loop);
 *    - Detecção de flip-flop anormal (reversão frenética de lado);
 *    - Teto de exposição nocional.
 * 5. EMS Adaptativo (1 a 100 contratos):
 *    - 1 contrato: MARKET_IMMEDIATE;
 *    - Múltiplos contratos: fatiamento adaptativo TWAP, VWAP, POV (participação no volume) e
 *      IMPLEMENTATION_SHORTFALL (equilíbrio urgência vs impacto Almgren-Chriss).
 * 6. TCA (Transaction Cost Analysis) Ex-Post:
 *    - Implementation Shortfall (pontos, bps e R$), slippage realizado vs estimado e taxas B3.
 */

const crypto = require('crypto');
const path = require('path');
const EventEmitter = require('events');
const infra = require('./infrastructure-resilience');
const capacityScaler = require('./capacity-scaler');

const OMS_LEDGER_FILE = path.join(__dirname, '..', 'data', 'oms-orders-ledger.json');
const TCA_REPORT_FILE = path.join(__dirname, '..', 'data', 'tca-executions.json');

const VALID_TRANSITIONS = {
  NEW: ['PRE_TRADE_APPROVED', 'REJECTED', 'CANCELLED'],
  PRE_TRADE_APPROVED: ['ROUTED', 'REJECTED', 'CANCELLED'],
  ROUTED: ['WORKING', 'PARTIALLY_FILLED', 'FILLED', 'REJECTED', 'CANCELLED', 'EXPIRED'],
  WORKING: ['PARTIALLY_FILLED', 'FILLED', 'CANCELLED', 'EXPIRED', 'REJECTED'],
  PARTIALLY_FILLED: ['PARTIALLY_FILLED', 'FILLED', 'CANCELLED', 'EXPIRED'],
  FILLED: ['CLOSED'],
  CLOSED: [],
  REJECTED: [],
  CANCELLED: [],
  EXPIRED: []
};

const SPECS = {
  WIN: { pointValue: 0.20, tickSize: 5, feeRoundTurn: 0.50, priceTunnelPct: 3.0, maxSingleOrderContracts: 100 },
  WDO: { pointValue: 10.0, tickSize: 0.5, feeRoundTurn: 2.30, priceTunnelPct: 2.5, maxSingleOrderContracts: 100 }
};

class InstitutionalOmsEms extends EventEmitter {
  constructor(options = {}) {
    super();
    this.disablePersistence = !!options.disablePersistence;
    this.ledgerFile = options.ledgerFile || OMS_LEDGER_FILE;
    this.tcaFile = options.tcaFile || TCA_REPORT_FILE;
    this.now = options.now || (() => Date.now());

    // Limites de vigilância pré-negociação
    this.limits = {
      maxOrdersPerMinute: options.maxOrdersPerMinute || 3,
      maxOrdersPerHour: options.maxOrdersPerHour || 20,
      minFlipFlopIntervalMs: options.minFlipFlopIntervalMs || 120000,
      maxNotionalBRL: options.maxNotionalBRL || 4000000, // ~100 contratos WIN (~R$ 3,6M nocional)
      idempotencyHorizonMs: options.idempotencyHorizonMs || 15000
    };

    this.orders = new Map();
    this.idempotencyKeys = new Map();
    this.tcaRecords = [];
    this.surveillanceAlerts = [];
    this.loadPersisted();
  }

  loadPersisted() {
    if (this.disablePersistence) return;
    const loadedOrders = infra.readVerifiedJson(this.ledgerFile, []);
    if (Array.isArray(loadedOrders.data)) {
      for (const o of loadedOrders.data.slice(-500)) {
        this.orders.set(o.clOrdId, o);
        if (o.idempotencyKey && o.createdAtMs) {
          this.idempotencyKeys.set(o.idempotencyKey, { clOrdId: o.clOrdId, ts: o.createdAtMs });
        }
      }
    }
    const loadedTca = infra.readVerifiedJson(this.tcaFile, []);
    if (Array.isArray(loadedTca.data)) {
      this.tcaRecords = loadedTca.data.slice(-500);
    }
  }

  persist() {
    if (this.disablePersistence) return;
    const list = Array.from(this.orders.values()).slice(-500);
    infra.writeAtomicJson(this.ledgerFile, list, true);
    infra.writeAtomicJson(this.tcaFile, this.tcaRecords.slice(-500), true);
  }

  generateClOrdId(ativo, side, strategyId, ts) {
    const bucket = Math.floor(ts / 5000);
    const hash = crypto.createHash('sha256').update(`${ativo}|${side}|${strategyId}|${bucket}|${this.orders.size + 1}`).digest('hex').slice(0, 10);
    return `B3-${ativo}-${side[0]}-${ts}-${hash}`;
  }

  /**
   * Vigilância Pré-Negociação Institucional
   */
  runPreTradeControls({ ativo, side, quantity, referencePrice, lastMarketPrice, maxApprovedContracts = 1, idempotencyKey }) {
    const now = this.now();
    const spec = SPECS[ativo] || SPECS.WIN;
    const violations = [];

    // 1. Idempotência determinística
    if (idempotencyKey) {
      const prev = this.idempotencyKeys.get(idempotencyKey);
      if (prev && (now - prev.ts) < this.limits.idempotencyHorizonMs) {
        violations.push(`IDEMPOTENCIA_OMS: Ordem idêntica já registrada (${prev.clOrdId}) há ${now - prev.ts}ms.`);
      }
    }

    // 2. Fat-Finger de lote e limite aprovado pelo usuário
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > spec.maxSingleOrderContracts) {
      violations.push(`FAT_FINGER_LOTE: Quantidade inválida (${quantity}). Limite arquitetural: 1..${spec.maxSingleOrderContracts}.`);
    }
    if (quantity > maxApprovedContracts) {
      violations.push(`LOTE_ACIMA_AUTORIZADO: Solicitado ${quantity}c > aprovado pelo usuário (${maxApprovedContracts}c).`);
    }

    // 3. Preço válido e túnel de oscilação B3 (proteção contra leilão / erro de leitura)
    if (!(referencePrice > 0)) {
      violations.push(`PRECO_INVALIDO: Preço de referência nulo ou negativo (${referencePrice}).`);
    } else if (lastMarketPrice > 0) {
      const devPct = Math.abs(referencePrice - lastMarketPrice) / lastMarketPrice * 100;
      if (devPct > spec.priceTunnelPct) {
        violations.push(`TUNEL_PRECO_B3: Desvio de ${devPct.toFixed(2)}% excede túnel de ${spec.priceTunnelPct}%.`);
      }
    }

    // 4. Exposição nocional máxima
    const notional = (referencePrice || 0) * spec.pointValue * quantity;
    if (notional > this.limits.maxNotionalBRL) {
      violations.push(`EXPOSICAO_NOCIONAL_EXCEDIDA: R$ ${notional.toFixed(2)} > teto R$ ${this.limits.maxNotionalBRL.toFixed(2)}.`);
    }

    // 5. Rate-limit anti-runaway loop (ordens/minuto e ordens/hora — considera apenas ordens efetivamente aceitas)
    const recentOrders = Array.from(this.orders.values()).filter(o => o.status !== 'REJECTED' && o.status !== 'NEW');
    const last1m = recentOrders.filter(o => (now - o.createdAtMs) <= 60000).length;
    const last1h = recentOrders.filter(o => (now - o.createdAtMs) <= 3600000).length;
    if (last1m >= this.limits.maxOrdersPerMinute) {
      violations.push(`TAXA_ORDENS_MINUTO_EXCEDIDA: ${last1m} ordens no último minuto (máx ${this.limits.maxOrdersPerMinute}).`);
    }
    if (last1h >= this.limits.maxOrdersPerHour) {
      violations.push(`TAXA_ORDENS_HORA_EXCEDIDA: ${last1h} ordens na última hora (máx ${this.limits.maxOrdersPerHour}).`);
    }

    // 6. Anti-flip-flop anormal (reversão de direção antes do intervalo mínimo)
    const lastFilled = recentOrders.filter(o => o.ativo === ativo && (o.status === 'FILLED' || o.status === 'CLOSED')).pop();
    if (lastFilled && lastFilled.side !== side && (now - lastFilled.createdAtMs) < this.limits.minFlipFlopIntervalMs) {
      violations.push(`ANOMALIA_FLIP_FLOP: Reversão ${lastFilled.side}->${side} em ${Math.round((now - lastFilled.createdAtMs) / 1000)}s (< ${this.limits.minFlipFlopIntervalMs / 1000}s).`);
    }

    if (violations.length > 0) {
      const alert = { at: new Date(now).toISOString(), ativo, side, quantity, violations };
      this.surveillanceAlerts.push(alert);
      if (this.surveillanceAlerts.length > 200) this.surveillanceAlerts.shift();
      this.emit('surveillance_alert', alert);
    }

    return {
      approved: violations.length === 0,
      violations,
      notionalBRL: Math.round(notional * 100) / 100
    };
  }

  /**
   * EMS: Seleciona e planeja o algoritmo de execução ótimo conforme liquidez e tamanho do lote (1..100c).
   */
  buildExecutionSchedule({ ativo = 'WIN', side, quantity = 1, marketVolume1m = 10000, volatilityRegime = 'NORMAL', preferredAlgo = 'AUTO' }) {
    const qty = Math.max(1, Math.floor(quantity));
    if (qty <= 2 || preferredAlgo === 'MARKET_IMMEDIATE') {
      return {
        algorithm: 'MARKET_IMMEDIATE',
        parentQty: qty,
        participationRatePct: Math.round((qty / Math.max(1, marketVolume1m)) * 10000) / 100,
        slices: [{ sliceIndex: 1, qty, delayMs: 0, orderType: 'MARKET' }],
        rationale: 'Lote unitário/reduzido: execução atômica imediata minimiza risco de não-execução.'
      };
    }

    // Seleção adaptativa baseada em liquidez e volatilidade para lotes maiores (3 a 100 contratos)
    let algo = preferredAlgo;
    if (algo === 'AUTO') {
      const povRatio = qty / Math.max(100, marketVolume1m);
      if (volatilityRegime === 'ALTA_VOLATILIDADE') algo = 'IMPLEMENTATION_SHORTFALL';
      else if (povRatio > 0.015) algo = 'POV';
      else if (qty >= 25) algo = 'VWAP';
      else algo = 'TWAP';
    }

    const maxChildSize = ativo === 'WIN' ? 10 : 5;
    const numSlices = Math.max(2, Math.ceil(qty / maxChildSize));
    const slices = [];
    let remaining = qty;

    for (let i = 0; i < numSlices; i++) {
      let sliceQty;
      if (i === numSlices - 1) {
        sliceQty = remaining;
      } else if (algo === 'IMPLEMENTATION_SHORTFALL') {
        // Front-loaded (Almgren-Chriss: executa mais cedo para reduzir risco de deriva em alta volatilidade)
        sliceQty = Math.max(1, Math.min(remaining - (numSlices - 1 - i), Math.ceil(remaining * 0.45)));
      } else if (algo === 'VWAP') {
        // Curva em U leve
        const weight = (i === 0 || i === numSlices - 1) ? 1.25 : 0.85;
        sliceQty = Math.max(1, Math.min(remaining - (numSlices - 1 - i), Math.round((qty / numSlices) * weight)));
      } else {
        // TWAP / POV uniforme adaptativo
        sliceQty = Math.max(1, Math.floor(qty / numSlices));
      }
      remaining -= sliceQty;
      const baseIntervalMs = algo === 'IMPLEMENTATION_SHORTFALL' ? 1500 : (algo === 'POV' ? 2500 : 3000);
      slices.push({
        sliceIndex: i + 1,
        qty: sliceQty,
        delayMs: i * baseIntervalMs,
        orderType: 'MARKET_SLICE'
      });
    }

    return {
      algorithm: algo,
      parentQty: qty,
      participationRatePct: Math.round((qty / Math.max(1, marketVolume1m)) * 10000) / 100,
      slices,
      rationale: `Fatiamento institucional ${algo} em ${slices.length} ordens filhas para mitigar consumo de book e impacto de mercado.`
    };
  }

  /**
   * Cria ordem no OMS e executa controles pré-trade.
   */
  createOrder({ ativo = 'WIN', side, quantity = 1, decisionPrice, arrivalPrice, strategyId, environment = 'SIMULATION', maxApprovedContracts = 1, marketVolume1m = 10000, volatilityRegime = 'NORMAL', preferredAlgo = 'AUTO', idempotencyKey = null }) {
    const now = this.now();
    const clOrdId = this.generateClOrdId(ativo, side, strategyId || 'MANUAL', now);
    const idemKey = idempotencyKey || `${ativo}_${side}_${strategyId}_${Math.floor((arrivalPrice || decisionPrice || 0) / 25)}`;

    const order = {
      clOrdId,
      idempotencyKey: idemKey,
      createdAt: new Date(now).toISOString(),
      createdAtMs: now,
      updatedAt: new Date(now).toISOString(),
      ativo,
      side,
      strategyId: strategyId || 'UNSPECIFIED',
      environment,
      status: 'NEW',
      orderQty: quantity,
      cumQty: 0,
      leavesQty: quantity,
      decisionPrice: decisionPrice || arrivalPrice,
      arrivalPrice: arrivalPrice || decisionPrice,
      avgFillPrice: null,
      fills: [],
      transitions: [{ to: 'NEW', at: new Date(now).toISOString(), reason: 'Ordem instanciada no OMS' }],
      emsPlan: null,
      preTradeCheck: null,
      tca: null
    };

    this.orders.set(clOrdId, order);

    const pre = this.runPreTradeControls({
      ativo,
      side,
      quantity,
      referencePrice: order.arrivalPrice,
      lastMarketPrice: order.decisionPrice,
      maxApprovedContracts,
      idempotencyKey: idemKey
    });
    order.preTradeCheck = pre;

    if (!pre.approved) {
      this.transition(clOrdId, 'REJECTED', pre.violations.join(' | '));
      this.persist();
      return order;
    }

    this.idempotencyKeys.set(idemKey, { clOrdId, ts: now });
    order.emsPlan = this.buildExecutionSchedule({ ativo, side, quantity, marketVolume1m, volatilityRegime, preferredAlgo });
    this.transition(clOrdId, 'PRE_TRADE_APPROVED', `Aprovada nos controles pré-negociação (${order.emsPlan.algorithm})`);
    this.persist();
    return order;
  }

  transition(clOrdId, nextStatus, reason = '') {
    const order = this.orders.get(clOrdId);
    if (!order) throw new Error(`Ordem inexistente no OMS: ${clOrdId}`);
    const allowed = VALID_TRANSITIONS[order.status] || [];
    if (!allowed.includes(nextStatus)) {
      throw new Error(`Transição OMS inválida para ${clOrdId}: ${order.status} -> ${nextStatus}`);
    }
    const nowIso = new Date(this.now()).toISOString();
    order.status = nextStatus;
    order.updatedAt = nowIso;
    order.transitions.push({ to: nextStatus, at: nowIso, reason });
    return order;
  }

  markRouted(clOrdId, detail = 'Enviada ao roteador da plataforma') {
    const o = this.transition(clOrdId, 'ROUTED', detail);
    this.persist();
    return o;
  }

  /**
   * Registra uma execução (parcial ou integral) e recalcula preço médio ponderado e TCA.
   */
  recordFill(clOrdId, { fillQty, fillPrice, latencyMs = 0, venueConfirmed = true }) {
    const order = this.orders.get(clOrdId);
    if (!order) throw new Error(`Ordem inexistente no OMS: ${clOrdId}`);
    if (order.status === 'NEW' || order.status === 'PRE_TRADE_APPROVED') {
      this.transition(clOrdId, 'ROUTED', 'Roteamento implícito antes do fill');
    }

    const validQty = Math.min(order.leavesQty, Math.max(1, Math.floor(fillQty)));
    const px = Number(fillPrice) > 0 ? Number(fillPrice) : order.arrivalPrice;

    const prevNotional = (order.avgFillPrice || 0) * order.cumQty;
    order.cumQty += validQty;
    order.leavesQty = Math.max(0, order.orderQty - order.cumQty);
    order.avgFillPrice = Math.round(((prevNotional + px * validQty) / order.cumQty) * 100) / 100;

    order.fills.push({
      fillId: `fill-${order.fills.length + 1}-${this.now()}`,
      at: new Date(this.now()).toISOString(),
      qty: validQty,
      price: px,
      latencyMs,
      venueConfirmed
    });

    const nextState = order.leavesQty === 0 ? 'FILLED' : 'PARTIALLY_FILLED';
    this.transition(clOrdId, nextState, `Fill ${validQty}c @ ${px} (acumulado ${order.cumQty}/${order.orderQty})`);

    if (nextState === 'FILLED') {
      order.tca = this.computeTCA(order);
      this.tcaRecords.push(order.tca);
      if (this.tcaRecords.length > 500) this.tcaRecords.shift();
    }
    this.persist();
    return order;
  }

  markClosed(clOrdId, exitPrice, closeReason = 'Encerramento confirmado') {
    const order = this.orders.get(clOrdId);
    if (!order || order.status !== 'FILLED') return order;
    order.exitPrice = exitPrice;
    this.transition(clOrdId, 'CLOSED', closeReason);
    this.persist();
    return order;
  }

  /**
   * Transaction Cost Analysis (TCA) Ex-Post Institucional
   */
  computeTCA(order) {
    const spec = SPECS[order.ativo] || SPECS.WIN;
    const dir = order.side === 'BUY' ? 1 : -1;
    // Slippage positivo = custo desfavorável ao trader (comprou mais caro ou vendeu mais barato)
    const timingDelayPts = ((order.arrivalPrice - order.decisionPrice) * dir);
    const executionSlippagePts = ((order.avgFillPrice - order.arrivalPrice) * dir);
    const implementationShortfallPts = Math.round(((order.avgFillPrice - order.decisionPrice) * dir) * 100) / 100;
    const implementationShortfallBps = order.decisionPrice > 0
      ? Math.round((implementationShortfallPts / order.decisionPrice) * 10000 * 100) / 100
      : 0;

    const slippageCostBRL = Math.round(implementationShortfallPts * spec.pointValue * order.cumQty * 100) / 100;
    const b3FeesBRL = Math.round(spec.feeRoundTurn * order.cumQty * 100) / 100;
    const exAnteImpact = capacityScaler.estimateMarketImpact(order.cumQty, order.ativo);

    return {
      clOrdId: order.clOrdId,
      at: new Date(this.now()).toISOString(),
      ativo: order.ativo,
      side: order.side,
      algorithm: order.emsPlan ? order.emsPlan.algorithm : 'MARKET_IMMEDIATE',
      contracts: order.cumQty,
      fillsCount: order.fills.length,
      decisionPrice: order.decisionPrice,
      arrivalPrice: order.arrivalPrice,
      avgFillPrice: order.avgFillPrice,
      timingDelayPts: Math.round(timingDelayPts * 100) / 100,
      executionSlippagePts: Math.round(executionSlippagePts * 100) / 100,
      implementationShortfallPts,
      implementationShortfallBps,
      exAnteEstimatedSlippagePts: exAnteImpact.expectedSlippagePts,
      slippageCostBRL,
      b3FeesBRL,
      totalImplementationCostBRL: Math.round((slippageCostBRL + b3FeesBRL) * 100) / 100
    };
  }

  getSummary() {
    const all = Array.from(this.orders.values());
    const filled = this.tcaRecords;
    const avgIS = filled.length > 0
      ? Math.round((filled.reduce((s, r) => s + r.implementationShortfallPts, 0) / filled.length) * 100) / 100
      : 0;
    return {
      totalOrders: all.length,
      byStatus: all.reduce((acc, o) => { acc[o.status] = (acc[o.status] || 0) + 1; return acc; }, {}),
      tcaSamples: filled.length,
      avgImplementationShortfallPts: avgIS,
      recentAlerts: this.surveillanceAlerts.slice(-5),
      recentOrders: all.slice(-5)
    };
  }
}

module.exports = new InstitutionalOmsEms();
module.exports.InstitutionalOmsEms = InstitutionalOmsEms;
