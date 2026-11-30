/**
 * engine.js
 * Orquestrador Central do Agente Trader Autônomo B3 — Nível Profissional / Premium
 * 
 * DIRETRIZES FUNDAMENTAIS (FASE 1):
 * 1. ZERO aleatoriedade e ZERO candles ou preços sintéticos:
 *    - Replay e simulação operam exclusivamente sobre o histórico 100% real de candles da B3.
 * 2. Registro prévio obrigatório de Hipótese Operacional (decision-engine.js) antes de qualquer entrada.
 * 3. Watchdog de Segurança e Circuit Breaker (safety-watchdog.js):
 *    - Reconciliação contínua de posição, bloqueio em divergência e proteção de idempotência.
 * 4. Módulo de Escalabilidade Progressiva (capacity-scaler.js):
 *    - Operação inicial estritamente em 1 contrato com auditoria de microestrutura para escala futura até 100c.
 * 5. Hierarquia Multitemporal Estrita: 15M (contexto) -> 5M (decisão) -> 2M (gatilho).
 * 6. Stop Loss sob controle exclusivo do usuário diretamente no Profit (fixo em 200 pts padrão WIN).
 */

const EventEmitter = require('events');
const fs = require('fs');
const path = require('path');

const win32Bridge = require('./win32-bridge');
const technicalMatrix = require('./technical-matrix');
const statisticalEngine = require('./statistical-engine');
const contextualTechnicalAnalyzer = require('./contextual-technical-analyzer');
const strategyManager = require('./strategy-manager');
const macroRadar = require('./macro-radar');
const riskManager = require('./risk-manager');
const probabilityFilterManager = require('./probability-filter-manager');
const agentLearningMemory = require('./agent-learning-memory');
const decisionEngine = require('./decision-engine');
const capacityScaler = require('./capacity-scaler');
const safetyWatchdog = require('./safety-watchdog');

class TradingEngine extends EventEmitter {
  constructor() {
    super();
    this.ativo = 'WIN'; // 'WIN' ou 'WDO'
    this.mode = 'REPLAY'; // 'LIVE', 'REPLAY', 'SIMULATION'
    this.isRunning = false;
    this.isProcessingCycle = false;
    this.replaySpeed = 1; // 1X, 2X, 3X, 5X, 10X
    this.baseCycleIntervalMs = 2500; // 2.5s base em 1X
    this.cycleIntervalMs = 2500;
    this.timerHandle = null;

    // Lote operacional controlado (estritamente 1 contrato durante desenvolvimento e simulação)
    this.contracts = capacityScaler.currentContracts || 1;
    this.auditLogs = [];
    this.lastEvaluation = null;
    this.lastHypothesis = null;

    // Regra estrita de Stop Loss: Controle exclusivo do usuário diretamente no Profit
    this.userStopConfig = {
      defaultLossPts: 200,
      defaultGainPts: 200,
      stopControlMode: 'EXCLUSIVO_USUARIO_PROFIT',
      agentMayModifyStop: false
    };

    // Carregamento integral da série histórica REAL da B3
    this.fullRealCandles = this.loadAllRealCandles(this.ativo);
    this.replayCursor = Math.min(150, Math.max(30, Math.floor(this.fullRealCandles.length * 0.1)));

    // Janela deslizante de candles reais para contexto imediato
    this.simulatedCandles = this.fullRealCandles.slice(0, this.replayCursor);
    const lastReal = this.simulatedCandles[this.simulatedCandles.length - 1];
    this.currentPrice = lastReal ? lastReal.close : 128450;
    this.cumulativeDelta = lastReal ? (lastReal.cumDelta || 0) : 0;
    this.aggressionRatio = lastReal && lastReal.volume > 0 ? (lastReal.buyerVolume / lastReal.volume) * 100 : 53.4;

    this.setupRiskListeners();
    this.setupWatchdogListeners();
  }

