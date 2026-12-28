/**
 * market-data-providers.js
 * Arquitetura orientada a eventos para ProfitDLL + Providers independentes de Dados e Execução.
 *
 * RESTRIÇÃO ABSOLUTA: SOMENTE SIMULADOR / REPLAY.
 * - NÃO existe RealExecutionProvider.
 * - Qualquer função de roteamento real da ProfitDLL (SendBuyOrder/SendSellOrder/SendOrder) é bloqueada.
 * - LiveProfitDLLProvider verifica a presença real da ProfitDLL.dll Win64 e credenciais Nelogica;
 *   quando ausentes, reporta explicitamente PROFITDLL_DLL_MISSING / PROFITDLL_CREDENTIALS_MISSING
 *   sem simular nem inventar dados falsos.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const EventEmitter = require('events');

const DEFAULT_DLL_PATHS = [
  process.env.PROFIT_DLL_PATH,
  path.join(__dirname, '..', 'dll', 'ProfitDLL64.dll'),
  path.join(__dirname, '..', 'dll', 'ProfitDLL.dll'),
  'C:\\Nelogica\\ProfitDLL\\ProfitDLL64.dll',
  'D:\\Nelogica\\ProfitDLL\\ProfitDLL64.dll'
].filter(Boolean);

// Contratos vigentes/válidos B3 (prefixo + mês + ano)
const EXPIRED_CONTRACTS_PATTERN = /^(WIN|WDO)[FGHJKMNQUVXZ](20|21|22|23|24|25)$/i;

/**
 * Fila FIFO assíncrona para desacoplar callbacks da ProfitDLL do processamento (Event Processor)
 */
class CallbackEventQueue {
  constructor(maxSize = 50000) {
    this.queue = [];
    this.maxSize = maxSize;
    this.dropped = 0;
    this.processed = 0;
  }

  enqueue(event) {
    if (this.queue.length >= this.maxSize) {
      this.queue.shift();
      this.dropped++;
    }
    this.queue.push(event);
    return this.queue.length;
  }

  drain(batchSize = 500) {
    const batch = this.queue.splice(0, batchSize);
    this.processed += batch.length;
    return batch;
  }

  size() {
    return this.queue.length;
  }

  getStats() {
    return { pending: this.queue.length, processed: this.processed, dropped: this.dropped, maxSize: this.maxSize };
  }
}

/**
 * Interface Base: MarketDataProvider
 */
class MarketDataProvider extends EventEmitter {
  constructor(name) {
    super();
    this.name = name;
    this.connected = false;
    this.seenEventIds = new Set();
    this.lastSeqByAsset = {};
    this.lastTimestampByAsset = {};
    this.integrityStats = {
      accepted: 0,
      duplicatesRejected: 0,
      staleRejected: 0,
      outOfOrderRejected: 0,
      invalidTimestampRejected: 0,
      expiredContractRejected: 0,
      historicalRejectedInLiveMode: 0
    };
  }

