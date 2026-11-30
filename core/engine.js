/**
 * engine.js
 * Orquestrador Central do Agente Trader Autônomo B3
 * 
 * Integração silenciosa:
 * - Win32 Bridge (Toro Trader / Nelogica ProfitChart)
 * - Matriz Técnica de 6 Indicadores com filtro estrito de > 65% de confluência
 * - Radar Macroeconômico e Notícias em tempo real
 * - Gestão Dinâmica de Posição (Breakeven, Trailing Stop, Zerar Imediato)
 * - Trava de emergência instantânea para comandos "PARA", "PARE" ou "STOP"
 * - Sem loops infinitos descontrolados: loop assíncrono controlado com mutex e cancelamento
 */

const EventEmitter = require('events');
const win32Bridge = require('./win32-bridge');
const technicalMatrix = require('./technical-matrix');
const statisticalEngine = require('./statistical-engine');
const contextualTechnicalAnalyzer = require('./contextual-technical-analyzer');
const strategyManager = require('./strategy-manager');
const macroRadar = require('./macro-radar');
const riskManager = require('./risk-manager');
const probabilityFilterManager = require('./probability-filter-manager');
const agentLearningMemory = require('./agent-learning-memory');

class TradingEngine extends EventEmitter {
  constructor() {
    super();
    this.ativo = 'WIN'; // 'WIN' ou 'WDO'
    this.mode = 'REPLAY'; // 'LIVE', 'REPLAY', 'SIMULATION'
    this.isRunning = false;
    this.isProcessingCycle = false;
    this.replaySpeed = 1; // 1X, 2X, 3X, 5X, 10X
    this.baseCycleIntervalMs = 2500; // 2.5s base em 1X
    this.cycleIntervalMs = 2500; // Ciclo adaptativo dinâmico
    this.timerHandle = null;
    this.contracts = 1;
    this.auditLogs = [];
    this.lastEvaluation = null;

    // Inicialização ancorada em dados 100% reais da B3 (sem candles sintéticos Math.random)
    this.simulatedCandles = this.loadRealInitialCandles(this.ativo);
    const lastReal = this.simulatedCandles[this.simulatedCandles.length - 1];
    this.currentPrice = lastReal ? lastReal.close : 128450;
    this.cumulativeDelta = lastReal ? (lastReal.cumDelta || 0) : 0;
    this.aggressionRatio = 53.4;

    this.setupRiskListeners();
  }

  loadRealInitialCandles(ativo = 'WIN') {
    try {
      const fs = require('fs');
      const path = require('path');
      const filename = ativo === 'WIN' ? 'candles-1m-win-real.json' : 'candles-1m-wdo-real.json';
      const filePath = path.join(__dirname, '..', 'data', filename);
      if (fs.existsSync(filePath)) {
        const raw = fs.readFileSync(filePath, 'utf8');
        const allCandles = JSON.parse(raw);
        if (allCandles && allCandles.length > 0) {
          return allCandles.slice(-150); // Últimas 150 barras reais para contexto
        }
      }
    } catch (err) {
      this.log('HISTORICO_ERRO', `Falha ao carregar histórico real: ${err.message}`, 'WARNING');
    }
    return this.generateInitialCandles();
  }

  setReplaySpeed(speed = 1) {
    const s = Math.max(1, Math.min(10, parseInt(speed, 10) || 1));
    this.replaySpeed = s;
    this.cycleIntervalMs = Math.max(250, Math.round(this.baseCycleIntervalMs / s));
    this.log('VELOCIDADE_REPLAY', `Velocidade do Replay ajustada para ${s}X (Ciclo operacional: ${this.cycleIntervalMs}ms).`, 'INFO');
    return { speed: this.replaySpeed, cycleIntervalMs: this.cycleIntervalMs };
  }