  loadAllRealCandles(ativo = 'WIN') {
    try {
      const filename = ativo === 'WIN' ? 'candles-1m-win-real.json' : 'candles-1m-wdo-real.json';
      const filePath = path.join(__dirname, '..', 'data', filename);
      if (fs.existsSync(filePath)) {
        const raw = fs.readFileSync(filePath, 'utf8');
        const allCandles = JSON.parse(raw);
        if (Array.isArray(allCandles) && allCandles.length > 0) {
          return allCandles;
        }
      }
    } catch (err) {
      this.log('HISTORICO_ERRO', `Falha ao carregar histórico real: ${err.message}`, 'WARNING');
    }
    // Proibido inventar candles ou usar dados sinteticos: retorna vazio se não houver arquivo real
    return [];
  }

  setReplaySpeed(speed = 1) {
    const s = Math.max(1, Math.min(10, parseInt(speed, 10) || 1));
    this.replaySpeed = s;
    this.cycleIntervalMs = Math.max(250, Math.round(this.baseCycleIntervalMs / s));
    this.log('VELOCIDADE_REPLAY', `Velocidade do Replay ajustada para ${s}X (Ciclo operacional: ${this.cycleIntervalMs}ms).`, 'INFO');
    return { speed: this.replaySpeed, cycleIntervalMs: this.cycleIntervalMs };
  }

  setupRiskListeners() {
    riskManager.on('stop_unconfirmed_alert', data => {
      this.log('ALERTA_SEGURANCA', data.message, 'ERROR');
    });

    riskManager.on('target_extended_by_user', data => {
      this.log('ALVO_ESTENDIDO', data.message, 'INFO');
    });

    riskManager.on('position_closed', trade => {
      const type = trade.isWin ? 'SUCCESS' : 'WARNING';
      const pts = trade.closedPoints > 0 ? `+${trade.closedPoints}` : `${trade.closedPoints}`;
      this.log('TRADE_FECHADO', `Saída em ${trade.exitPrice} (${pts} pts | R$ ${trade.closedPnl.toFixed(2)}). Motivo: ${trade.closeReason}`, type);
      
      strategyManager.notifyPositionClosed(this.ativo, trade.exitPrice, trade.isWin, trade.closedPnl);
      safetyWatchdog.registerTradeOutcome(trade);

      // Loop de Aprendizado Adaptativo Real Pós-Trade
      const lesson = agentLearningMemory.learnFromClosedTrade(trade);
      if (lesson) {
        this.log('APRENDIZADO_CONTINUO', `[Lição #${agentLearningMemory.state.totalTradesLearned}] ${lesson.reflection}`, 'INFO');
      }
    });
  }

  setupWatchdogListeners() {
    safetyWatchdog.on('circuit_breaker_tripped', data => {
      this.log('CIRCUIT_BREAKER', `Trava de segurança ativada: ${data.reason}`, 'ERROR');
    });

    safetyWatchdog.on('position_divergence', data => {
      this.log('DIVERGENCIA_POSICAO', data.alertMsg, 'ERROR');
    });
  }

  init(config = {}) {
    if (config.asset || config.ativo) {
      const clean = (config.asset || config.ativo).toUpperCase().replace('$', '');
      this.setAsset(clean.startsWith('WD') ? 'WDO' : 'WIN');
    }
    if (config.mode) this.setMode(config.mode);
    return this.getStatus();
  }

  log(category, message, severity = 'INFO') {
    this.logCounter = (this.logCounter || 0) + 1;
    const entry = {
      id: `log-${Date.now()}-${this.logCounter}`,
      timestamp: new Date().toISOString(),
      category,
      message,
      severity
    };
    this.auditLogs.unshift(entry);
    if (this.auditLogs.length > 200) this.auditLogs.pop();
    this.emit('log', entry);
    return entry;
  }

  async initialize() {
    this.log('INICIALIZACAO', 'Iniciando verificação do ambiente Toro Trader...', 'INFO');
    try {
      const scanRes = await win32Bridge.scan();
      if (scanRes.connected) {
        this.log('WIN32_CONECTADO', `Toro Trader identificado com sucesso (PID: ${scanRes.process?.Id}). Boleta mapeada.`, 'SUCCESS');
      } else {
        this.log('WIN32_ALERTA', 'Toro Trader não foi detectado em primeiro plano. O motor continuará em modo de observação/simulação até que a janela esteja pronta.', 'WARNING');
      }
      await macroRadar.fetchLiveExternalFeeds();
      this.log('MACRO_RADAR', 'Radar Macroeconômico integrado com fontes oficiais (BCB, IBGE, Tesouro, Fed) e portais.', 'INFO');
      return true;
    } catch (e) {
      this.log('ERRO_INICIALIZACAO', e.message, 'ERROR');
      return false;
    }
  }