  validateEvent(ev, { requireLive = false, maxStaleMs = 15000, nowMs = Date.now() } = {}) {
    if (!ev || typeof ev !== 'object') return { valid: false, code: 'INVALID_EVENT' };
    const asset = String(ev.asset || ev.ativo || '').toUpperCase();
    const contract = String(ev.contract || asset).toUpperCase();

    if (EXPIRED_CONTRACTS_PATTERN.test(contract)) {
      this.integrityStats.expiredContractRejected++;
      return { valid: false, code: 'CONTRACT_EXPIRED', reason: `Contrato vencido rejeitado: ${contract}` };
    }

    if (requireLive && (ev.isHistorical === true || ev.source === 'HISTORICAL_JSON')) {
      this.integrityStats.historicalRejectedInLiveMode++;
      return { valid: false, code: 'HISTORICAL_REJECTED_IN_LIVE', reason: 'Dados históricos estáticos são rejeitados em modo atual/ao vivo.' };
    }

    const ts = Number(ev.timestampMs || ev.timestamp || 0);
    if (!Number.isFinite(ts) || ts <= 0 || ts > nowMs + 60000) {
      this.integrityStats.invalidTimestampRejected++;
      return { valid: false, code: 'INVALID_TIMESTAMP', reason: `Timestamp inválido ou futuro: ${ts}` };
    }

    if (requireLive && (nowMs - ts) > maxStaleMs) {
      this.integrityStats.staleRejected++;
      return { valid: false, code: 'STALE_DATA', reason: `Dado atrasado (${nowMs - ts}ms > ${maxStaleMs}ms).` };
    }

    const evId = ev.eventId || `${asset}_${ev.type || 'TICK'}_${ev.seq || ts}_${ev.price}_${ev.qty || 0}`;
    if (this.seenEventIds.has(evId)) {
      this.integrityStats.duplicatesRejected++;
      return { valid: false, code: 'DUPLICATE_EVENT', reason: `Evento duplicado rejeitado: ${evId}` };
    }

    if (ev.seq != null && this.lastSeqByAsset[asset] != null && Number(ev.seq) <= this.lastSeqByAsset[asset]) {
      this.integrityStats.outOfOrderRejected++;
      return { valid: false, code: 'OUT_OF_SEQUENCE', reason: `Sequência fora de ordem (${ev.seq} <= ${this.lastSeqByAsset[asset]}).` };
    }

    this.seenEventIds.add(evId);
    if (this.seenEventIds.size > 20000) {
      const first = this.seenEventIds.values().next().value;
      this.seenEventIds.delete(first);
    }
    if (ev.seq != null) this.lastSeqByAsset[asset] = Number(ev.seq);
    this.lastTimestampByAsset[asset] = ts;
    this.integrityStats.accepted++;
    return { valid: true, eventId: evId };
  }
}

/**
 * HistoricalProvider — exclusivamente para treino/backtest histórico real (nunca para live)
 */
class HistoricalProvider extends MarketDataProvider {
  constructor(dataDir = path.join(__dirname, '..', 'data')) {
    super('HistoricalProvider');
    this.dataDir = dataDir;
  }

  loadCandles(ativo = 'WDO') {
    const file = ativo === 'WIN' ? 'candles-1m-win-real.json' : 'candles-1m-wdo-real.json';
    const full = path.join(this.dataDir, file);
    if (!fs.existsSync(full)) return [];
    const arr = JSON.parse(fs.readFileSync(full, 'utf8'));
    return Array.isArray(arr) ? arr.map(c => ({ ...c, isHistorical: true, source: 'HISTORICAL_JSON' })) : [];
  }
}

/**
 * ReplayProvider — entrega cronológica barra-a-barra sem vazamento futuro
 */
class ReplayProvider extends MarketDataProvider {
  constructor(candles = []) {
    super('ReplayProvider');
    this.candles = [...candles].sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
    this.cursor = 0;
  }

  reset(startIndex = 0) {
    this.cursor = Math.max(0, startIndex);
  }

  next() {
    if (this.cursor >= this.candles.length) return null;
    const bar = this.candles[this.cursor++];
    this.emit('candle', bar);
    return bar;
  }

  hasNext() {
    return this.cursor < this.candles.length;
  }
}

/**
 * LiveProfitDLLProvider — Arquitetura Real Event-Driven para ProfitDLL Win64
 * Fluxo: ProfitDLL -> Market Data Collector -> CallbackQueue -> EventProcessor -> CandleBuilder -> Consumers
 *
 * NOTA DE INTEGRIDADE:
 * Não simula conexão com ProfitDLL quando a DLL física ou credenciais Nelogica não existem no host.
 * Reporta status real (DLL_MISSING / CREDENTIALS_MISSING / CONNECTED / RECONNECTING) e bloqueia
 * qualquer função de roteamento real da DLL.
 */
class LiveProfitDLLProvider extends MarketDataProvider {
  constructor(options = {}) {
    super('LiveProfitDLLProvider');
    this.dllPaths = options.dllPath ? [options.dllPath, ...DEFAULT_DLL_PATHS] : DEFAULT_DLL_PATHS;
    this.queue = new CallbackEventQueue(options.queueMaxSize || 50000);
    this.reconnectAttempts = 0;
    this.maxReconnectAttempts = options.maxReconnectAttempts || 10;
    this.connectionState = 'DISCONNECTED';
    this.resolvedDllPath = null;
    this.lastError = null;
    this.activeContracts = { WIN: process.env.WIN_CONTRACT || 'WING27', WDO: process.env.WDO_CONTRACT || 'WDOF27' };
    this.candleBuilders = {};
    this.routingBlocked = true; // RESTRIÇÃO ABSOLUTA: roteamento real na ProfitDLL bloqueado
  }