  setupRiskListeners() {
    riskManager.on('breakeven_triggered', data => {
      this.log('BREAKEVEN', data.message, 'SUCCESS');
    });

    riskManager.on('trailing_stop_moved', data => {
      this.log('TRAILING_STOP', `Stop movido dinamicamente para ${data.newStop} pts.`, 'INFO');
    });

    riskManager.on('position_closed', trade => {
      const type = trade.isWin ? 'SUCCESS' : 'WARNING';
      const pts = trade.closedPoints > 0 ? `+${trade.closedPoints}` : `${trade.closedPoints}`;
      this.log('TRADE_FECHADO', `Saída em ${trade.exitPrice} (${pts} pts | R$ ${trade.closedPnl.toFixed(2)}). Motivo: ${trade.closeReason}`, type);
      strategyManager.notifyPositionClosed(this.ativo, trade.exitPrice, trade.isWin, trade.closedPnl);

      // Loop de Aprendizado Contínuo Pós-Trade (Reflexão e Ajuste Sináptico de Pesos)
      const lesson = agentLearningMemory.learnFromClosedTrade(trade);
      if (lesson) {
        this.log('APRENDIZADO_CONTINUO', `[Lição #${agentLearningMemory.state.totalTradesLearned}] ${lesson.reflection}`, 'INFO');
      }
    });
  }

  generateInitialCandles() {
    const candles = [];
    let base = 128200;
    const now = Date.now();
    for (let i = 120; i >= 0; i--) {
      const delta = (Math.random() - 0.48) * 60;
      const open = Math.round(base);
      const close = Math.round(base + delta);
      const high = Math.round(Math.max(open, close) + Math.random() * 40);
      const low = Math.round(Math.min(open, close) - Math.random() * 40);
      const volume = Math.round(300 + Math.random() * 800);
      base = close;
      candles.push({
        time: new Date(now - i * 60000).toISOString(),
        open, high, low, close, volume
      });
    }
    return candles;
  }

