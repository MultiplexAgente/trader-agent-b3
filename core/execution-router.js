/**
 * execution-router.js
 * Roteador de Execução — separa FONTE DE DADOS e DESTINO DAS ORDENS.
 *
 * Fonte de mercado:  LIVE_FEED (atual e validado) ou HISTORICAL_REPLAY (arquivo).
 * Destino:           conta da plataforma no ambiente escolhido pelo usuário (SIMULATION ou REAL).
 *
 * Regras de integridade (iguais para SIMULATION e REAL):
 * 1. HISTORICAL_REPLAY nunca envia ordem à plataforma (execução virtual isolada).
 * 2. Só envia ordem com feed atual fresco do mesmo ativo.
 * 3. Só envia ordem com ambiente da plataforma CONFIRMADO contra a seleção do usuário.
 * 4. Idempotência e circuit breaker via safety-watchdog.
 * 5. Após o envio, tenta confirmar a execução lendo a plataforma (OCR). O resultado
 *    (CONFIRMADA / NAO_CONFIRMADA) é registrado; nunca é declarado executado sem evidência.
 * 6. Stop Loss continua exclusivo do usuário no Profit: o roteador não cria nem altera stops.
 */

const fs = require('fs');
const path = require('path');

const EXECUTION_LOG = path.join(__dirname, '..', 'data', 'execution-log.json');

// Marcadores de posição aberta exibidos pela boleta/chart trading do Toro (lidos por OCR)
// ATENÇÃO: NÃO usar /\bQtd\s+1\b/ solto porque bate no campo de entrada "Qtd 1" acima de "1 | 2 | 3"!
const POSITION_MARKERS = [
  /\bPosi[cç][aã]o\s*:?\s*[+-]?\s*[1-9]\d*/i,
  /Resultado[\s\S]{0,45}\bQtd\.?\s*:?\s*[+-]?\s*[1-9]\d*\b/i,
  /\b(C|V)\s+[1-9]\d*\s*@/
];

class ExecutionRouter {
  constructor(deps = {}) {
    this.deps = deps;
    this.accountAgnosticExecution = false; // RESTRIÇÃO ABSOLUTA: SOMENTE SIMULADOR CONFIRMADO
    this.simulationOnlyMode = true;
    const { SimulatedExecutionProvider } = require('./market-data-providers');
    this.simProvider = deps.simProvider || new SimulatedExecutionProvider({ mode: 'SIMULATION' });
    this.log = this.loadLog();
  }

  get bridge() { return this.deps.bridge || require('./win32-bridge'); }
  get feed() { return this.deps.feed || require('./live-market-feed'); }
  get environment() { return this.deps.environment || require('./environment-manager'); }
  get watchdog() { return this.deps.watchdog || require('./safety-watchdog'); }
  get oms() { return this.deps.oms || require('./institutional-oms-ems'); }
  get infra() { return this.deps.infra || require('./infrastructure-resilience'); }
  get confirmDelayMs() { return this.deps.confirmDelayMs !== undefined ? this.deps.confirmDelayMs : 1500; }

  loadLog() {
    if (this.deps.disablePersistence) return [];
    try {
      if (fs.existsSync(EXECUTION_LOG)) {
        const d = JSON.parse(fs.readFileSync(EXECUTION_LOG, 'utf8'));
        if (Array.isArray(d)) return d.slice(-500);
      }
    } catch { /* defensivo */ }
    return [];
  }

  record(entry) {
    this.log.push(entry);
    this.log = this.log.slice(-500);
    if (this.deps.disablePersistence) return;
    try { fs.writeFileSync(EXECUTION_LOG, JSON.stringify(this.log, null, 2), 'utf8'); } catch { /* defensivo */ }
  }

  detectPosition(snapshot) {
    if (snapshot && snapshot.platformState && snapshot.platformState.hasOpenPosition) {
      return {
        found: true,
        marker: `${snapshot.platformState.openPositionQty || 1}${snapshot.platformState.openPositionSide === 'SELL' ? 'V' : 'C'}`
      };
    }
    const raw = (snapshot && snapshot.rawText) || '';
    const hit = POSITION_MARKERS.find(r => r.test(raw));
    return hit ? { found: true, marker: String(hit) } : { found: false };
  }

  /**
   * Pré-verificação sem efeitos colaterais.
   */
  preflight({ dataSource, ativo }) {
    if (this.environment.getSelectedEnvironment() !== 'SIMULATION') {
      return { allowed: false, code: 'BLOQUEIO_SIMULADOR_EXCLUSIVO', reason: 'Execução real permanentemente bloqueada. Ambiente obrigatório: SIMULATION.' };
    }
    if (dataSource !== 'LIVE_FEED') {
      return { allowed: false, code: 'REPLAY_ISOLADO', reason: 'Dados de replay histórico nunca geram ordens na plataforma.' };
    }
    if (!this.feed.isFresh(ativo)) {
      return { allowed: false, code: 'FEED_DESATUALIZADO', reason: `Sem cotação atual validada de ${ativo} nos últimos segundos.` };
    }
    const validation = this.environment.validate(this.feed.lastValidSnapshot || this.feed.lastSnapshot);
    const detectedEnv = validation && (validation.detectedEnvironment || validation.detected);
    if (!validation.canExecute || detectedEnv !== 'SIMULATION') {
      return { allowed: false, code: `AMBIENTE_${validation.status || 'NAO_SIMULADOR'}`, reason: validation.message || 'Ambiente não reconhecido positivamente como SIMULADOR — falha em modo seguro.', validation };
    }
    return { allowed: true, validation };
  }