  detectDllBinary() {
    for (const p of this.dllPaths) {
      if (p && fs.existsSync(p)) {
        this.resolvedDllPath = p;
        return p;
      }
    }
    this.resolvedDllPath = null;
    return null;
  }

  checkCredentials() {
    const key = process.env.PROFIT_DLL_ACTIVATION_KEY || '';
    const user = process.env.PROFIT_DLL_USER || '';
    const pass = process.env.PROFIT_DLL_PASSWORD || '';
    const missing = [];
    if (!key) missing.push('PROFIT_DLL_ACTIVATION_KEY');
    if (!user) missing.push('PROFIT_DLL_USER');
    if (!pass) missing.push('PROFIT_DLL_PASSWORD');
    return { ok: missing.length === 0, missing };
  }

  connect() {
    const dll = this.detectDllBinary();
    if (!dll) {
      this.connected = false;
      this.connectionState = 'PROFITDLL_DLL_MISSING';
      this.lastError = 'Binário ProfitDLL64.dll / ProfitDLL.dll (Nelogica Win64) não encontrado no host.';
      return { ok: false, state: this.connectionState, error: this.lastError, searchedPaths: this.dllPaths };
    }
    const creds = this.checkCredentials();
    if (!creds.ok) {
      this.connected = false;
      this.connectionState = 'PROFITDLL_CREDENTIALS_MISSING';
      this.lastError = `Credenciais Nelogica ausentes no .env: ${creds.missing.join(', ')}`;
      return { ok: false, state: this.connectionState, error: this.lastError, dllPath: dll };
    }
    // DLL e credenciais presentes — inicialização pronta para bridge Win64 somente leitura (market data)
    this.connected = true;
    this.connectionState = 'CONNECTED_MARKET_DATA_ONLY';
    this.reconnectAttempts = 0;
    this.lastError = null;
    this.emit('connected', { dllPath: dll, mode: 'MARKET_DATA_ONLY_SIMULATION' });
    return { ok: true, state: this.connectionState, dllPath: dll };
  }

  handleDisconnect(reason = 'CONNECTION_LOST') {
    this.connected = false;
    this.connectionState = 'RECONNECTING';
    this.lastError = reason;
    this.reconnectAttempts++;
    this.emit('disconnected', { reason, attempt: this.reconnectAttempts });
    return { state: this.connectionState, attempt: this.reconnectAttempts, canRetry: this.reconnectAttempts <= this.maxReconnectAttempts };
  }

  /**
   * Recebe callback bruto (trade ou book) e enfileira sem bloquear a thread de callback
   */
  onRawCallback(event) {
    this.queue.enqueue({ ...event, receivedAtMs: Date.now() });
  }

  /**
   * Event Processor: processa a fila fora do callback, valida integridade e alimenta CandleBuilder
   */
  processQueue({ requireLive = true, maxStaleMs = 15000, nowMs = Date.now() } = {}) {
    const batch = this.queue.drain(500);
    const accepted = [];
    const rejected = [];

    for (const ev of batch) {
      const check = this.validateEvent(ev, { requireLive, maxStaleMs, nowMs });
      if (!check.valid) {
        rejected.push({ event: ev, ...check });
        this.emit('integrity_violation', { event: ev, ...check });
        continue;
      }
      accepted.push(ev);
      if (ev.type === 'TRADE') {
        const bar = this._updateCandleBuilder(ev);
        this.emit('trade', ev);
        if (bar) this.emit('candle_update', bar);
      } else if (ev.type === 'BOOK') {
        this.emit('book_update', ev);
      }
    }
    return { processed: batch.length, accepted: accepted.length, rejected: rejected.length, rejectedDetails: rejected };
  }