  start() {
    if (this.isRunning) return;
    this.isRunning = true;
    this.log('ENGINE_INICIADO', `Agente Trader B3 iniciado no modo ${this.mode} (${this.ativo}).`, 'SUCCESS');
    this.runCycleGuarded();
  }

  stop() {
    this.isRunning = false;
    if (this.timerHandle) {
      clearTimeout(this.timerHandle);
      this.timerHandle = null;
    }
    this.log('ENGINE_PARADO', 'Ciclo operacional pausado pelo operador.', 'WARNING');
  }

  async emergencyStop(trigger = 'MANUAL') {
    this.stop();
    this.log('EMERGENCIA', `PARADA DE EMERGÊNCIA ACIONADA VIA ${trigger}! Cancelando ordens e zerando posições.`, 'ERROR');
    safetyWatchdog.tripCircuitBreaker(`Parada de emergência acionada via ${trigger}`);
    try {
      const result = await win32Bridge.emergencyStop();
      if (riskManager.currentPosition) {
        riskManager.closePosition(this.currentPrice, 'Emergência');
      }
      return result;
    } catch (err) {
      this.log('EMERGENCIA_FALHA', err.message, 'ERROR');
      throw err;
    }
  }

  async runCycleGuarded() {
    if (!this.isRunning || this.isProcessingCycle) return;
    this.isProcessingCycle = true;
    try {
      await this.executeTick();
    } catch (err) {
      this.log('CICLO_ERRO', `Erro no ciclo operacional: ${err.message}`, 'ERROR');
    } finally {
      this.isProcessingCycle = false;
      if (this.isRunning) {
        this.timerHandle = setTimeout(() => this.runCycleGuarded(), this.cycleIntervalMs);
      }
    }
  }