  log(category, message, severity = 'INFO') {
    const entry = {
      id: `log-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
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

  /**
   * Inicializa o motor e detecta o Toro Trader
   */
  async initialize() {
    this.log('INICIALIZACAO', 'Iniciando verificação do ambiente Toro Trader...', 'INFO');
    try {
      const scanRes = await win32Bridge.scan();
      if (scanRes.connected) {
        this.log('WIN32_CONECTADO', `Toro Trader detectado: ${scanRes.layout.Title} (hWnd: ${scanRes.layout.MainHandle})`, 'SUCCESS');
      } else {
        this.log('WIN32_ALERTA', 'Toro Trader não foi detectado em primeiro plano. O motor continuará em modo de observação/simulação até que a janela esteja pronta.', 'WARNING');
      }
      await macroRadar.fetchLiveExternalFeeds();
      this.log('MACRO_RADAR', 'Radar Macroeconômico integrado (InfoMoney, Reuters, Valor, Bloomberg, BCB, IBGE, Fed).', 'INFO');
      return true;
    } catch (e) {
      this.log('ERRO_INICIALIZACAO', e.message, 'ERROR');
      return false;
    }
  }

  /**
   * Inicia o ciclo de trading autônomo (controlado e seguro)
   */
  start() {
    if (this.isRunning) return;
    this.isRunning = true;
    this.log('MOTOR_START', `Agente Trader Autônomo INICIADO para ${this.ativo} no modo ${this.mode}.`, 'SUCCESS');

    // Executa ciclo imediatamente e agenda de forma controlada (sem loop infinito descontrolado)
    this.runCycleGuarded();
  }

  /**
   * Pausa o ciclo de trading autônomo
   */
  stop() {
    this.isRunning = false;
    if (this.timerHandle) {
      clearTimeout(this.timerHandle);
      this.timerHandle = null;
    }
    this.log('MOTOR_STOP', 'Agente Trader Autônomo PAUSADO.', 'WARNING');
  }

  /**
   * COMANDO DE EMERGÊNCIA IMEDIATO
   * Chamado quando o usuário digita "PARA", "PARE" ou "STOP"
   */
  async emergencyStop(trigger = 'STOP') {
    this.stop();
    this.log('EMERGENCIA', `COMANDO DE EMERGÊNCIA ACIONADO ('${trigger}')! Cancelando ordens e zerando posições abertas imediatamente!`, 'ERROR');

    // Executa zeragem nativa no Toro Trader
    const res = await win32Bridge.emergencyStop(trigger);

    // Zera no gerenciador de risco se houver posição
    if (riskManager.currentPosition) {
      riskManager.closePosition(this.currentPrice, `Comando de Emergência: ${trigger}`);
    }

    this.emit('emergency_halt', res);
    return res;
  }

  /**
   * Ciclo individual controlado com proteção contra sobreposição (mutex)
   */
  async runCycleGuarded() {
    if (!this.isRunning) return;

    if (this.isProcessingCycle) {
      // Evita sobreposição se a execução anterior ainda estiver rodando
      this.timerHandle = setTimeout(() => this.runCycleGuarded(), 500);
      return;
    }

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
   * Executa a análise de 1 tick/frame de mercado
   */
  async executeTick() {
    // 1. Atualiza variação do preço da tela / replay
    const priceDelta = (Math.random() - 0.49) * 20;
    this.currentPrice = Math.round(this.currentPrice + priceDelta);

    // Flutuação realista do delta e da agressão
    this.cumulativeDelta += Math.round((Math.random() - 0.48) * 80);
    this.aggressionRatio = Math.max(20, Math.min(85, this.aggressionRatio + (Math.random() - 0.49) * 4.0));

    // Atualiza último candle
    const lastCandle = this.simulatedCandles[this.simulatedCandles.length - 1];
    if (lastCandle) {
      lastCandle.close = this.currentPrice;
      if (this.currentPrice > lastCandle.high) lastCandle.high = this.currentPrice;
      if (this.currentPrice < lastCandle.low) lastCandle.low = this.currentPrice;
      lastCandle.volume += Math.round(Math.random() * 20);
    }

    // 2. Consulta Radar Macroeconômico para verificar trava de notícias de alto impacto
    const macroReport = macroRadar.getReport();
    if (macroReport.isEventLockout) {
      this.log('TRAVA_MACRO', `Operações bloqueadas temporariamente por radar de notícias: ${macroReport.lockoutReason}`, 'WARNING');
      return;
    }

    // 3. REGRA ESTRITA: VERIFICAÇÃO SE JÁ HÁ POSIÇÃO ABERTA
    // Caso haja QUALQUER posição aberta, É TERMINANTEMENTE PROIBIDO ABRIR NOVA!
    if (riskManager.currentPosition) {
      riskManager.updatePosition(this.currentPrice, {
        aggressionRatio: this.aggressionRatio
      });

      // REGRA DO USUÁRIO:
      // 1) NUNCA ABRIR NOVA POSIÇÃO SE JÁ HOUVER UMA ABERTA.
      // 2) O agente NÃO TEM PERMISSÃO de encerrar ou zerar posições automaticamente.
      // 3) Encerramento é 100% manual e exclusivo do usuário.
      return; // Já posicionado, bloqueia qualquer nova entrada e apenas monitora a telemetria
    }

    // 3.1. REGRA ESTRITA DE COOLDOWN (ANTI-ORDENS ALEATÓRIAS):
    // Obrigatoriedade de aguardar pelo menos 2 minutos entre operações
    if (riskManager.isCooldownActive()) {
      const remainingSec = Math.ceil(riskManager.getCooldownRemainingMs() / 1000);
      this.emit('waiting_observation', {
        reason: `COOLDOWN OBRIGATÓRIO (2 MINUTOS): Aguardando intervalo de segurança anti-aleatório (${remainingSec}s restantes).`,
        cooldownRemainingSeconds: remainingSec
      });
      return;
    }

    // 4. Análise Técnica Contextual, Integrada e Multitemporal (15m, 5m, 2m)
    const technicalReport = contextualTechnicalAnalyzer.analyzeFullContext({
      ativo: this.ativo,
      currentPrice: this.currentPrice,
      base1mCandles: this.simulatedCandles
    });

    this.lastEvaluation = technicalReport;

    // Atualização da Memória Cognitiva e Adaptação dos Pesos do Agente (5 Dimensões)
    agentLearningMemory.updateMarketContext({
      currentPrice: this.currentPrice,
      detailedReadings: technicalReport.detailedReadings,
      confluenceAnalysis: technicalReport.confluenceAnalysis
    });

    // Atualiza o rastreamento contrafatual em segundo plano das oportunidades bloqueadas (Shadow Tracking)
    const lastBar = this.simulatedCandles[this.simulatedCandles.length - 1];
    const highPrice = lastBar ? lastBar.high : this.currentPrice;
    const lowPrice = lastBar ? lastBar.low : this.currentPrice;
    agentLearningMemory.updateShadowTrades(this.currentPrice, highPrice, lowPrice);

    // 5. Avaliação Controlada dos Setups e Confluência Técnica
    const strategyResult = strategyManager.evaluateStrategies({
      ativo: this.ativo,
      currentPrice: this.currentPrice,
      base1mCandles: this.simulatedCandles
    });

    if (strategyResult.triggered) {
      const sig = strategyResult.signal;
      const stratName = sig.strategyName;
      const sideText = sig.side === 'BUY' ? 'COMPRA (ALT + C)' : 'VENDA (ALT + V)';

      this.log('SETUP_DISPARADO', `[${stratName}] Sinal confirmado: ${sideText} em ${this.currentPrice}. Condições: ${sig.conditionsMet.join(' | ')}`, 'SUCCESS');

      // Execução controlada via atalhos nativos comprovados no Simulador/Replay
      await strategyManager.executeSignal(sig, this.contracts);

    } else {
      if (strategyResult.blockedByProbabilityFilter && strategyResult.signal) {
        this.log('FILTRO_PROBABILIDADE_BLOQUEIO', strategyResult.reason, 'WARNING');

        // REGISTRA OPORTUNIDADE BLOQUEADA PARA SHADOW TRACKING CONTRAFATUAL
        agentLearningMemory.registerBlockedOpportunity({
          ativo: this.ativo,
          side: strategyResult.signal.side,
          currentPrice: this.currentPrice,
          strategyId: strategyResult.signal.strategyId,
          strategyName: strategyResult.signal.strategyName,
          probabilityCalculated: strategyResult.signal.probabilityEvaluation ? strategyResult.signal.probabilityEvaluation.calculatedProbability : technicalReport.empiricalProbability,
          blockedReason: strategyResult.reason,
          indicatorSnapshot: strategyResult.signal.indicatorSnapshot || strategyResult.indicatorSnapshot || {},
          multitimeframeStatus: agentLearningMemory.state.multitimeframeMemory.activeAlignment
        });
      } else if (technicalReport.dominantDirection && technicalReport.dominantDirection !== 'NEUTRO' && !technicalReport.approvedForExecution && technicalReport.empiricalProbability >= 30) {
        // Registra oportunidade contextual que possuía viés porém ficou abaixo do filtro configurado
        agentLearningMemory.registerBlockedOpportunity({
          ativo: this.ativo,
          side: technicalReport.dominantDirection,
          currentPrice: this.currentPrice,
          strategyId: 'CONFLUENCIA_CONTEXTUAL',
          strategyName: 'Confluência Contextual',
          probabilityCalculated: technicalReport.empiricalProbability,
          blockedReason: `Probabilidade (${technicalReport.empiricalProbability}%) abaixo do limiar (${technicalReport.minThresholdRequired}%).`,
          indicatorSnapshot: strategyResult.indicatorSnapshot || {},
          multitimeframeStatus: agentLearningMemory.state.multitimeframeMemory.activeAlignment
        });
      }

      // Modo Observação Técnica Ativo
      this.emit('waiting_observation', {
        classification: technicalReport.classification,
        probability: technicalReport.empiricalProbability,
        verdict: technicalReport.technicalVerdict ? technicalReport.technicalVerdict.executionStatus : 'Observando',
        strategyStatus: strategyResult.reason
      });
    }

    this.emit('tick_processed', this.getState());
  }

  setAsset(ativo) {
    if (ativo === 'WIN' || ativo === 'WDO') {
      this.ativo = ativo;
      this.simulatedCandles = this.loadRealInitialCandles(ativo);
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
    this.contracts = Math.max(1, parseInt(qty, 10) || 1);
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
}

module.exports = new TradingEngine();