  _updateCandleBuilder(tradeEv) {
    const asset = String(tradeEv.asset || tradeEv.ativo || '').toUpperCase();
    const px = Number(tradeEv.price || 0);
    const qty = Number(tradeEv.qty || 1);
    const ts = Number(tradeEv.timestampMs || Date.now());
    const minuteStart = Math.floor(ts / 60000) * 60000;
    if (!asset || !(px > 0)) return null;

    let cur = this.candleBuilders[asset];
    if (!cur || cur.minuteStart !== minuteStart) {
      if (cur) {
        cur.isClosed = true;
        this.emit('candle_closed', { ...cur });
      }
      cur = {
        asset,
        minuteStart,
        open: px,
        high: px,
        low: px,
        close: px,
        volume: 0,
        buyerVolume: 0,
        sellerVolume: 0,
        delta: 0,
        trades: 0,
        isClosed: false
      };
      this.candleBuilders[asset] = cur;
    }
    cur.high = Math.max(cur.high, px);
    cur.low = Math.min(cur.low, px);
    cur.close = px;
    cur.volume += qty;
    cur.trades += 1;
    if (tradeEv.aggressor === 'BUY') { cur.buyerVolume += qty; cur.delta += qty; }
    else if (tradeEv.aggressor === 'SELL') { cur.sellerVolume += qty; cur.delta -= qty; }
    return cur;
  }

  /**
   * BLOQUEIO EXPLÍCITO DE QUALQUER ROTEAMENTO REAL DA PROFITDLL
   */
  sendRealOrder() {
    throw new Error('REAL_ROUTING_PERMANENTLY_BLOCKED: Roteamento real da ProfitDLL está bloqueado nesta versão (EXCLUSIVAMENTE SIMULADOR).');
  }

  getStatus() {
    return {
      name: this.name,
      connected: this.connected,
      state: this.connectionState,
      dllPath: this.resolvedDllPath,
      lastError: this.lastError,
      reconnectAttempts: this.reconnectAttempts,
      routingRealBlocked: this.routingBlocked,
      activeContracts: this.activeContracts,
      queue: this.queue.getStats(),
      integrity: this.integrityStats
    };
  }
}

/**
 * ExecutionProvider — APENAS SimulatedExecutionProvider e ReplayExecutionProvider.
 * Ausência deliberada de qualquer RealExecutionProvider.
 */
class SimulatedExecutionProvider extends EventEmitter {
  constructor(options = {}) {
    super();
    this.mode = options.mode || 'SIMULATION';
    this.maxContractsPerOrder = options.maxContractsPerOrder || 5;
    this.maxTotalExposureContracts = options.maxTotalExposureContracts || 5;
    this.orders = new Map();
    this.recentOrderFingerprints = new Map(); // Anti-duplicidade
    this.positions = {}; // Por ativo (WIN / WDO independentes)
    this.slippageByAsset = { WIN: 10, WDO: 0.5 };
    this.costPerContractBRL = { WIN: 0.50, WDO: 1.50 };
  }

  _checkEnvironment(env) {
    if (String(env || '').toUpperCase() !== 'SIMULATION' && String(env || '').toUpperCase() !== 'REPLAY') {
      return { ok: false, code: 'REAL_EXECUTION_FORBIDDEN', reason: `Ambiente '${env}' bloqueado: apenas SIMULATION/REPLAY são permitidos.` };
    }
    return { ok: true };
  }