  /**
   * Executa a análise de 1 tick/frame de mercado 100% ancorado em dados reais
   */
  async executeTick() {
    safetyWatchdog.heartbeat();

    // 1. Avanço determinístico e cronológico na série histórica REAL da B3 (sem Math.random)
    if (this.fullRealCandles.length > 0) {
      this.replayCursor++;
      if (this.replayCursor >= this.fullRealCandles.length) {
        this.replayCursor = 150; // Reinicia o replay mantendo o contexto histórico
      }

      const nextRealCandle = this.fullRealCandles[this.replayCursor];
      if (nextRealCandle) {
        this.currentPrice = nextRealCandle.close;
        this.cumulativeDelta = nextRealCandle.cumDelta || 0;
        this.aggressionRatio = nextRealCandle.volume > 0
          ? Math.max(10, Math.min(90, (nextRealCandle.buyerVolume / nextRealCandle.volume) * 100))
          : 50.0;

        this.simulatedCandles.push(nextRealCandle);
        if (this.simulatedCandles.length > 200) {
          this.simulatedCandles.shift();
        }
      }
    }

    // 2. Verificação do Circuit Breaker e Watchdog de Segurança
    if (safetyWatchdog.circuitBreakerTripped) {
      this.emit('waiting_observation', {
        reason: `CIRCUIT BREAKER ATIVADO: ${safetyWatchdog.tripReason}. Operações bloqueadas por salvaguarda.`
      });
      return;
    }

    // 3. Consulta Radar Macroeconômico para verificar trava de notícias de alto impacto
    const macroReport = macroRadar.getReport();
    if (macroReport.isEventLockout) {
      this.log('TRAVA_MACRO', `Operações bloqueadas temporariamente por radar de notícias: ${macroReport.lockoutReason}`, 'WARNING');
      return;
    }

    // 4. REGRA ESTRITA: VERIFICAÇÃO SE JÁ HÁ POSIÇÃO ABERTA
    if (riskManager.currentPosition) {
      riskManager.updatePosition(this.currentPrice, {
        aggressionRatio: this.aggressionRatio
      });
      return; // Já posicionado: monitora sem abrir nova posição
    }

    // 4.1. REGRA ESTRITA DE COOLDOWN DE 120 SEGUNDOS ENTRE OPERAÇÕES
    if (riskManager.isCooldownActive()) {
      const remainingSec = Math.ceil(riskManager.getCooldownRemainingMs() / 1000);
      this.emit('waiting_observation', {
        reason: `COOLDOWN OBRIGATÓRIO (120 SEGUNDOS): Intervalo de segurança anti-aleatório (${remainingSec}s restantes).`,
        cooldownRemainingSeconds: remainingSec
      });
      return;
    }

    // 5. Formulação e Registro da Hipótese Operacional Pré-Entrada (Decision Engine)
    const hypothesis = decisionEngine.evaluateOpportunity({
      ativo: this.ativo,
      currentPrice: this.currentPrice,
      base1mCandles: this.simulatedCandles,
      macroBias: macroReport.winBias || 0,
      cumulativeDelta: this.cumulativeDelta,
      aggressionRatio: this.aggressionRatio
    });

    this.lastHypothesis = hypothesis;

    // 6. Análise Técnica Contextual Multitemporal (15M, 5M, 2M)
    const technicalReport = contextualTechnicalAnalyzer.analyzeFullContext({
      ativo: this.ativo,
      currentPrice: this.currentPrice,
      base1mCandles: this.simulatedCandles
    });

    this.lastEvaluation = technicalReport;

    // 7. Atualização da Memória Cognitiva do Agente
    agentLearningMemory.updateMarketContext({
      currentPrice: this.currentPrice,
      detailedReadings: technicalReport.detailedReadings,
      confluenceAnalysis: technicalReport.confluenceAnalysis
    });

    // Rastreamento contrafatual em segundo plano (Shadow Tracking)
    const lastBar = this.simulatedCandles[this.simulatedCandles.length - 1];
    const highPrice = lastBar ? lastBar.high : this.currentPrice;
    const lowPrice = lastBar ? lastBar.low : this.currentPrice;
    agentLearningMemory.updateShadowTrades(this.currentPrice, highPrice, lowPrice);

    // 8. Avaliação dos Setups Quantitativos
    const strategyResult = strategyManager.evaluateStrategies({
      ativo: this.ativo,
      currentPrice: this.currentPrice,
      base1mCandles: this.simulatedCandles
    });

    // 9. Tomada de Decisão: Apenas dispara se a hipótese foi APROVADA e calibrada >= 55%
    if (strategyResult.triggered && hypothesis.isApproved) {
      const sig = strategyResult.signal;
      const orderKey = `${this.ativo}_${sig.side}_${Math.floor(this.currentPrice / 50)}`;

      // Validação de Idempotência
      const idemp = safetyWatchdog.checkIdempotency(orderKey);
      if (!idemp.allowed) {
        this.log('BLOQUEIO_IDEMPOTENCIA', idemp.reason, 'WARNING');
        return;
      }

      const stratName = sig.strategyName;
      const sideText = sig.side === 'BUY' ? 'COMPRA (ALT + C)' : 'VENDA (ALT + V)';
      this.log('SETUP_DISPARADO', `[${stratName}] Hipótese aprovada (${hypothesis.calibratedProbability}% OOS): ${sideText} em ${this.currentPrice}.`, 'SUCCESS');

      // Execução estritamente em 1 contrato via atalhos nativos
      await strategyManager.executeSignal(sig, this.contracts);

    } else {
      if (!hypothesis.isApproved && hypothesis.direction !== 'SEM_ENTRADA') {
        this.log('FILTRO_PROBABILIDADE_BLOQUEIO', hypothesis.reasons.join(' | '), 'WARNING');

        agentLearningMemory.registerBlockedOpportunity({
          ativo: this.ativo,
          side: hypothesis.direction === 'COMPRA' ? 'BUY' : 'SELL',
          currentPrice: this.currentPrice,
          strategyId: hypothesis.strategyResponsible || 'HIPOTESE_NAO_CALIBRADA',
          strategyName: hypothesis.strategyResponsible || 'Hipótese Não Calibrada',
          probabilityCalculated: hypothesis.calibratedProbability || hypothesis.technicalConfluenceScore,
          blockedReason: hypothesis.reasons.join(' | '),
          indicatorSnapshot: technicalReport.detailedReadings || {},
          multitimeframeStatus: hypothesis.context15m
        });
      }

      this.emit('waiting_observation', {
        classification: technicalReport.classification,
        probability: hypothesis.calibratedProbability || hypothesis.technicalConfluenceScore,
        verdict: hypothesis.decision,
        strategyStatus: strategyResult.reason || hypothesis.reasons[0] || 'Observando mercado'
      });
    }

    this.emit('tick_processed', this.getState());
  }