  /**
   * Envia a ordem a mercado no ambiente selecionado e tenta confirmar a execução.
   */
  async dispatch({ signal, dataSource }) {
    const ativo = signal.ativo;
    const contracts = this.environment.getApprovedContracts();
    const base = {
      id: `exec-${Date.now()}-${this.log.length + 1}`,
      at: new Date().toISOString(),
      ativo,
      side: signal.side,
      contracts,
      referencePrice: signal.price,
      strategyId: signal.strategyId,
      dataSource,
      selectedEnvironment: this.environment.getSelectedEnvironment()
    };

    const pf = this.preflight({ dataSource, ativo });
    if (!pf.allowed) {
      const entry = { ...base, dispatched: false, status: pf.code, reason: pf.reason, environmentValidation: pf.validation || null };
      this.record(entry);
      return entry;
    }

    const auth = this.watchdog.authorizeOrder({
      orderId: `${ativo}_${signal.side}_${Math.floor((signal.price || 0) / 50)}`,
      asset: ativo,
      action: signal.side,
      quantity: contracts
    });
    if (!auth.allowed) {
      const entry = { ...base, dispatched: false, status: 'BLOQUEIO_WATCHDOG', reason: auth.reason };
      this.record(entry);
      return entry;
    }

    // Registro e controles pré-negociação no OMS/EMS institucional
    const livePrice = (this.feed.lastPrice && this.feed.lastPrice[ativo]) || signal.price;
    const omsOrder = this.oms.createOrder({
      ativo,
      side: signal.side,
      quantity: contracts,
      decisionPrice: signal.price,
      arrivalPrice: livePrice,
      strategyId: signal.strategyId,
      environment: this.environment.getSelectedEnvironment(),
      maxApprovedContracts: contracts
    });

    if (omsOrder.status === 'REJECTED') {
      const entry = {
        ...base,
        clOrdId: omsOrder.clOrdId,
        dispatched: false,
        status: 'BLOQUEIO_PRE_TRADE_OMS',
        reason: omsOrder.preTradeCheck.violations.join(' | ')
      };
      this.record(entry);
      return entry;
    }

    this.oms.markRouted(omsOrder.clOrdId, `Enviada via Win32 Bridge (${omsOrder.emsPlan.algorithm})`);
    const t0 = Date.now();
    let platformResult;
    try {
      platformResult = signal.side === 'BUY'
        ? await this.bridge.buyMarket(contracts, ativo)
        : await this.bridge.sellMarket(contracts, ativo);
    } catch (err) {
      this.oms.transition(omsOrder.clOrdId, 'REJECTED', err.message);
      const entry = { ...base, clOrdId: omsOrder.clOrdId, dispatched: false, status: 'FALHA_ENVIO', reason: err.message, environmentValidation: pf.validation };
      this.record(entry);
      return entry;
    }
    const dispatchLatencyMs = Date.now() - t0;
    this.infra.recordLatency('orderDispatchMs', dispatchLatencyMs);

    const keystrokeOk = !!(platformResult && (platformResult.result ? platformResult.result.success : platformResult.success));

    // Confirmação na plataforma: nova leitura OCR buscando posição aberta
    if (this.confirmDelayMs > 0) await new Promise(r => setTimeout(r, this.confirmDelayMs));
    let confirmation = { found: false };
    try {
      await this.feed.poll();
      confirmation = this.detectPosition(this.feed.lastSnapshot);
    } catch { /* leitura de confirmação falhou */ }

    const fillPx = (this.feed.lastPrice && this.feed.lastPrice[ativo]) || livePrice;
    if (keystrokeOk) {
      this.oms.recordFill(omsOrder.clOrdId, {
        fillQty: contracts,
        fillPrice: fillPx,
        latencyMs: dispatchLatencyMs,
        venueConfirmed: !!confirmation.found
      });
    } else {
      this.oms.transition(omsOrder.clOrdId, 'REJECTED', 'Falha de acionamento na ponte Win32');
    }

    const entry = {
      ...base,
      clOrdId: omsOrder.clOrdId,
      emsAlgorithm: omsOrder.emsPlan ? omsOrder.emsPlan.algorithm : 'MARKET_IMMEDIATE',
      tca: omsOrder.tca || null,
      dispatched: keystrokeOk,
      status: !keystrokeOk ? 'FALHA_ENVIO' : (confirmation.found ? 'EXECUCAO_CONFIRMADA' : 'ENVIADA_NAO_CONFIRMADA'),
      executionConfirmed: !!confirmation.found,
      confirmationEvidence: confirmation.found ? `Marcador de posição lido na tela: ${confirmation.marker}` : 'Nenhum marcador de posição identificado na leitura pós-ordem.',
      platformResult,
      environmentValidation: pf.validation
    };
    this.record(entry);
    return entry;
  }

  getRecent(n = 20) {
    return this.log.slice(-n);
  }
}

module.exports = new ExecutionRouter();
module.exports.ExecutionRouter = ExecutionRouter;