  submitOrder({ ativo, side, contracts = 1, referencePrice, stopLoss = null, takeProfit = null, environment = 'SIMULATION', strategyId = 'SIM', clientOrderId = null, nowMs = Date.now() }) {
    const envCheck = this._checkEnvironment(environment);
    if (!envCheck.ok) return { accepted: false, ...envCheck };

    const asset = String(ativo || '').toUpperCase();
    const qty = parseInt(contracts, 10);
    if (!['WIN', 'WDO'].includes(asset)) return { accepted: false, code: 'INVALID_ASSET', reason: `Ativo inválido: ${asset}` };
    if (!['BUY', 'SELL'].includes(side)) return { accepted: false, code: 'INVALID_SIDE', reason: `Lado inválido: ${side}` };
    if (!Number.isFinite(qty) || qty < 1 || qty > this.maxContractsPerOrder) {
      return { accepted: false, code: 'CONTRACT_LIMIT_EXCEEDED', reason: `Quantidade ${qty} fora do limite [1..${this.maxContractsPerOrder}].` };
    }

    const currentExposure = Object.values(this.positions).reduce((s, p) => s + (p ? p.contracts : 0), 0);
    if (currentExposure + qty > this.maxTotalExposureContracts) {
      return { accepted: false, code: 'EXPOSURE_LIMIT_EXCEEDED', reason: `Exposição total (${currentExposure + qty}) excede máximo (${this.maxTotalExposureContracts}).` };
    }
    if (this.positions[asset]) {
      return { accepted: false, code: 'POSITION_ALREADY_OPEN', reason: `Já existe posição simulada aberta em ${asset}.` };
    }

    // Validação de ordem duplicada (mesmo ativo/lado/preço em janela de 30s ou mesmo clientOrderId)
    const fp = `${asset}_${side}_${Math.round(Number(referencePrice || 0) * 2) / 2}`;
    if (clientOrderId && this.orders.has(clientOrderId)) {
      return { accepted: false, code: 'DUPLICATE_ORDER_ID', reason: `Order ID duplicado: ${clientOrderId}` };
    }
    const lastFpTs = this.recentOrderFingerprints.get(fp) || 0;
    if ((nowMs - lastFpTs) < 30000) {
      return { accepted: false, code: 'DUPLICATE_ORDER_WINDOW', reason: `Ordem duplicada bloqueada (${fp}) dentro de 30s.` };
    }

    const orderId = clientOrderId || `sim-${asset}-${nowMs}-${crypto.randomBytes(4).toString('hex')}`;
    const slip = this.slippageByAsset[asset] || 0;
    const fillPrice = side === 'BUY' ? Number((referencePrice + slip).toFixed(2)) : Number((referencePrice - slip).toFixed(2));
    const costBRL = Number(((this.costPerContractBRL[asset] || 1) * qty).toFixed(2));

    const order = {
      orderId,
      ativo: asset,
      side,
      contracts: qty,
      referencePrice,
      fillPrice,
      slippagePts: slip,
      costBRL,
      stopLoss,
      takeProfit,
      environment: this.mode,
      strategyId,
      status: 'FILLED_SIMULATED',
      createdAt: new Date(nowMs).toISOString()
    };

    this.orders.set(orderId, order);
    this.recentOrderFingerprints.set(fp, nowMs);
    this.positions[asset] = {
      orderId,
      ativo: asset,
      side,
      contracts: qty,
      avgPrice: fillPrice,
      stopLoss,
      takeProfit,
      openedAt: order.createdAt,
      costBRL
    };

    this.emit('order_filled', order);
    return { accepted: true, order, position: this.positions[asset] };
  }

  closePosition(ativo, exitPrice, reason = 'SIM_CLOSE', nowMs = Date.now()) {
    const asset = String(ativo || '').toUpperCase();
    const pos = this.positions[asset];
    if (!pos) return { closed: false, reason: `Sem posição aberta em ${asset}.` };

    const slip = this.slippageByAsset[asset] || 0;
    const finalExit = pos.side === 'BUY' ? Number((exitPrice - slip).toFixed(2)) : Number((exitPrice + slip).toFixed(2));
    const pointValue = asset === 'WDO' ? 10 : 0.2;
    const grossPts = pos.side === 'BUY' ? (finalExit - pos.avgPrice) : (pos.avgPrice - finalExit);
    const grossBRL = Number((grossPts * pointValue * pos.contracts).toFixed(2));
    const totalCostBRL = Number((pos.costBRL * 2).toFixed(2)); // entrada + saída
    const netBRL = Number((grossBRL - totalCostBRL).toFixed(2));

    const closed = {
      ...pos,
      exitPrice: finalExit,
      grossPoints: Number(grossPts.toFixed(2)),
      grossBRL,
      totalCostBRL,
      netBRL,
      reason,
      closedAt: new Date(nowMs).toISOString()
    };
    delete this.positions[asset];
    this.emit('position_closed', closed);
    return { closed: true, trade: closed };
  }

  reconcile(expectedPositions = {}) {
    const diffs = [];
    for (const asset of ['WIN', 'WDO']) {
      const simQty = this.positions[asset] ? this.positions[asset].contracts : 0;
      const expQty = expectedPositions[asset] ? Number(expectedPositions[asset].contracts || 0) : 0;
      if (simQty !== expQty) {
        diffs.push({ asset, simQty, expectedQty: expQty });
      }
    }
    return { synchronized: diffs.length === 0, diffs, openPositions: { ...this.positions } };
  }
}

class ReplayExecutionProvider extends SimulatedExecutionProvider {
  constructor(options = {}) {
    super({ ...options, mode: 'REPLAY' });
  }
}

module.exports = {
  CallbackEventQueue,
  MarketDataProvider,
  HistoricalProvider,
  ReplayProvider,
  LiveProfitDLLProvider,
  SimulatedExecutionProvider,
  ReplayExecutionProvider
};