  setAsset(ativo) {
    if (ativo === 'WIN' || ativo === 'WDO') {
      this.ativo = ativo;
      this.fullRealCandles = this.loadAllRealCandles(ativo);
      this.replayCursor = Math.min(150, Math.max(30, Math.floor(this.fullRealCandles.length * 0.1)));
      this.simulatedCandles = this.fullRealCandles.slice(0, this.replayCursor);
      const lastCandle = this.simulatedCandles[this.simulatedCandles.length - 1];
      this.currentPrice = lastCandle ? lastCandle.close : (ativo === 'WIN' ? 128450 : 5820.5);
      this.cumulativeDelta = lastCandle ? (lastCandle.cumDelta || 0) : 0;
      this.log('ATIVO_ALTERADO', `Ativo operacional alterado para ${ativo} com histórico 100% real B3.`, 'INFO');
    }
  }

  setMode(mode) {
    this.mode = mode;
    this.log('MODO_ALTERADO', `Modo alterado para ${mode}.`, 'INFO');
  }

  setContracts(qty) {
    // Escala controlada pelo capacityScaler: durante desenvolvimento, teto estrito de 1 contrato
    const validatedQty = Math.max(1, parseInt(qty, 10) || 1);
    if (validatedQty > capacityScaler.currentContracts) {
      this.log('ESCALA_BLOQUEADA', `Aumento de lote para ${validatedQty} contratos rejeitado. O agente requer cumprimento prévio dos critérios de escalabilidade (amostra N>=100, PF>=1.5, Brier<=0.20).`, 'WARNING');
      this.contracts = capacityScaler.currentContracts;
    } else {
      this.contracts = validatedQty;
    }
  }

  getState() {
    return {
      ativo: this.ativo,
      mode: this.mode,
      isRunning: this.isRunning,
      replaySpeed: this.replaySpeed,
      cycleIntervalMs: this.cycleIntervalMs,
      currentPrice: this.currentPrice,
      contracts: this.contracts,
      capacityScaling: {
        currentActiveContracts: this.contracts,
        maxTargetContracts: capacityScaler.maxTargetContracts,
        scalingEligibility: capacityScaler.evaluateScaleEligibility(agentLearningMemory.getDashboardData())
      },
      watchdogStatus: safetyWatchdog.getStatus(),
      userStopConfig: this.userStopConfig,
      stopControlMode: this.userStopConfig.stopControlMode,
      lastHypothesis: this.lastHypothesis,
      win32Status: win32Bridge.getStatus(),
      macroReport: macroRadar.getReport(),
      riskStats: riskManager.getTelemetryStats(),
      lastEvaluation: this.lastEvaluation,
      strategyStatus: strategyManager.getStatus(),
      probabilityFilter: probabilityFilterManager.getState(),
      learningState: agentLearningMemory.getDashboardData(),
      auditLogs: this.auditLogs.slice(0, 50),
      timestamp: new Date().toISOString()
    };
  }

  getStatus() {
    const s = this.getState();
    return {
      ...s,
      realCandlesTotal: this.fullRealCandles ? this.fullRealCandles.length : 0,
      simulacao: {
        syntheticDataAllowed: false,
        source: 'HISTORICO_REAL_B3'
      }
    };
  }
}

module.exports = new TradingEngine();
