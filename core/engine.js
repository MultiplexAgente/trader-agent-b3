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
const shadowModeObserver = require('./shadow-mode-observer');
const connectChatWatcher = require('./connect-chat-watcher');
const candleSignalValidator = require('./candle-signal-validator');
const openaiTraderAdvisor = require('./openai-trader-advisor');
const capacityScaler = require('./capacity-scaler');
const safetyWatchdog = require('./safety-watchdog');
const environmentManager = require('./environment-manager');
const liveMarketFeed = require('./live-market-feed');
const executionRouter = require('./execution-router');
const institutionalOmsEms = require('./institutional-oms-ems');
const aiGovernanceRegistry = require('./ai-governance-registry');
const intermarketIntelligence = require('./intermarket-intelligence');
const infrastructureResilience = require('./infrastructure-resilience');
const marketPerceptionEngine = require('./market-perception-engine');
const { MultiAgentDecisionOrchestrator } = require('./multi-agent-decision-orchestrator');
const { ActivePositionExitManager } = require('./active-position-exit-manager');
const { OptimalEntryPointFinder } = require('./optimal-entry-point-finder');
const mlInferenceBridge = require('./ml-inference-bridge');
const selfHealingMonitor = require('./self-healing-monitor');

class TradingEngine extends EventEmitter {
  constructor() {
    super();
    this.multiAgentOrchestrator = new MultiAgentDecisionOrchestrator();
    this.activeExitManager = new ActivePositionExitManager();
    this.optimalEntryFinder = new OptimalEntryPointFinder();
    mlInferenceBridge.start();
    this.ativo = 'WDO'; // 'WDO' ou 'WIN'
    this.mode = environmentManager.getEngineMode() || 'SIMULATION'; // 'LIVE', 'REPLAY', 'SIMULATION'
    this.dataSource = this.mode === 'REPLAY' ? 'HISTORICAL_REPLAY' : 'LIVE_FEED';
    this.isRunning = false;
    this.isProcessingCycle = false;
    this.replaySpeed = 1; // 1X, 2X, 3X, 5X, 10X
    this.baseCycleIntervalMs = process.env.CONNECT_CHAT_MODE === 'true' ? 500 : 1500;
    this.cycleIntervalMs = this.baseCycleIntervalMs;
    this.timerHandle = null;

    // Lote definido pelo usuário (persistido em environmentManager, padrão 1 contrato)
    this.contracts = environmentManager.getApprovedContracts() || capacityScaler.currentContracts || 1;
    this.auditLogs = [];
    this.lastEvaluation = null;
    this.lastHypothesis = null;
    this.lastExecution = null;
    this.lastEnvironmentValidation = null;
    this.livePlatformIndicators = null;
    this.dualAssets = ['WIN', 'WDO'];
    this.dualAssetCursor = 0;
    this.dualAssetMode = false; // Foco 100% no WIN (WDO lido apenas nos Medidores de Agressão/Pressão p/ correlação inversa)
    this.executionInFlight = false;
    this.lastOrderDispatchAt = 0;
    this.lastOrderDispatchByAsset = { WIN: 0, WDO: 0 };
    this.lastPlatformHasOpenPosition = false;
    this.lastPlatformFlatConfirmed = true;
    // Trava persistente por ativo: não deixa uma leitura zerada do outro ativo destravar o ativo com posição aberta,
    // e só libera após 3 leituras consecutivas explicitamente zeradas na boleta do mesmo ativo.
    this.platformOpenByAsset = {
      WIN: { open: false, flatStreak: 0 },
      WDO: { open: false, flatStreak: 0 }
    };
    this.wasPausedBySchedule = false;
    this.lastWinTrend = { trend5m: 'NEUTRO', trend60m: 'NEUTRO', flowDir: null, aggBuy: 0, aggSell: 0, pressBuy: 0, pressSell: 0, updatedAt: 0 };
    this.lastWdoTrend = { trend5m: 'NEUTRO', trend60m: 'NEUTRO', flowDir: null, aggBuy: 0, aggSell: 0, pressBuy: 0, pressSell: 0, updatedAt: 0 };
    this.tradingHoursConfig = {
      timeZone: 'America/Sao_Paulo',
      startBrtMinutes: 9 * 60 + 10,
      endBrtMinutes: 17 * 60 + 45,
      startLabel: '09:10 BRT (08:10 local)',
      endLabel: '17:45 BRT (16:45 local)'
    };

    // Regra estrita de Stop Loss: Controle exclusivo do usuário diretamente no Profit
    this.userStopConfig = {
      defaultLossPts: 200,
      defaultGainPts: 200,
      stopControlMode: 'EXCLUSIVO_USUARIO_PROFIT',
      agentMayModifyStop: false
    };

    // Carregamento integral da série histórica REAL da B3 (usado exclusivamente no modo REPLAY)
    this.fullRealCandles = this.loadAllRealCandles(this.ativo);
    this.replayCursor = Math.min(150, Math.max(30, Math.floor(this.fullRealCandles.length * 0.1)));

    if (this.mode === 'REPLAY') {
      this.simulatedCandles = this.fullRealCandles.slice(0, this.replayCursor);
      const lastReal = this.simulatedCandles[this.simulatedCandles.length - 1];
      this.currentPrice = lastReal ? lastReal.close : 128450;
      this.cumulativeDelta = lastReal ? (lastReal.cumDelta || 0) : 0;
      this.aggressionRatio = lastReal && lastReal.volume > 0 ? (lastReal.buyerVolume / lastReal.volume) * 100 : 50.0;
    } else {
      // Modos SIMULATION e LIVE: zero candles históricos como cotação atual
      this.simulatedCandles = [];
      this.currentPrice = 0;
      this.cumulativeDelta = 0;
      this.aggressionRatio = 50.0;
    }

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
      // Aprendizado automático por Padrão + Regime + Banco de Experiências (PatternLearningAI + MarketRegimeAI + ExperienceDB)
      if (this.lastQuantContext && this.lastQuantContext.pattern && this.lastQuantContext.pattern !== 'NONE') {
        const edgeAfter = this.multiAgentOrchestrator.patternAI.recordOutcome({
          ativo: trade.ativo || this.ativo,
          pattern: this.lastQuantContext.pattern,
          regime: this.lastQuantContext.regime || 'UNKNOWN',
          pnlPoints: Number(trade.closedPoints || 0)
        });
        this.multiAgentOrchestrator.regimeAI.recordOutcomeForRegime(
          trade.ativo || this.ativo,
          this.lastQuantContext.regime || 'UNKNOWN',
          this.lastQuantContext.pattern,
          Number(trade.closedPoints || 0)
        );
        if (this.lastQuantContext.macroRegime && this.lastQuantContext.macroRegime !== 'NEUTRO_REPLAY') {
          this.multiAgentOrchestrator.macroAI.recordOutcome({
            ativo: trade.ativo || this.ativo,
            macroRegime: this.lastQuantContext.macroRegime,
            alignedWithMacro: Boolean(this.lastQuantContext.alignedWithMacro),
            pnlPoints: Number(trade.closedPoints || 0)
          });
        }
        try {
          if (this.lastQuantContext.opportunityId) {
            const openMs = trade.openTime ? new Date(trade.openTime).getTime() : (trade.openedAt ? new Date(trade.openedAt).getTime() : 0);
            const closeMs = trade.closeTime ? new Date(trade.closeTime).getTime() : Date.now();
            const durationSec = openMs > 0 ? Math.max(0, Math.round((closeMs - openMs) / 1000)) : 0;
            const maePts = Number(trade.maxAdversePoints || 0);
            const mfePts = Number(trade.maxFavorablePoints || 0);
            const givebackPts = Number(trade.givebackPoints || Math.max(0, mfePts - Number(trade.closedPoints || 0)));
            const entryMethod = /SNIPER/i.test(String(trade.strategyName || trade.strategyId || '')) ? 'SNIPER' : 'DIRETO';
            this.multiAgentOrchestrator.db.recordOutcome({
              outcomeId: `out-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
              opportunityId: this.lastQuantContext.opportunityId,
              ativo: trade.ativo || this.ativo,
              exitPrice: Number(trade.exitPrice || 0),
              grossPoints: Number(trade.closedPoints || 0),
              grossPnlBRL: Number(trade.closedPnl || 0),
              netPnlBRL: Number(trade.closedPnl || 0),
              maePts,
              mfePts,
              givebackPts,
              durationSec,
              outcomeClass: trade.isWin ? 'WIN' : 'LOSS',
              exitReason: `[${entryMethod}] ${trade.closeReason || 'PROFITPRO_EXIT'}`
            });
            // Evita duplicidade de dois outcomes no mesmo opportunity_id
            const recordedOppId = this.lastQuantContext.opportunityId;
            this.lastQuantContext.opportunityId = null;
            const ctxInd = this.lastQuantContext.indicators || {};
            this.multiAgentOrchestrator.db.storeExperienceMemory({
              memoryId: `mem-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
              opportunityId: recordedOppId,
              ativo: trade.ativo || this.ativo,
              setup: this.lastQuantContext.pattern,
              regime: this.lastQuantContext.regime || 'INDEFINIDO',
              hourBrt: this.lastQuantContext.hourBrt ?? 10,
              vwapDistPts: (ctxInd.vwap > 0 && trade.entryPrice > 0) ? Number((trade.entryPrice - ctxInd.vwap).toFixed(2)) : 0,
              emaSpreadPts: (ctxInd.ema9 > 0 && ctxInd.ema21 > 0) ? Number((ctxInd.ema9 - ctxInd.ema21).toFixed(2)) : 0,
              atr: Number(ctxInd.atr || 4),
              rsi: Number(ctxInd.rsi || 50),
              adx: Number(ctxInd.adx || 20),
              volume: Number(ctxInd.volume || 0),
              cumDelta: Number(ctxInd.cumDelta || 0),
              aggressionBuyPct: Number(ctxInd.aggressionBuyPct || 50),
              bookImbalancePct: 50,
              absorptionSide: 'NONE',
              srDistPts: 0,
              outcomeNetPts: Number(trade.closedPoints || 0),
              outcomeClass: trade.isWin ? 'WIN' : 'LOSS',
              lessonSummary: `${trade.isWin ? 'WIN' : 'LOSS'} ${trade.side} ${this.lastQuantContext.pattern} (${this.lastQuantContext.regime}) ${Number(trade.closedPoints || 0)} pts`
            });
          }
        } catch { /* non-blocking */ }
        if (edgeAfter) {
          this.log('APRENDIZADO_PADRAO', `[${trade.ativo || this.ativo}] Padrão ${this.lastQuantContext.pattern} (${this.lastQuantContext.regime}) atualizado: WR=${edgeAfter.winRatePct}% | N=${edgeAfter.sampleSize} | Peso=${edgeAfter.weightDelta >= 0 ? '+' : ''}${edgeAfter.weightDelta}${edgeAfter.paused ? ' [PAUSADO]' : ''}`, trade.isWin ? 'SUCCESS' : 'WARNING');
        }
      }
      const candleLesson = candleSignalValidator.recordOutcome({
        ativo: trade.ativo || this.ativo,
        side: trade.side,
        patternKey: this.lastCandlePatternKey || null,
        isWin: Boolean(trade.isWin),
        pnlPoints: Number(trade.closedPoints || 0),
        entryPrice: Number(trade.entryPrice || 0)
      });
      if (candleLesson) {
        this.log('APRENDIZADO_CANDLE', `[${candleLesson.outcome}] ${candleLesson.ativo} ${candleLesson.side} (${candleLesson.patternKey}) | WinRate padrão: ${candleLesson.patternWinRatePct}%`, candleLesson.outcome === 'ACERTO' ? 'SUCCESS' : 'WARNING');
      }
      // Auto-reflexão real da IA (GPT-4o) pós-trade para aprender com erros e acertos
      if (openaiTraderAdvisor.isConfigured()) {
        const entryCtx = this.lastAiEntryContext || {};
        openaiTraderAdvisor.reflectOnTrade({
          ativo: trade.ativo || this.ativo,
          side: trade.side,
          entryPrice: trade.entryPrice,
          exitPrice: trade.exitPrice,
          pnlPoints: Number(trade.closedPoints || 0),
          isWin: Boolean(trade.isWin),
          entryReason: entryCtx.reasoning || '',
          entryIndicators: entryCtx.indicators || {}
        }).then(lesson => {
          if (lesson && lesson.rule) {
            this.log('IA_AUTOREFLEXAO', `[${lesson.outcome}] Lição aprendida pela IA (${lesson.ativo} ${lesson.side}): ${lesson.rule}`, lesson.outcome === 'WIN' ? 'SUCCESS' : 'INFO');
          }
        }).catch(() => {});
      }
      safetyWatchdog.registerTradeOutcome(trade);
      if (this.lastExecution && this.lastExecution.clOrdId) {
        institutionalOmsEms.markClosed(this.lastExecution.clOrdId, trade.exitPrice, trade.closeReason);
      }
      if (trade.predictedScenario && trade.predictedScenario.estimatedProbability) {
        aiGovernanceRegistry.recordPredictionOutcome('B3_5M_DIRECTIONAL', trade.predictedScenario.estimatedProbability, trade.isWin);
      }

      // Loop de Aprendizado Adaptativo Real Pós-Trade + Atribuição Empírica de Percepção (sem pesos arbitrários)
      const latestPerc = marketPerceptionEngine.getLatestPerception(this.ativo);
      if (latestPerc && latestPerc.metrics) {
        const m = latestPerc.metrics;
        const dirSign = trade.side === 'BUY' ? 1 : -1;
        const percFeatures = {};
        if (m.microprice && m.microprice.value) percFeatures.micropriceSkewAligned = m.microprice.value.skewPts * dirSign;
        if (m.bidAskImbalance && m.bidAskImbalance.value) percFeatures.l5ImbalanceAligned = m.bidAskImbalance.value.l5Imbalance * dirSign;
        if (m.orderFlowImbalanceOFI && m.orderFlowImbalanceOFI.value) percFeatures.ofiRolling10Aligned = m.orderFlowImbalanceOFI.value.ofiRolling10 * dirSign;
        if (m.spreadDynamics && m.spreadDynamics.value) percFeatures.tightSpread = m.spreadDynamics.value.spreadTicks <= 1.1 ? 1 : 0;

        const rMult = (Number(trade.closedPoints) || 0) / (this.ativo === 'WIN' ? 200 : 10);
        agentLearningMemory.recordPerceptionObservation({
          ativo: this.ativo,
          regime: agentLearningMemory.state.activeRegime,
          taskType: 'ENTRY_IDENTIFICATION',
          features: percFeatures,
          outcome: rMult
        });
        if (this.lastExecution && this.lastExecution.tca) {
          agentLearningMemory.recordPerceptionObservation({
            ativo: this.ativo,
            regime: agentLearningMemory.state.activeRegime,
            taskType: 'EXECUTION_QUALITY',
            features: percFeatures,
            outcome: -this.lastExecution.tca.implementationShortfallPts
          });
        }
      }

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
      await intermarketIntelligence.refreshExternalIntermarketFeeds();
      this.lastMacroRefreshAt = Date.now();
      this.log('MACRO_RADAR', 'Radar Macroeconômico, Notícias da Internet, Cotações Globais (DXY, US10Y, S&P500, Nasdaq, Brent, USD/BRL, IBOV) e Inteligência Intermercados integrados.', 'INFO');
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
   * A plataforma zerou a posição (OCO do Profit). O preço visto na detecção chega segundos depois do fill real.
   * O prejuízo é fixo no stop do usuário e o ganho é limitado ao gain (salvo extensão manual do usuário).
   * Portanto o resultado registrado é limitado a [-stop, +gain]; nunca pior que o stop contratado.
   */
  resolvePlatformExitPrice(pos, perceivedPrice) {
    if (!pos || !(perceivedPrice > 0)) return perceivedPrice;
    const stopPts = this.userStopConfig.detectedPlatformStopPts > 0
      ? this.userStopConfig.detectedPlatformStopPts
      : this.userStopConfig.defaultLossPts;
    const gainPts = this.userStopConfig.defaultGainPts;
    const dir = pos.side === 'BUY' ? 1 : -1;
    let pts = (perceivedPrice - pos.entryPrice) * dir;
    if (pts < -stopPts) pts = -stopPts;
    if (pts > gainPts && !pos.targetExtendedByUser) pts = gainPts;
    return pos.entryPrice + pts * dir;
  }

  throttledLog(category, message, severity) {
    this.throttle = this.throttle || {};
    const now = Date.now();
    if (!this.throttle[category] || now - this.throttle[category] > 30000) {
      this.throttle[category] = now;
      this.log(category, message, severity);
    }
  }

  /**
   * Aquisição de mercado separada do destino de ordens:
   * - SIMULATION / LIVE -> feed ao vivo validado da plataforma Toro (nunca candles históricos).
   * - REPLAY            -> série histórica da B3 (execução virtual isolada, zero envio ao Toro).
   */
  async acquireMarketData() {
    if (this.isLiveData()) {
      this.dataSource = 'LIVE_FEED';
      let targetAsset = this.ativo;
      if (this.dualAssetMode) {
        targetAsset = this.dualAssets[this.dualAssetCursor % this.dualAssets.length];
        this.dualAssetCursor++;
        this.ativo = targetAsset;
      }
      const res = await liveMarketFeed.poll(targetAsset);
      const snap = liveMarketFeed.lastSnapshot;
      const peerPm = snap && snap.marketData && snap.marketData.peerPowerMeters;
      if (this.ativo === 'WIN' && peerPm && peerPm.available) {
        const aggBuy = Number(peerPm.aggressionBuyPct || 0);
        const aggSell = Number(peerPm.aggressionSellPct || 0);
        const pressBuy = Number(peerPm.pressureBuyPct || 0);
        const pressSell = Number(peerPm.pressureSellPct || 0);
        const hasPm = (aggBuy > 0 || aggSell > 0) && (pressBuy > 0 || pressSell > 0);
        const flowDir = hasPm
          ? ((aggBuy > 50 && pressBuy > 50) ? 'ALTA' : ((aggSell > 50 && pressSell > 50) ? 'BAIXA' : 'NEUTRO'))
          : null;
        this.lastWdoTrend = {
          trend5m: flowDir || 'NEUTRO',
          trend60m: flowDir || 'NEUTRO',
          flowDir,
          aggBuy,
          aggSell,
          pressBuy,
          pressSell,
          updatedAt: Date.now()
        };
      }

      this.lastEnvironmentValidation = environmentManager.validate(snap);
      if (this.lastEnvStatusLogged !== 'AGNOSTICO') {
        this.log('VALIDACAO_AMBIENTE', 'Conta controlada exclusivamente pelo usuário no Profit/Toro (modo agnóstico de conta ativo — foco apenas nas entradas).', 'INFO');
        this.lastEnvStatusLogged = 'AGNOSTICO';
      }

      if (!res.valid) {
        if (liveMarketFeed.consecutiveFailures >= 3) {
          this.throttledLog('RECONEXAO_WIN32', `Tentando reconectar janela do Toro após ${liveMarketFeed.consecutiveFailures} falhas de leitura...`, 'WARNING');
          try { await win32Bridge.scan(); } catch { /* tentativa silenciosa */ }
        }
        if (process.env.CONNECT_CHAT_MODE !== 'true') {
          this.throttledLog('FEED_AO_VIVO_INVALIDO', `Leitura ao vivo indisponível: ${res.reason}`, 'WARNING');
          this.emit('waiting_observation', { reason: `FEED AO VIVO INDISPONÍVEL: ${res.reason}` });
          return false;
        }
      }

      if (res.latencyMs > 5000) {
        this.throttledLog('LATENCIA_ALTA', `Latência elevada na captura do Toro: ${res.latencyMs}ms.`, 'WARNING');
      }

      if (process.env.CONNECT_CHAT_MODE !== 'true' && res.asset !== this.ativo) {
        this.throttledLog('ATIVO_DIVERGENTE', `Gráfico da plataforma exibe ${res.asset}, mas o ativo configurado é ${this.ativo}. Ajuste o ativo ou o gráfico.`, 'WARNING');
        this.emit('waiting_observation', { reason: `ATIVO DIVERGENTE: Tela em ${res.asset} vs Agente em ${this.ativo}.` });
        return false;
      }

      // Reconciliação contínua de posição entre memória interna e boleta da plataforma Toro
      const platState = (snap && snap.platformState) || {};
      this.lastPlatformHasOpenPosition = Boolean(platState.hasOpenPosition);
      this.lastPlatformFlatConfirmed = (platState.boletaFlatConfirmed !== false);
      if (!this.platformOpenByAsset[this.ativo]) {
        this.platformOpenByAsset[this.ativo] = { open: false, flatStreak: 0 };
      }
      const assetLock = this.platformOpenByAsset[this.ativo];
      if (platState.hasOpenPosition) {
        assetLock.open = true;
        assetLock.flatStreak = 0;
        assetLock.unconfirmedFlatStreak = 0;
      } else if (platState.boletaFlatConfirmed !== false) {
        assetLock.flatStreak += 1;
        assetLock.unconfirmedFlatStreak = 0;
        if (assetLock.flatStreak >= 3) {
          assetLock.open = false;
        }
      } else {
        assetLock.flatStreak = 0;
        assetLock.unconfirmedFlatStreak = (assetLock.unconfirmedFlatStreak || 0) + 1;
        if (assetLock.unconfirmedFlatStreak >= 8) {
          assetLock.open = false;
        }
      }
      if (platState.stopOffsetPts > 0 && platState.stopOffsetPts !== this.userStopConfig.detectedPlatformStopPts) {
        this.userStopConfig.detectedPlatformStopPts = platState.stopOffsetPts;
        this.throttledLog('STOP_PLATAFORMA_DETECTADO', `Stop Offset configurado pelo usuário no Profit reconhecido dinamicamente: ${platState.stopOffsetPts} pts (controle exclusivo do usuário).`, 'INFO');
      }
      if (riskManager.currentPosition && riskManager.currentPosition.ativo === this.ativo) {
        this.orphanPlatformCount = 0;
        if (platState.hasOpenPosition) {
          this.flatPlatformCount = 0;
          this.unconfirmedFlatPlatformCount = 0;
          if (strategyManager.activePositions[this.ativo]) {
            strategyManager.activePositions[this.ativo].platformConfirmed = true;
          }
          if (platState.hasStopProtection && !riskManager.currentPosition.isStopConfirmedOnPlatform) {
            const pos = riskManager.currentPosition;
            const pts = platState.stopOffsetPts > 0 ? platState.stopOffsetPts : (this.userStopConfig.detectedPlatformStopPts || this.userStopConfig.defaultLossPts);
            const stopPx = pos.side === 'BUY' ? pos.entryPrice - pts : pos.entryPrice + pts;
            riskManager.updatePosition(res.price, { userPlatformStopLoss: stopPx });
          }
        } else if (platState.boletaFlatConfirmed !== false) {
          this.unconfirmedFlatPlatformCount = 0;
          const openTs = new Date(riskManager.currentPosition.openTime || riskManager.currentPosition.openedAt || 0).getTime();
          if (Date.now() - openTs > 12000) {
            this.flatPlatformCount = (this.flatPlatformCount || 0) + 1;
            if (this.flatPlatformCount >= 4) {
              this.flatPlatformCount = 0;
              const pos = riskManager.currentPosition;
              const exitPx = this.resolvePlatformExitPrice(pos, res.price);
              const effStop = this.userStopConfig.detectedPlatformStopPts || this.userStopConfig.defaultLossPts;
              this.log('POSICAO_ZERADA_PLATAFORMA', `Posição encerrada no Profit/Toro (Gain/Stop/Manual) confirmada pela boleta. Preço percebido ${res.price}; saída registrada em ${exitPx} (stop ${effStop} pts / gain ${this.userStopConfig.defaultGainPts} pts do usuário).`, 'SUCCESS');
              riskManager.closePosition(exitPx, 'Encerrado no Profit/Toro', true);
            }
          }
        } else {
          // Boleta recolhida/oculta sem confirmação explícita: após 8 leituras seguidas (>20s) sem nenhum sinal de posição aberta na tela, libera para não travar novas entradas
          this.flatPlatformCount = 0;
          const openTs = new Date(riskManager.currentPosition.openTime || riskManager.currentPosition.openedAt || 0).getTime();
          if (Date.now() - openTs > 20000) {
            this.unconfirmedFlatPlatformCount = (this.unconfirmedFlatPlatformCount || 0) + 1;
            if (this.unconfirmedFlatPlatformCount >= 8) {
              this.unconfirmedFlatPlatformCount = 0;
              const pos = riskManager.currentPosition;
              const exitPx = this.resolvePlatformExitPrice(pos, res.price);
              this.log('POSICAO_ZERADA_SEM_BOLETA', `Nenhum sinal de posição aberta na tela por 8 ciclos (boleta recolhida). Liberando posição ${pos.side} @ ${pos.entryPrice} (saída estimada ${exitPx}) para retomar entradas.`, 'WARNING');
              riskManager.closePosition(exitPx, 'Encerrado no Profit/Toro (boleta oculta)', true);
            }
          }
        }
      } else if (!riskManager.currentPosition) {
        this.flatPlatformCount = 0;
        if (platState.hasOpenPosition) {
          this.orphanPlatformCount = (this.orphanPlatformCount || 0) + 1;
          if (this.orphanPlatformCount === 3) {
            this.throttledLog('POSICAO_PLATAFORMA_AGUARDANDO', `Posição aberta detectada na boleta do ProfitPro (${this.ativo}) — aguardando zerar para liberar novas entradas sem travar o agente.`, 'WARNING');
          }
        } else {
          this.orphanPlatformCount = 0;
          // Auto-recuperação caso o circuit breaker tenha sido disparado apenas por divergência temporária de reconciliação
          if (safetyWatchdog.circuitBreakerTripped && safetyWatchdog.tripReason === 'POSITION_RECONCILIATION_DIVERGENCE') {
            safetyWatchdog.resetCircuitBreaker();
            this.log('CIRCUIT_BREAKER_RECUPERADO', 'Posição reconciliada (zerada no ProfitPro e internamente) — agente liberado automaticamente.', 'SUCCESS');
          }
        }
      }

      this.currentPrice = res.price;
      this.cumulativeDelta = res.cumulativeDelta || 0;
      this.aggressionRatio = res.aggressionRatio || 50.0;
      this.simulatedCandles = liveMarketFeed.getCandles(this.ativo);
      this.livePlatformIndicators = liveMarketFeed.getPlatformIndicators(this.ativo);
      return true;
    }

    // Modo REPLAY: série histórica isolada de qualquer envio à plataforma
    this.dataSource = 'HISTORICAL_REPLAY';
    if (this.fullRealCandles.length === 0) return false;
    this.replayCursor++;
    if (this.replayCursor >= this.fullRealCandles.length) {
      this.replayCursor = 150;
    }
    const nextRealCandle = this.fullRealCandles[this.replayCursor];
    if (!nextRealCandle) return false;
    this.currentPrice = nextRealCandle.close;
    this.cumulativeDelta = nextRealCandle.cumDelta || 0;
    this.aggressionRatio = nextRealCandle.volume > 0
      ? Math.max(10, Math.min(90, (nextRealCandle.buyerVolume / nextRealCandle.volume) * 100))
      : 50.0;
    this.simulatedCandles.push(nextRealCandle);
    if (this.simulatedCandles.length > 200) {
      this.simulatedCandles.shift();
    }
    return true;
  }

  /**
   * Verifica se está dentro da janela operacional do pregão B3:
   * Segunda a Sexta, 09:00 BRT (08:00 local) até 17:45 BRT (16:45 local).
   */
  checkTradingHours(now = new Date()) {
    const cfg = this.tradingHoursConfig || {
      timeZone: 'America/Sao_Paulo',
      startBrtMinutes: 9 * 60 + 10,
      endBrtMinutes: 17 * 60 + 45,
      startLabel: '09:10 BRT (08:10 local)',
      endLabel: '17:45 BRT (16:45 local)'
    };

    const brtParts = new Intl.DateTimeFormat('en-US', {
      timeZone: cfg.timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23'
    }).formatToParts(now);

    const partVal = (type) => {
      const p = brtParts.find(x => x.type === type);
      return p ? p.value : '';
    };
    const brtDate = `${partVal('year')}-${partVal('month')}-${partVal('day')}`;
    const weekday = partVal('weekday');
    const rawHour = parseInt(partVal('hour'), 10);
    const hour = rawHour === 24 ? 0 : (Number.isFinite(rawHour) ? rawHour : 0);
    const minute = parseInt(partVal('minute'), 10) || 0;
    const isWeekday = !['Sat', 'Sun'].includes(weekday);
    const totalMins = hour * 60 + minute;
    const isOpen = isWeekday && totalMins >= cfg.startBrtMinutes && totalMins < cfg.endBrtMinutes;

    const brtTime = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
    const localTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const message = isOpen
      ? `Pregão ativo (${brtTime} BRT | ${localTime} local).`
      : (!isWeekday
          ? `Fim de semana (${weekday} ${brtTime} BRT | ${localTime} local) — agente pausado até ${cfg.startLabel} do próximo pregão.`
          : `Fora do horário do pregão (${brtTime} BRT | ${localTime} local) — agente pausado entre ${cfg.endLabel} e ${cfg.startLabel}.`);

    return { isOpen, brtDate, brtTime, localTime, isWeekday, weekday, message };
  }

  /**
   * Executa a análise de 1 ciclo de mercado (LIVE/SIMULATION: feed atual | REPLAY: histórico isolado)
   */
  async executeTick() {
    if (this.executionInFlight) {
      return; // Mutex estrito: nunca executa ciclos sobrepostos enquanto ha envio de ordem em andamento
    }
    const cycleStartMs = Date.now();
    safetyWatchdog.heartbeat();

    if (this.isLiveData()) {
      const schedule = this.checkTradingHours();
      if (process.env.CONNECT_CHAT_MODE !== 'true' && environmentManager.getSelectedEnvironment() !== 'SIMULATION' && !schedule.isOpen) {
        if (!this.wasPausedBySchedule) {
          this.log('PAUSA_HORARIO_PREGAO', schedule.message, 'INFO');
          this.wasPausedBySchedule = true;
        }
        this.emit('waiting_observation', {
          reason: schedule.message,
          schedulePaused: true,
          brtTime: schedule.brtTime,
          localTime: schedule.localTime
        });
        return;
      }
      if (this.wasPausedBySchedule) {
        this.wasPausedBySchedule = false;
        this.log('RETOMADA_HORARIO_PREGAO', `Horário de pregão aberto (${this.tradingHoursConfig.startLabel}) — agente reativado automaticamente.`, 'SUCCESS');
      }
    }

    const hasMarketData = await this.acquireMarketData();
    if (this.isLiveData() && liveMarketFeed.lastLatencyMs > 0) {
      infrastructureResilience.recordLatency('feedPollMs', liveMarketFeed.lastLatencyMs);
    }

    // 1.5. MONITOR AUTÔNOMO DE AUTO-DIAGNÓSTICO E AUTO-CORREÇÃO (SELF-HEALING)
    const auditFixes = selfHealingMonitor.runAudit({
      engine: this,
      riskManager,
      candleSignalValidator,
      liveMarketFeed,
      mlInferenceBridge
    });
    for (const fx of auditFixes) {
      this.log('AUTO_CURA_SISTEMA', `[${fx.type}] ${fx.detail} -> ${fx.actionTaken}`, 'WARNING');
    }

    if (!hasMarketData) {
      this.emit('tick_processed', this.getState());
      return;
    }

    // Sanitização contínua de preço e indicadores (impede OCR fora de tick ou indicadores zerados)
    const pxHeal = selfHealingMonitor.sanitizeTickPrice(this.ativo, this.currentPrice);
    if (pxHeal.healed) {
      this.currentPrice = pxHeal.price;
    }
    if (this.livePlatformIndicators) {
      const indHeal = selfHealingMonitor.sanitizeIndicators(this.ativo, this.livePlatformIndicators, this.currentPrice);
      if (indHeal.healedFields.length > 0) {
        this.livePlatformIndicators = { ...this.livePlatformIndicators, ...indHeal.indicators };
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

    // 3.9. AUTO-RECONCILIAÇÃO DE POSIÇÃO ABERTA NA PLATAFORMA:
    // Se enviamos ordem recentemente (<= 90s) e o ProfitPro confirmou posição aberta, mas o roteador não tinha
    // confirmado no 1º segundo (riskManager.currentPosition === null), adota a posição imediatamente para que
    // o ActivePositionExitManager (Stop Gain Móvel +2.5/+3/+4 pts + Early Loss Cut + Meta Diária) monitore tick a tick!
    if (!riskManager.currentPosition && this.isLiveData() && this.lastPlatformHasOpenPosition) {
      const lastDisp = this.lastDispatchedOrderByAsset && this.lastDispatchedOrderByAsset[this.ativo];
      if (lastDisp && (Date.now() - lastDisp.at) <= 90000) {
        riskManager.currentPosition = {
          ativo: this.ativo,
          side: lastDisp.side,
          entryPrice: lastDisp.price || this.currentPrice,
          contracts: Math.max(1, Number(this.contracts || 1)),
          stopLoss: lastDisp.stopLoss || null,
          takeProfit: lastDisp.takeProfit || null,
          openTime: new Date(lastDisp.at).toISOString(),
          openedAt: new Date(lastDisp.at).toISOString(),
          adoptedFromPlatform: true
        };
        this.log('POSICAO_ADOTADA_PLATAFORMA', `[${this.ativo}] Posição ${lastDisp.side} @ ${riskManager.currentPosition.entryPrice} adotada automaticamente do ProfitPro — Gestão Inteligente de Saída ATIVADA!`, 'SUCCESS');
      }
    }

    // 4. REGRA ESTRITA POR ATIVO: VERIFICAÇÃO SE JÁ HÁ POSIÇÃO ABERTA NO ATIVO ATUAL (WIN e WDO INDEPENDENTES)
    // GAIN / TRAILING STOP: 100% sob controle do usuário no ProfitPro (OCO) — o agente NUNCA encerra posição positiva!
    // STOP LOSS ANTECIPADO (earlyLossOnly=true): se o trade ficar negativo (-2.0 / -2.5 / -3.5 pts) com fluxo contra,
    // encerra via ALT+Z antes de tomar o stop cheio de -5.0 pts!
    if (riskManager.currentPosition && riskManager.currentPosition.ativo === this.ativo) {
      riskManager.updatePosition(this.currentPrice, {
        aggressionRatio: this.aggressionRatio
      });
      const pos = riskManager.currentPosition;
      if (!pos) return;
      const curPts = pos.side === 'BUY' ? (this.currentPrice - pos.entryPrice) : (pos.entryPrice - this.currentPrice);
      const piExit = this.livePlatformIndicators || {};
      const effIndExit = this.lastEffectiveIndicators || piExit;
      const activeQty = Math.max(1, Number(pos.contracts || this.contracts || 1));
      const snapDayPnlText = String((liveMarketFeed.lastValidSnapshot && liveMarketFeed.lastValidSnapshot.platformState && liveMarketFeed.lastValidSnapshot.platformState.dayPnlText) || '');
      const parsedDayMatch = snapDayPnlText.match(/(-?\s*[0-9\.]+,[0-9]{2})/);
      const platformDayBRL = parsedDayMatch ? Number(parsedDayMatch[1].replace(/\s+/g, '').replace(/\./g, '').replace(',', '.')) : null;
      const realizedDayBRL = Number.isFinite(platformDayBRL) ? platformDayBRL : Number(riskManager.dailyPnl || 0);

      const exitEval = this.activeExitManager.evaluate({
        pos,
        currentPrice: this.currentPrice,
        indicators: effIndExit,
        bookMapFlow: piExit.bookMapFlow || null,
        powerMeterPixel: piExit.powerMeterPixel || null,
        domStructure: piExit.domStructure || null,
        realizedDayBRL,
        contracts: activeQty,
        earlyLossOnly: true
      });

      if (exitEval.action === 'EXIT' && !this.exitInFlight) {
        const envVal = environmentManager.validate(liveMarketFeed.lastValidSnapshot || liveMarketFeed.lastSnapshot);
        const simOk = Boolean(envVal && envVal.canExecute && (envVal.detectedEnvironment || envVal.detected) === 'SIMULATION');
        if (simOk) {
          this.exitInFlight = true;
          this.activeExitManager.exitCooldownUntil = Date.now() + 8000;
          try {
            this.log('SAIDA_INTELIGENTE_ACIONADA', `[${pos.ativo}] ${exitEval.exitType}: ${exitEval.reason}`, 'WARNING');
            const zRes = await win32Bridge.smartExitPosition(exitEval.reason, pos.ativo, true);
            const execOk = Boolean(zRes && !zRes.blocked && (zRes.result ? zRes.result.success !== false : zRes.success !== false));
            if (execOk) {
              this.activeExitManager.resetPosition(pos);
              riskManager.closePosition(this.currentPrice, exitEval.exitType);
              this.lastPlatformHasOpenPosition = false;
              if (this.platformOpenByAsset && this.platformOpenByAsset[pos.ativo]) {
                this.platformOpenByAsset[pos.ativo] = { open: false, flatTicks: 3, since: Date.now() };
              }
            }
          } catch (err) {
            this.log('SAIDA_INTELIGENTE_ERRO', `Falha ao acionar Early Loss Cut: ${err.message}`, 'ERROR');
          } finally {
            this.exitInFlight = false;
          }
          this.emit('tick_processed', this.getState());
          return;
        }
      }

      this.throttledLog('ACOMPANHAMENTO_POSICAO', `Posição ${pos.ativo} ${pos.side} @ ${pos.entryPrice} | Atual: ${this.currentPrice} (${curPts >= 0 ? '+' : ''}${curPts.toFixed(1)} pts) | Gain: OCO usuário | Stop Antecipado (-2/-2.5/-3.5 pts): ATIVO.`, 'INFO');
      this.emit('tick_processed', this.getState());
      return;
    }
    const curAssetLock = this.platformOpenByAsset && this.platformOpenByAsset[this.ativo];
    const isCurAssetLocked = Boolean(curAssetLock && curAssetLock.open);
    if (this.isLiveData() && (this.lastPlatformHasOpenPosition || isCurAssetLocked)) {
      const blockReason = isCurAssetLocked
        ? `Já existe ordem/posição aberta no ProfitPro em ${this.ativo} (aguardando 3 confirmações zeradas) — apenas 1 ordem por vez em ${this.ativo}.`
        : (this.lastPlatformHasOpenPosition
            ? `Já existe ordem/posição aberta no ProfitPro em ${this.ativo} — apenas 1 ordem por vez no mesmo ativo.`
            : `Apenas 1 ordem por vez em ${this.ativo}: aguardando confirmação explícita de boleta zerada no ProfitPro.`);
      this.throttledLog('BLOQUEIO_POSICAO_ABERTA_PLATAFORMA', blockReason, 'WARNING');
      this.emit('waiting_observation', {
        reason: blockReason
      });
      return;
    }
    const lastDispatchCurAsset = (this.lastOrderDispatchByAsset && this.lastOrderDispatchByAsset[this.ativo]) || 0;
    if (this.isLiveData() && lastDispatchCurAsset && (Date.now() - lastDispatchCurAsset) < 60000) {
      const rem = Math.ceil((60000 - (Date.now() - lastDispatchCurAsset)) / 1000);
      this.throttledLog('BLOQUEIO_ANTI_DUPLICIDADE', `Aguardando ${rem}s após último disparo em ${this.ativo} para evitar ordem duplicada.`, 'WARNING');
      this.emit('waiting_observation', { reason: `TRAVA ANTI-DUPLICIDADE (${this.ativo}): aguardando ${rem}s após envio anterior.` });
      return;
    }

    // 4.1. TRAVA DE STOP GAIN (+R$90/contrato) E STOP LOSS (-R$120/contrato) DIÁRIOS
    const dailyContracts = Math.max(1, Number(this.contracts || 1));
    const dailyGainCapBRL = Number((90.0 * dailyContracts).toFixed(2));
    const dailyLossCapBRL = Number((-120.0 * dailyContracts).toFixed(2));
    const snapDayTxt = String((liveMarketFeed.lastValidSnapshot && liveMarketFeed.lastValidSnapshot.platformState && liveMarketFeed.lastValidSnapshot.platformState.dayPnlText) || '');
    const mDay = snapDayTxt.match(/(-?\s*[0-9\.]+,[0-9]{2})/);
    const platDayBRL = mDay ? Number(mDay[1].replace(/\s+/g, '').replace(/\./g, '').replace(',', '.')) : null;
    const curDayBRL = Number.isFinite(platDayBRL) ? platDayBRL : Number(riskManager.dailyPnl || 0);
    if (curDayBRL >= dailyGainCapBRL) {
      this.throttledLog('META_GAIN_DIARIO_ATINGIDA', `STOP GAIN DIÁRIO ATINGIDO (${dailyContracts}c): R$ ${curDayBRL.toFixed(2)} >= +R$ ${dailyGainCapBRL.toFixed(2)} — novas entradas pausadas no dia.`, 'SUCCESS');
      this.emit('waiting_observation', { reason: `STOP GAIN DIÁRIO ATINGIDO: R$ ${curDayBRL.toFixed(2)} (meta +R$ ${dailyGainCapBRL.toFixed(2)} p/ ${dailyContracts}c).` });
      return;
    }
    if (curDayBRL <= dailyLossCapBRL) {
      this.throttledLog('STOP_LOSS_DIARIO_ATINGIDO', `STOP LOSS DIÁRIO ATINGIDO (${dailyContracts}c): R$ ${curDayBRL.toFixed(2)} <= R$ ${dailyLossCapBRL.toFixed(2)} — novas entradas bloqueadas no dia.`, 'WARNING');
      this.emit('waiting_observation', { reason: `STOP LOSS DIÁRIO ATINGIDO: R$ ${curDayBRL.toFixed(2)} (limite R$ ${dailyLossCapBRL.toFixed(2)} p/ ${dailyContracts}c).` });
      return;
    }

    // 4.2. REGRA ESTRITA DE COOLDOWN DE 120 SEGUNDOS ENTRE OPERAÇÕES
    if (riskManager.isCooldownActive()) {
      const remainingSec = Math.ceil(riskManager.getCooldownRemainingMs() / 1000);
      this.emit('waiting_observation', {
        reason: `COOLDOWN OBRIGATÓRIO (120 SEGUNDOS): Intervalo de segurança anti-aleatório (${remainingSec}s restantes).`,
        cooldownRemainingSeconds: remainingSec
      });
      return;
    }

    // 4.3. SNIPER DE PONTO ÓTIMO (tick a tick: executa assim que o preço recua até o ponto ótimo armado + re-validação EMA21/Fluxo!)
    const piSniper = this.livePlatformIndicators || {};
    const sniperTick = this.optimalEntryFinder.checkPendingTick({
      ativo: this.ativo,
      currentPrice: this.currentPrice,
      indicators: this.lastEffectiveIndicators || piSniper,
      bookMapFlow: piSniper.bookMapFlow || null,
      powerMeterPixel: piSniper.powerMeterPixel || null,
      domStructure: piSniper.domStructure || null
    });
    if (sniperTick.status === 'EXPIRED' || sniperTick.status === 'INVALIDATED') {
      this.log('SNIPER_PONTO_OTIMO_CANCELADO', `[${this.ativo}] ${sniperTick.reason}`, 'INFO');
    } else if (sniperTick.status === 'WAITING') {
      this.throttledLog('SNIPER_PONTO_OTIMO_AGUARDANDO', `[${this.ativo}] ${sniperTick.reason}`, 'INFO');
    } else if (sniperTick.status === 'TRIGGER_NOW' && sniperTick.pending && sniperTick.pending.signalPayload) {
      const sp = sniperTick.pending.signalPayload;
      this.log('SNIPER_PONTO_OTIMO_DISPARADO', `[${this.ativo}] ${sniperTick.reason}`, 'SUCCESS');
      this.executionInFlight = true;
      try {
        const stopDistSn = sp.stopDist || (this.ativo === 'WDO' ? 6.0 : 300);
        const gainDistSn = sp.gainDist || (this.ativo === 'WDO' ? 10.0 : 450);
        const sigSn = {
          ...sp.sig,
          price: this.currentPrice,
          entryPrice: this.currentPrice,
          stopLoss: sp.side === 'BUY' ? Number((this.currentPrice - stopDistSn).toFixed(2)) : Number((this.currentPrice + stopDistSn).toFixed(2)),
          takeProfit: sp.side === 'BUY' ? Number((this.currentPrice + gainDistSn).toFixed(2)) : Number((this.currentPrice - gainDistSn).toFixed(2))
        };
        const resSn = await strategyManager.executeSignal(sigSn, environmentManager.getApprovedContracts(), {
          dataSource: this.dataSource,
          router: executionRouter
        });
        if (resSn && ((resSn.execution && resSn.execution.dispatched) || /aguardando confirma/i.test(resSn.reason || ''))) {
          if (sp.bucketKey) candleSignalValidator.markExecuted(sp.bucketKey);
          candleSignalValidator.appendActionLog({
            type: 'ORDER_DISPATCHED',
            ativo: this.ativo,
            timeframe: sp.tfLabel || '5M',
            side: sp.side,
            price: this.currentPrice,
            stopLoss: sigSn.stopLoss,
            takeProfit: sigSn.takeProfit,
            probabilityPct: sp.finalProb || 80,
            confidenceLevel: sp.finalConf || 'ALTA',
            source: 'SNIPER_PONTO_OTIMO',
            patternKey: sp.patternKey || this.lastCandlePatternKey
          });
          this.lastOrderDispatchAt = Date.now();
          if (!this.lastOrderDispatchByAsset) this.lastOrderDispatchByAsset = {};
          this.lastOrderDispatchByAsset[this.ativo] = this.lastOrderDispatchAt;
          if (!this.lastQuantEntryBySide) this.lastQuantEntryBySide = {};
          this.lastQuantEntryBySide[`${this.ativo}_${sp.side}`] = { price: this.currentPrice, at: this.lastOrderDispatchAt };
          if (Number.isFinite(this.lastActiveMarketHour)) {
            if (!this.hourlyTradesByAsset) this.hourlyTradesByAsset = {};
            if (!this.hourlyTradesByAsset[this.ativo]) this.hourlyTradesByAsset[this.ativo] = { lastHour: this.lastActiveMarketHour, counts: {} };
            const hk = String(this.lastActiveMarketHour).padStart(2, '0');
            this.hourlyTradesByAsset[this.ativo].counts[hk] = (this.hourlyTradesByAsset[this.ativo].counts[hk] || 0) + 1;
            riskManager._saveDailyState();
          }
          if (!this.lastDispatchedOrderByAsset) this.lastDispatchedOrderByAsset = {};
          this.lastDispatchedOrderByAsset[this.ativo] = { side: sp.side, price: this.currentPrice, stopLoss: sigSn.stopLoss, takeProfit: sigSn.takeProfit, at: this.lastOrderDispatchAt };
          if (this.platformOpenByAsset) {
            this.platformOpenByAsset[this.ativo] = { open: true, flatStreak: 0 };
          }
        }
      } catch (err) {
        this.log('SNIPER_ERRO_EXECUCAO', `Falha no disparo do Sniper: ${err.message}`, 'ERROR');
      } finally {
        this.executionInFlight = false;
      }
      this.emit('tick_processed', this.getState());
      return;
    }

    const liveSnap = liveMarketFeed.lastValidSnapshot;
    const platformClock = (this.isLiveData() && liveSnap && liveSnap.platformState && liveSnap.platformState.replayClock)
      ? liveSnap.platformState.replayClock
      : null;

    // MODO CONNECT CHAT (somente quando CONNECT_CHAT_MODE=true explicitamente)
    if (process.env.CONNECT_CHAT_MODE === 'true') {
      const snapForChat = liveSnap || liveMarketFeed.lastSnapshot;
      const ocrText = (snapForChat && (snapForChat.connectChatText || snapForChat.rawText || snapForChat.rawOcrText || snapForChat.ocrText || (snapForChat.platformState && snapForChat.platformState.rawText))) || '';
      const signal = connectChatWatcher.parseSignal(ocrText);
      if (signal && (signal.action === 'BUY' || signal.action === 'SELL' || signal.action === 'EXECUTE')) {
        this.log('CONNECT_CHAT_SINAL', signal.reason, 'SUCCESS');
        try {
          const clickRes = await win32Bridge.clickConnectVisualizarAndExecute();
          if (clickRes && clickRes.success) {
            connectChatWatcher.markExecuted(signal.key);
            this.log('CONNECT_CHAT_EXECUTADO', `Ordem executada via Visualizar -> ${clickRes.clicked} (${signal.reason})`, 'SUCCESS');
          } else {
            this.log('CONNECT_CHAT_ERRO', `Visualizar não clicado (${clickRes && clickRes.error}) para ${signal.reason} — tentará novamente`, 'WARNING');
          }
        } catch (err) {
          this.log('CONNECT_CHAT_ERRO', `Falha ao executar sinal Connect: ${err.message}`, 'ERROR');
        }
      } else if (signal && signal.action === 'CLOSE') {
        this.log('CONNECT_CHAT_ENCERRAMENTO', signal.reason, 'INFO');
      } else {
        this.throttledLog('CONNECT_CHAT_AGUARDANDO', 'Monitorando chat Connect (Toro Trader) para novos sinais WIN dos analistas...', 'INFO');
      }
      return;
    }

    // Atualização automática em background do Macro, Cotações Globais e Notícias da Internet (a cada 3 min)
    if (!this.lastMacroRefreshAt || (Date.now() - this.lastMacroRefreshAt) >= 180000) {
      this.lastMacroRefreshAt = Date.now();
      macroRadar.fetchLiveExternalFeeds().catch(() => {});
    }

    // MODO AGENTE TRADER DE IA COMPLETO (CHATGPT): ANALISA MACRO + NOTÍCIAS DA INTERNET + COTAÇÕES GLOBAIS + TODOS OS INDICADORES
    // A CADA FECHAMENTO DE CANDLE DE QUALQUER TIMEFRAME (1M, 2M, 5M, 10M, 15M, 30M, 60M, RENKO) + CANDLE COLORIDO
    if (this.isLiveData() && liveSnap && liveSnap.candleColorSignal && process.env.CANDLE_COLOR_SIGNAL_MODE !== 'false') {
      const cSig = liveSnap.candleColorSignal;
      const isColored = (cSig.color === 'GREEN' || cSig.color === 'RED');
      const candleInfo = this.detectActiveTimeframeAndCandleClose(liveSnap, platformClock, 'entry');
      const isNewCandleClose = candleInfo.isNewCandleClose;
      const tfLabel = candleInfo.timeframeLabel;
      const candleKey = candleInfo.candleKey;
      const coloredKey = isColored ? `${candleKey}_${cSig.color}` : null;
      const isNewColoredSignal = Boolean(coloredKey && this.lastAnalyzedColoredKey !== coloredKey);

      if (isNewColoredSignal || isNewCandleClose) {
        if (isNewColoredSignal) this.lastAnalyzedColoredKey = coloredKey;
        const check = isColored
          ? candleSignalValidator.validate({
              ativo: this.ativo,
              candleColorSignal: cSig,
              currentPrice: this.currentPrice,
              platformIndicators: this.livePlatformIndicators || {},
              cumulativeDelta: this.cumulativeDelta,
              aggressionRatio: this.aggressionRatio
            })
          : {
              approved: false,
              side: 'NONE',
              probabilityPct: 0,
              confidenceLevel: 'BAIXA',
              status: `FECHAMENTO_CANDLE_${tfLabel}`,
              bucketKey: `${candleKey}_CLOSE`,
              patternKey: `${this.ativo}_${tfLabel}_CANDLE_CLOSE`,
              reasons: [`Fechamento de candle ${tfLabel} (${candleKey}) — enviando Macro + Notícias da Internet + Todos os Indicadores ao ChatGPT.`]
            };

        if (check.status === 'CANDLE_JA_EXECUTADO') {
          this.emit('tick_processed', this.getState());
          return;
        }
        // Só aplica veto local se a OpenAI não estiver configurada; com OpenAI ativa, a IA decide usando as lições
        if (!openaiTraderAdvisor.isConfigured() && check.status === 'VETO_APRENDIZADO_POS_ERRO') {
          this.throttledLog('CANDLE_COLORIDO_BLOQUEADO', `[${this.ativo}] ${check.status}: ${check.reasons[0]}`, 'WARNING');
          this.emit('tick_processed', this.getState());
          return;
        }

        // Consulta real ao ChatGPT (OpenAI API + Vision High-Detail) integrando MACRO + NOTÍCIAS DA INTERNET + INDICADORES
        let finalApproved = check.approved;
        let finalSide = check.side;
        let finalProb = check.probabilityPct;
        let finalConf = check.confidenceLevel;
        let finalReason = check.reasons[0];
        let gptMeta = null;

        // Atualiza fluxo real (Cumulative Delta + inclinação recente + Agressão) para ambos os modos (OpenAI ou Motor Quantitativo Local)
        const piLive = this.livePlatformIndicators || {};
        const realCumDelta = (piLive.cumulativeDeltaNumeric != null && Number.isFinite(Number(piLive.cumulativeDeltaNumeric)) && Number(piLive.cumulativeDeltaNumeric) !== 0)
          ? Number(piLive.cumulativeDeltaNumeric)
          : (this.cumulativeDelta || 0);
        if (!this.cumDeltaHistoryByAsset) this.cumDeltaHistoryByAsset = {};
        if (!Array.isArray(this.cumDeltaHistoryByAsset[this.ativo])) this.cumDeltaHistoryByAsset[this.ativo] = [];
        const dHist = this.cumDeltaHistoryByAsset[this.ativo];
        if (realCumDelta !== 0) {
          dHist.push({ ts: Date.now(), val: realCumDelta });
          if (dHist.length > 20) dHist.shift();
        }
        const deltaRef = dHist.length >= 4 ? dHist[Math.max(0, dHist.length - 5)].val : (dHist.length >= 2 ? dHist[0].val : realCumDelta);
        const recentDeltaChange = Number((realCumDelta - deltaRef).toFixed(0));
        const deltaDerivedAggr = recentDeltaChange >= 150 ? 62 : (recentDeltaChange <= -150 ? 38 : 50);
        const pmPixelAggr = (piLive.powerMeterPixel && piLive.powerMeterPixel.available && Number(piLive.powerMeterPixel.aggrBuyPct) > 0)
          ? Number(piLive.powerMeterPixel.aggrBuyPct)
          : 0;
        const realAggression = pmPixelAggr > 0
          ? pmPixelAggr
          : (Number(piLive.powerMeterBuyPct) > 0 ? Number(piLive.powerMeterBuyPct) : deltaDerivedAggr);
        this.cumulativeDelta = realCumDelta;
        this.aggressionRatio = realAggression;
        const liveCandleObj = (liveSnap && ((liveSnap.marketData && liveSnap.marketData.candle) || liveSnap.candle || liveSnap.candleData)) || {};

        let usedLocalQuant = false;
        if (openaiTraderAdvisor.isConfigured()) {
          const triggerReason = isNewCandleClose
            ? `FECHAMENTO_CANDLE_${tfLabel}`
            : `CANDLE_COLORIDO_${cSig.color}_${tfLabel}`;
          const isReplayMode = Boolean(liveSnap && liveSnap.platformState && liveSnap.platformState.isReplay);
          const gptRes = await openaiTraderAdvisor.analyzeSignal({
            ativo: this.ativo,
            timeframe: tfLabel,
            triggerReason,
            isReplay: isReplayMode,
            candleColorSignal: cSig,
            candleData: liveCandleObj,
            currentPrice: this.currentPrice,
            platformIndicators: piLive,
            cumulativeDelta: realCumDelta,
            recentDeltaChange,
            aggressionRatio: realAggression,
            macroReport,
            recentLessons: (candleSignalValidator.learning && candleSignalValidator.learning.recentLessons) || []
          });
          if (gptRes.ok) {
            gptMeta = gptRes;
            finalApproved = gptRes.approved;
            finalSide = gptRes.approved ? gptRes.decision : (check.side || 'WAIT');
            finalProb = gptRes.probabilityPct;
            finalConf = gptRes.confidence;
            finalReason = `[IA ${gptRes.model} | ${tfLabel} | ${gptRes.usage.total_tokens} tokens] ${gptRes.reasoning} | Macro: ${gptRes.macroAnalysis} | Notícias: ${gptRes.newsAnalysis}`;
            candleSignalValidator.appendActionLog({
              type: gptRes.approved ? 'CHATGPT_APPROVED' : 'CHATGPT_WAIT',
              trigger: triggerReason,
              timeframe: tfLabel,
              candleKey,
              ativo: this.ativo,
              price: this.currentPrice,
              candleColor: cSig.color,
              decision: gptRes.decision,
              probabilityPct: gptRes.probabilityPct,
              confidence: gptRes.confidence,
              stopPts: gptRes.stopPts,
              targetPts: gptRes.targetPts,
              macroAnalysis: gptRes.macroAnalysis,
              newsAnalysis: gptRes.newsAnalysis,
              structureAnalysis: gptRes.structureAnalysis,
              flowAnalysis: gptRes.flowAnalysis,
              riskAssessment: gptRes.riskAssessment,
              reasoning: gptRes.reasoning,
              model: gptRes.model,
              tokens: gptRes.usage.total_tokens,
              totalTokensSession: gptRes.totalTokensUsed
            });
          } else if (gptRes.error !== 'OPENAI_COOLDOWN' && gptRes.error !== 'OPENAI_REQUEST_IN_FLIGHT') {
            this.throttledLog('CHATGPT_ERRO', `Falha na API OpenAI (${gptRes.error}) — ativando Motor Quantitativo/ML Local.`, 'WARNING');
            usedLocalQuant = true;
          } else {
            this.emit('tick_processed', this.getState());
            return;
          }
        } else {
          usedLocalQuant = true;
        }

        // MOTOR QUANTITATIVO + ML + PADRÕES LOCAL (100% GRATUITO / OFFLINE — PatternLearningAI + MultiAgentDecisionOrchestrator + ExperienceDB + OrderFlowAI + RiskEngine)
        if (usedLocalQuant) {
          const wallBrtHour = Number(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hour12: false }));
          const chartClockMatch = String(platformClock || '').match(/^(\d{2}):(\d{2})/);
          const chartHour = chartClockMatch ? Number(chartClockMatch[1]) : wallBrtHour;
          // Detecta Replay automaticamente mesmo se o banner "Replay" não foi lido pelo OCR (relógio do gráfico difere > 1h do relógio BRT atual)
          const clockDiffHours = Math.abs(chartHour - wallBrtHour);
          const isReplayChart = Boolean(
            (liveSnap && liveSnap.platformState && liveSnap.platformState.isReplay) ||
            (chartClockMatch && clockDiffHours >= 1)
          );
          const brtHour = isReplayChart ? chartHour : wallBrtHour;
          const rawLiveCandles = liveMarketFeed.getCandles(this.ativo) || [];
          // Filtra apenas candles da sessão contínua atual (descarta candles antigos de Replay em outra faixa de preço)
          const maxJump = this.ativo === 'WDO' ? 35 : 1500;
          let sessionStartIdx = 0;
          for (let i = rawLiveCandles.length - 1; i > 0; i--) {
            const cA = Number(rawLiveCandles[i].close || 0);
            const cB = Number(rawLiveCandles[i - 1].close || 0);
            if (cA > 0 && cB > 0 && Math.abs(cA - cB) > maxJump) {
              sessionStartIdx = i;
              break;
            }
          }
          const liveCandles = rawLiveCandles.slice(sessionStartIdx).filter(c => {
            const cl = Number(c.close || 0);
            return cl > 0 && (!(this.currentPrice > 0) || Math.abs(cl - this.currentPrice) <= (this.ativo === 'WDO' ? 60 : 2500));
          });
          const closes = liveCandles.map(c => Number(c.close)).filter(v => Number.isFinite(v) && v > 0);
          if (this.currentPrice > 0 && (closes.length === 0 || closes[closes.length - 1] !== this.currentPrice)) {
            closes.push(this.currentPrice);
          }
          const calcEma9 = closes.length >= 9 ? technicalMatrix.calculateEMA(closes, 9) : 0;
          const calcEma21 = closes.length >= 21 ? technicalMatrix.calculateEMA(closes, 21) : 0;
          const calcEma200 = closes.length >= 50 ? technicalMatrix.calculateEMA(closes, Math.min(200, closes.length)) : 0;
          const calcRsi = closes.length >= 10 ? technicalMatrix.calculateRSI(closes, 9) : 50;

          // Cache resiliente de 60s para todos os indicadores OCR (impede que 1 tick piscando zero quebre Regime, Fluxo ou Travas!)
          if (!this.lastValidIndByAsset) this.lastValidIndByAsset = {};
          const indCache = this.lastValidIndByAsset[this.ativo] || {};
          const nowCacheMs = Date.now();
          const pickCached = (key, rawVal, fallbackVal = 0, ttlMs = 60000) => {
            const v = Number(rawVal);
            if (Number.isFinite(v) && v > 0) {
              indCache[key] = { v, at: nowCacheMs };
              return v;
            }
            if (indCache[key] && (nowCacheMs - indCache[key].at) <= ttlMs) {
              return indCache[key].v;
            }
            return Number(fallbackVal || 0);
          };
          const effVwap = pickCached('vwap', Number(piLive.vwapDaily || piLive.vwap || 0), 0, 120000);
          const effEma9 = pickCached('ema9', piLive.ema9, calcEma9, 60000);
          const effEma21 = pickCached('ema21', piLive.ema21, calcEma21, 60000);
          const effEma200 = pickCached('ema200', piLive.ema200, calcEma200, 120000);
          const effRsi = pickCached('rsi', piLive.rsi, calcRsi, 60000);
          const effAdx = pickCached('adx', piLive.adx, 15, 60000);
          const effDiPlus = pickCached('diPlus', piLive.diPlus, 0, 60000);
          const effDiMinus = pickCached('diMinus', piLive.diMinus, 0, 60000);
          this.lastValidIndByAsset[this.ativo] = indCache;
          this.lastEffectiveIndicators = { vwapDaily: effVwap, vwap: effVwap, ema9: effEma9, ema21: effEma21, ema200: effEma200, rsi: effRsi, adx: effAdx, diPlus: effDiPlus, diMinus: effDiMinus };

          // ATR real de curto prazo calculado pelos últimos 14 candles (não a largura total da banda Frasson ATR!)
          const recentRanges = liveCandles.slice(-14)
            .map(c => Number(c.high || 0) - Number(c.low || 0))
            .filter(r => Number.isFinite(r) && r > 0 && r < (this.ativo === 'WDO' ? 20 : 800));
          const avgCandleRange = recentRanges.length >= 3
            ? (recentRanges.reduce((a, b) => a + b, 0) / recentRanges.length)
            : (this.ativo === 'WDO' ? 4.0 : 120);
          const atrEst = this.ativo === 'WDO'
            ? Number(Math.max(2.0, Math.min(6.0, avgCandleRange)).toFixed(2))
            : Number(Math.max(60, Math.min(220, avgCandleRange)).toFixed(0));
          const macroBiasVal = (!isReplayChart && macroReport)
            ? Number(this.ativo === 'WDO' ? (macroReport.wdoBias || 0) : (macroReport.winBias || 0))
            : 0;
          // Inferência REAL de Machine Learning (Ensemble LightGBM + XGBoost + CatBoost treinado em 40 mil candles B3)
          const preZones = this.multiAgentOrchestrator.zoneEngine.analyzeZones({
            ativo: this.ativo,
            candles: liveCandles,
            currentPrice: this.currentPrice,
            atr: atrEst
          });
          const prePattern = this.multiAgentOrchestrator.patternAI.detect({
            ativo: this.ativo,
            candles: liveCandles,
            currentPrice: this.currentPrice,
            vwap: effVwap,
            ema9: effEma9,
            ema21: effEma21,
            atr: atrEst
          });
          const mlFeats = mlInferenceBridge.buildFeatureVector({
            ativo: this.ativo,
            price: this.currentPrice,
            indicators: {
              vwap: effVwap,
              ema9: effEma9,
              ema21: effEma21,
              ema200: effEma200,
              atr: atrEst,
              adx: effAdx,
              diPlus: effDiPlus,
              diMinus: effDiMinus,
              rsi: effRsi
            },
            orderflow: { aggressionBuyPct: realAggression, recentDeltaChange },
            candles: liveCandles,
            zoneReport: preZones,
            patternRes: prePattern,
            hourBrt: Number.isFinite(brtHour) ? brtHour : 10
          });
          const mlPrediction = await mlInferenceBridge.predict({ ativo: this.ativo, features: mlFeats }, 1200);

          // Extrai OHLC real do candle atual (com fallback para o último candle formado de liveCandles; nunca inventa 0 quando ausente)
          const lastFormedCandle = liveCandles.length > 0 ? liveCandles[liveCandles.length - 1] : null;
          const refCandle = (Number(liveCandleObj.high) > Number(liveCandleObj.low) && Number(liveCandleObj.open) > 0)
            ? liveCandleObj
            : (lastFormedCandle && Number(lastFormedCandle.high) > Number(lastFormedCandle.low) && Number(lastFormedCandle.open) > 0
                ? lastFormedCandle
                : null);
          const realPriceChangePts = refCandle
            ? Number((Number(refCandle.close) - Number(refCandle.open)).toFixed(2))
            : null;
          const realUpperWickPts = refCandle
            ? Number(Math.max(0, Number(refCandle.high) - Math.max(Number(refCandle.close), Number(refCandle.open))).toFixed(2))
            : null;
          const realLowerWickPts = refCandle
            ? Number(Math.max(0, Math.min(Number(refCandle.close), Number(refCandle.open)) - Number(refCandle.low)).toFixed(2))
            : null;

          // Contexto Multitemporal Real (15M e 60M): utiliza ESTRITAMENTE candles FECHADOS (exclui barra atual em formação!)
          const buildTfContext = (barsList, bucketMinutes) => {
            if (!Array.isArray(barsList) || barsList.length < 6) {
              return { available: false, trend: 'NEUTRO', barCount: 0, closedOnly: true, reason: 'INSUFFICIENT_HISTORY' };
            }
            const bucketMs = bucketMinutes * 60 * 1000;
            const validDated = barsList
              .map(c => ({
                ts: Number(c.timestamp || c.ts || 0),
                open: Number(c.open || c.close || 0),
                high: Number(c.high || c.close || 0),
                low: Number(c.low || c.close || 0),
                close: Number(c.close || 0)
              }))
              .filter(c => c.ts > 0 && c.close > 0)
              .sort((a, b) => a.ts - b.ts);

            if (validDated.length < 6) {
              return { available: false, trend: 'NEUTRO', barCount: 0, closedOnly: true, reason: 'NO_VALID_TIMESTAMPS' };
            }
            const latestTs = validDated[validDated.length - 1].ts;
            const currentOpenBucket = Math.floor(latestTs / bucketMs) * bucketMs;
            const mapTf = new Map();
            for (const c of validDated) {
              const key = Math.floor(c.ts / bucketMs) * bucketMs;
              // NUNCA inclui o candle aberto/em formação na decisão multitemporal
              if (key >= currentOpenBucket) continue;
              const prev = mapTf.get(key);
              if (!prev) {
                mapTf.set(key, { timestamp: key, open: c.open, high: c.high, low: c.low, close: c.close });
              } else {
                prev.high = Math.max(prev.high, c.high);
                prev.low = Math.min(prev.low, c.low);
                prev.close = c.close;
              }
            }
            const agg = Array.from(mapTf.values()).sort((a, b) => a.timestamp - b.timestamp);
            // Para 60M no início do pregão (2 barras fechadas já permitem tendência estrutural básica sem inventar candles)
            const minBarsReq = bucketMinutes >= 60 ? 2 : 3;
            if (agg.length < minBarsReq) {
              return { available: false, trend: 'NEUTRO', barCount: agg.length, closedOnly: true, reason: 'INSUFFICIENT_CLOSED_BARS' };
            }
            const closesTf = agg.map(x => x.close);
            const eFast = technicalMatrix.calculateEMA(closesTf, Math.min(5, closesTf.length));
            const eSlow = technicalMatrix.calculateEMA(closesTf, Math.min(12, closesTf.length));
            const lastTf = agg[agg.length - 1];
            const minSepTf = this.ativo === 'WDO' ? 0.8 : 30;
            let trend = 'NEUTRO';
            if (lastTf.close > eFast && eFast >= eSlow + minSepTf) trend = 'ALTA';
            else if (lastTf.close < eFast && eFast <= eSlow - minSepTf) trend = 'BAIXA';
            else if (lastTf.close > eSlow + minSepTf) trend = 'ALTA';
            else if (lastTf.close < eSlow - minSepTf) trend = 'BAIXA';
            return {
              available: true,
              trend,
              barCount: agg.length,
              closedOnly: true,
              lastClosedTimestamp: lastTf.timestamp,
              lastClose: lastTf.close,
              emaFast: Number(eFast.toFixed(2)),
              emaSlow: Number(eSlow.toFixed(2))
            };
          };
          const mtf15m = buildTfContext(liveCandles, 15);
          const mtf60m = buildTfContext(liveCandles, 60);

          // SEM SUPER DOM: opera 100% pelos indicadores do gráfico + Padrões Price Action + Regiões Críticas + Mapa de Fluxo + ML Ensemble
          const quantEval = this.multiAgentOrchestrator.evaluate({
            ativo: this.ativo,
            contract: (liveSnap && liveSnap.platformState && liveSnap.platformState.activeContract) || this.ativo,
            price: this.currentPrice,
            indicators: {
              price: this.currentPrice,
              vwap: effVwap,
              ema9: effEma9,
              ema21: effEma21,
              ema200: effEma200,
              atr: atrEst,
              avgAtr: atrEst,
              adx: effAdx,
              diPlus: effDiPlus,
              diMinus: effDiMinus,
              rsi: effRsi,
              volume: Number(piLive.financialVolume || 0)
            },
            orderflow: {
              candleDelta: Number(piLive.candleDeltaSaldo || recentDeltaChange || 0),
              recentDeltaChange,
              aggressionBuyPct: realAggression,
              priceChangePts: realPriceChangePts,
              upperWickPts: realUpperWickPts,
              lowerWickPts: realLowerWickPts
            },
            multitimeframe: { m15: mtf15m, h60: mtf60m },
            book: (piLive.orderFlow && piLive.orderFlow.domAvailable) ? piLive.orderFlow : null,
            domStructure: piLive.domStructure || null,
            stopAtrLevel: Number(piLive.stopAtrLevel || 0),
            structuralLow: (Number(liveCandleObj.low) > 0 && Math.abs(this.currentPrice - Number(liveCandleObj.low)) <= Math.max(this.ativo === 'WDO' ? 8 : 250, atrEst * 2.5)) ? Number(liveCandleObj.low) : null,
            structuralHigh: (Number(liveCandleObj.high) > 0 && Math.abs(Number(liveCandleObj.high) - this.currentPrice) <= Math.max(this.ativo === 'WDO' ? 8 : 250, atrEst * 2.5)) ? Number(liveCandleObj.high) : null,
            barriers: {
              vwap: effVwap,
              nearestResistance: null,
              nearestSupport: null,
              sessionHigh: liveCandles.length >= 6 ? Math.max(...liveCandles.slice(-80).map(c => Number(c.high || c.close || 0))) : null,
              sessionLow: liveCandles.length >= 6 ? Math.min(...liveCandles.slice(-80).map(c => Number(c.low || c.close || Infinity))) : null
            },
            hourBrt: Number.isFinite(brtHour) ? brtHour : 10,
            candleColor: cSig.color || 'NEUTRAL',
            macroBias: macroBiasVal,
            bookMapFlow: piLive.bookMapFlow || null,
            candles: liveCandles,
            mlPrediction,
            peerPowerMeter: piLive.peerPowerMeterPixel || null,
            decisionPoints: piLive.decisionPoints || null,
            macroReport: isReplayChart ? null : macroReport,
            isReplay: isReplayChart,
            persist: true
          });
          this.lastQuantEval = quantEval;

          // JANELA DE OURO OPERACIONAL (regra do usuário): operar APENAS entre 09:00 e 13:00 BRT
          // (no Replay usa o relógio do Replay; no pregão ao vivo usa o relógio BRT real).
          const clockStrWin = platformClock || '';
          const mClkWin = clockStrWin.match(/^(\d{1,2}):(\d{2})/);
          const marketHour = isReplayChart && mClkWin ? Number(mClkWin[1]) : brtHour;
          const marketMinute = isReplayChart && mClkWin ? Number(mClkWin[2]) : Number(new Date().toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', minute: '2-digit' }));
          const outsidePrimeHours = Number.isFinite(marketHour) && (marketHour < 9 || marketHour >= 13);
          const riskNow = riskManager.getTelemetryStats();
          const totalTradesToday = Number((riskNow.totalTradesByAsset && riskNow.totalTradesByAsset[this.ativo]) ?? riskNow.totalTrades ?? 0);
          const maxDailyTrades = Number(riskNow.maxDailyTrades || 5);
          const minDailyTradesTarget = Number(riskNow.minDailyTradesTarget || 3);
          const maxTradesReached = totalTradesToday >= maxDailyTrades;
          // Cadência Horária POR ATIVO (3 a 5 entradas por ativo: 09h–11h ~1/h, 12h–13h até 2/h):
          if (!this.hourlyTradesByAsset) this.hourlyTradesByAsset = riskManager.hourlyTradesByAsset || {};
          if (!this.hourlyTradesByAsset[this.ativo]) this.hourlyTradesByAsset[this.ativo] = { lastHour: marketHour, counts: {} };
          const hBucket = this.hourlyTradesByAsset[this.ativo];
          if (Number.isFinite(marketHour) && Number.isFinite(hBucket.lastHour) && marketHour < hBucket.lastHour) {
            hBucket.counts = {};
          }
          if (Number.isFinite(marketHour)) {
            hBucket.lastHour = marketHour;
            this.lastActiveMarketHour = marketHour;
          }
          riskManager.hourlyTradesByAsset = this.hourlyTradesByAsset;
          const hourKey = Number.isFinite(marketHour) ? String(marketHour).padStart(2, '0') : '09';
          const tradesThisHour = Number((hBucket.counts && hBucket.counts[hourKey]) || 0);
          // Anti-reentrada no mesmo preço/topo/fundo dentro de 4 min
          const nowTs = Date.now();
          const lastSame = this.lastQuantEntryBySide && this.lastQuantEntryBySide[`${this.ativo}_${quantEval.finalAction}`];
          const samePriceTrap = Boolean(
            lastSame &&
            (nowTs - lastSame.at) < 4 * 60 * 1000 &&
            Math.abs(this.currentPrice - lastSame.price) <= (this.ativo === 'WDO' ? 2.0 : 80)
          );
          const qProb = (quantEval.debate && quantEval.debate.probabilityPct) || 55;
          const qDominance = quantEval.debate ? Math.abs((quantEval.debate.bullScore || 0) - (quantEval.debate.bearScore || 0)) : 0;
          // Modo Alta Assertividade: NUNCA reduz qualidade de sinal nem força entrada por hora (GARIMPAGEM_HORA desativada).
          const hourlyFlowHunterActive = false;
          const reqProb = 68;
          const reqDiff = 25;
          const qApproved = !outsidePrimeHours
            && !maxTradesReached
            && !samePriceTrap
            && (quantEval.finalAction === 'BUY' || quantEval.finalAction === 'SELL')
            && qProb >= reqProb
            && qDominance >= reqDiff;
          const qConf = qProb >= 78 ? 'ALTA' : (qProb >= 68 ? 'MEDIA' : 'BAIXA');
          const bmTag = (piLive.bookMapFlow && piLive.bookMapFlow.available)
            ? ` | MapaFluxo=${piLive.bookMapFlow.direction}(${piLive.bookMapFlow.directionalScore})`
            : '';
          const pmTag = (piLive.powerMeterPixel && piLive.powerMeterPixel.available)
            ? ` | PM_${this.ativo}(Aggr=${piLive.powerMeterPixel.aggrBuyPct || '--'}%|Of=${piLive.powerMeterPixel.offersBuyPct || '--'}%)`
            : '';
          const peerTag = (piLive.peerPowerMeterPixel && piLive.peerPowerMeterPixel.available)
            ? ` | PM_${this.ativo === 'WDO' ? 'WIN' : 'WDO'}_INV(Aggr=${piLive.peerPowerMeterPixel.aggrBuyPct || '--'}%)`
            : '';
          const patName = (quantEval.pattern && quantEval.pattern.pattern) || 'NONE';
          const patEdge = quantEval.patternEdge || {};
          const patTag = patName !== 'NONE'
            ? ` | Padrão=${patName}${patEdge.sampleSize > 0 ? `(WR=${patEdge.winRatePct}%,N=${patEdge.sampleSize})` : ''}`
            : '';
          const mlTag = (mlPrediction && mlPrediction.available)
            ? ` | ML=${mlPrediction.recommendedSide}(B:${mlPrediction.buyProb}%/S:${mlPrediction.sellProb}%)`
            : '';
          const zoneTag = (quantEval.zones && quantEval.zones.available)
            ? ` | Zona(Sup=${quantEval.zones.nearestSupport ? quantEval.zones.nearestSupport.level : '--'}|Res=${quantEval.zones.nearestResistance ? quantEval.zones.nearestResistance.level : '--'}${quantEval.zones.zoneSignal !== 'NONE' ? '|' + quantEval.zones.zoneSignal : ''})`
            : '';
          const macroTag = (quantEval.macro && quantEval.macro.available)
            ? ` | Macro=${quantEval.macro.macroRegime}:${quantEval.macro.preferredSide}(${quantEval.macro.confidence}%|${quantEval.macro.dominantDriverLabel})`
            : '';
          const dpTag = (quantEval.decisionPoints && quantEval.decisionPoints.available)
            ? ` | TR_PD(Max=${quantEval.decisionPoints.priorHigh}|Min=${quantEval.decisionPoints.priorLow}${quantEval.decisionPoints.priorSettlement > 0 ? '|Aj=' + quantEval.decisionPoints.priorSettlement : ''}|${quantEval.decisionPoints.behavior})`
            : '';
          const domTag = (piLive.domStructure && piLive.domStructure.weightedImbalancePct > 0)
            ? ` | DOM_L10(Imb=${piLive.domStructure.weightedImbalancePct}%|Bid=${piLive.domStructure.bidL1L3Total}|Ask=${piLive.domStructure.askL1L3Total})`
            : '';
          const stopAtrTag = (Number(piLive.stopAtrLevel || 0) > 0)
            ? ` | StopATR=${Number(piLive.stopAtrLevel).toFixed(2)}`
            : '';
          const locTag = (quantEval.location && quantEval.location.available)
            ? ` | Loc=${quantEval.location.classification}(${quantEval.location.score}|${quantEval.location.regionBehavior}${quantEval.location.roomToObstaclePts !== null ? '|Esp=' + quantEval.location.roomToObstaclePts + 'pts' : ''})`
            : '';
          const blockExtra = outsidePrimeHours
            ? `Fora da janela operacional 09:00–13:00 BRT (hora atual do pregão: ${String(marketHour).padStart(2, '0')}h — novas entradas pausadas à tarde).`
            : (maxTradesReached
                ? `Limite máximo de ${maxDailyTrades} entradas no período atingido (${totalTradesToday}/${maxDailyTrades}) — novas entradas encerradas para preservar o resultado.`
                : (samePriceTrap
                    ? `Anti-reentrada: já houve ${quantEval.finalAction} nesta mesma região (${lastSame.price}) há < 4 min.`
                    : ((quantEval.finalAction === 'BUY' || quantEval.finalAction === 'SELL') && !qApproved
                        ? `Confluência insuficiente (Prob=${qProb}% < ${reqProb}% ou diff=${qDominance} < ${reqDiff}).`
                        : (quantEval.riskVetoReason || quantEval.timing.reason))));
          const qReason = `[AGENTE TRADER${isReplayChart ? ' REPLAY' : ''} | ${tfLabel}${macroTag} | Regime=${quantEval.regime.regime} | Fluxo=${quantEval.orderFlow.flowVerdict}${pmTag}${peerTag}${bmTag}${domTag}${stopAtrTag}${locTag}${patTag}${mlTag}${zoneTag}${dpTag} | Bull=${quantEval.debate.bullScore} vs Bear=${quantEval.debate.bearScore}] ${blockExtra}`;

          // INVALIDAÇÃO DE SNIPER PENDENTE POR VIRADA DE CANDLE 5M:
          // Se um novo candle 5M fechou virando o Debate Bull/Bear (ou zona Suporte/Resistência com placar a favor do lado oposto),
          // cancela imediatamente o Sniper antigo para nunca disparar uma venda em cima de um suporte comprador recém-formado (ou vice-versa)!
          const activePendingSniper = this.optimalEntryFinder.getPending(this.ativo);
          if (activePendingSniper && quantEval && quantEval.debate) {
            const bScoreNow = Number(quantEval.debate.bullScore || 0);
            const sScoreNow = Number(quantEval.debate.bearScore || 0);
            const zSigNow = (quantEval.zones && quantEval.zones.zoneSignal) || '';
            const flippedToBuy = activePendingSniper.side === 'SELL' && (
              bScoreNow > sScoreNow + 15 ||
              (zSigNow === 'SUPORTE_TOCA_E_VOLTA_BUY' && bScoreNow >= sScoreNow)
            );
            const flippedToSell = activePendingSniper.side === 'BUY' && (
              sScoreNow > bScoreNow + 15 ||
              (zSigNow === 'RESISTENCIA_TOCA_E_VOLTA_SELL' && sScoreNow >= bScoreNow)
            );
            if (flippedToBuy || flippedToSell) {
              this.optimalEntryFinder.clearSniper(this.ativo);
              this.log('SNIPER_PONTO_OTIMO_CANCELADO', `[${this.ativo}] Sniper ${activePendingSniper.side} pendente cancelado: fechamento ${tfLabel} virou a tese (Bull=${bScoreNow} vs Bear=${sScoreNow}${zSigNow ? ' | ' + zSigNow : ''}).`, 'INFO');
            }
          }

          // AUTO-ARMAR SNIPER EM SINAL FORTE ESTICADO (ENTRADA_ATRASADA):
          // Só arma se o esticamento for moderado (<= 8.0 pts da EMA9 no WDO / <= 320 pts no WIN),
          // houver espaço livre até o próximo obstáculo (>= 3.5 pts WDO / >= 150 pts WIN — nunca vende no fundo / compra no topo!)
          // e PowerMeter não estiver contra!
          const stretchedCandidate = quantEval.debate && quantEval.debate.candidateSide;
          const stretchFromEma9 = (effEma9 > 0 && this.currentPrice > 0)
            ? (stretchedCandidate === 'BUY' ? (this.currentPrice - effEma9) : (effEma9 - this.currentPrice))
            : 0;
          const maxSniperStretch = this.ativo === 'WDO' ? 9.0 : 400;
          const roomPtsStretch = (quantEval.location && quantEval.location.roomToObstaclePts !== null && quantEval.location.roomToObstaclePts !== undefined)
            ? Number(quantEval.location.roomToObstaclePts)
            : 9999;
          const isBreakingOut = quantEval.location && quantEval.location.regionBehavior === 'ROMPENDO';
          const minRoomStretch = isBreakingOut ? (this.ativo === 'WDO' ? 1.5 : 60) : (this.ativo === 'WDO' ? 2.0 : 75);
          const pmNowStretch = (piLive.powerMeterPixel && piLive.powerMeterPixel.available && Number(piLive.powerMeterPixel.aggrBuyPct) > 0)
            ? Number(piLive.powerMeterPixel.aggrBuyPct)
            : 50;
          const pmOkStretch = (stretchedCandidate === 'BUY' && pmNowStretch >= 45) || (stretchedCandidate === 'SELL' && pmNowStretch <= 55);
          const canArmStretchedSniper = Boolean(
            !qApproved &&
            !outsidePrimeHours &&
            !maxTradesReached &&
            !samePriceTrap &&
            quantEval.timing && quantEval.timing.timingClass === 'ENTRADA_ATRASADA' &&
            (stretchedCandidate === 'BUY' || stretchedCandidate === 'SELL') &&
            stretchFromEma9 <= maxSniperStretch &&
            roomPtsStretch >= minRoomStretch &&
            pmOkStretch &&
            qProb >= 64 &&
            qDominance >= 35 &&
            !this.optimalEntryFinder.getPending(this.ativo)
          );
          if (canArmStretchedSniper) {
            const optStretch = this.optimalEntryFinder.findOptimalEntry({
              ativo: this.ativo,
              side: stretchedCandidate,
              currentPrice: this.currentPrice,
              indicators: this.lastEffectiveIndicators || piLive,
              zoneReport: quantEval.zones || null,
              decisionPoints: piLive.decisionPoints || null,
              stopAtrLevel: Number(piLive.stopAtrLevel || 0)
            });
            this.optimalEntryFinder.armSniper({
              ativo: this.ativo,
              side: stretchedCandidate,
              optimalPlan: optStretch,
              signalPayload: {
                side: stretchedCandidate,
                tfLabel,
                finalProb: qProb,
                finalConf: qConf,
                bucketKey: check.bucketKey,
                patternKey: `${this.ativo}_${tfLabel}_${stretchedCandidate}_SNIPER`,
                stopDist: this.ativo === 'WDO' ? 6.0 : 300,
                gainDist: this.ativo === 'WDO' ? 10.0 : 450,
                sig: {
                  side: stretchedCandidate,
                  ativo: this.ativo,
                  strategyId: `SNIPER_PULLBACK_${tfLabel}`,
                  strategyName: `SNIPER Cirúrgico (${optStretch.anchorLabel} ${optStretch.optimalPrice}) [Prob ${qProb}%]`
                }
              }
            });
            this.log('SNIPER_PONTO_OTIMO_ARMADO', `[${this.ativo} ${tfLabel}] Sinal esticado (${qProb}%) -> ${optStretch.reason}`, 'INFO');
          } else if (!qApproved && hourlyFlowHunterActive && !samePriceTrap && !this.optimalEntryFinder.getPending(this.ativo)) {
            const flowVerdictNow = (quantEval.orderFlow && quantEval.orderFlow.flowVerdict) || 'NEUTRAL';
            const flowDirNow = flowVerdictNow === 'BULLISH_INSTITUTIONAL'
              ? 'BUY'
              : (flowVerdictNow === 'BEARISH_INSTITUTIONAL'
                ? 'SELL'
                : (pmNowStretch >= 54 ? 'BUY' : (pmNowStretch <= 46 ? 'SELL' : null)));
            const timingClsNow = (quantEval.timing && quantEval.timing.timingClass) || '';
            const hardVetoCls = ['VELA_FORCA_CONTRARIA', 'DOJI_INDECISAO_WAIT', 'PADRAO_CONTRARIO_VETO', 'SQUEEZE_ENTRE_MEDIAS', 'FLUXO_BOOKMAP_CONTRARIO', 'FLUXO_CONTRARIO'].includes(timingClsNow);
            const minHunterRoom = this.ativo === 'WDO' ? 1.0 : 40;
            const maxHunterStretch = this.ativo === 'WDO' ? 8.0 : 350;
            const hunterStretch = (effEma9 > 0 && this.currentPrice > 0 && flowDirNow)
              ? (flowDirNow === 'BUY' ? (this.currentPrice - effEma9) : (effEma9 - this.currentPrice))
              : 0;
            const bMlNow = Number((mlPrediction && mlPrediction.buyProb) || 0);
            const sMlNow = Number((mlPrediction && mlPrediction.sellProb) || 0);
            const mlFlowAligned = Boolean(mlPrediction && mlPrediction.available && (
              (flowDirNow === 'BUY' && bMlNow > sMlNow + 8) ||
              (flowDirNow === 'SELL' && sMlNow > bMlNow + 8)
            ));
            const debateFlowMatch = (stretchedCandidate === flowDirNow && qProb >= 58 && qDominance >= 15)
              || (flowVerdictNow !== 'NEUTRAL' && mlFlowAligned && qDominance <= 20);
            if (flowDirNow && debateFlowMatch && !hardVetoCls && !quantEval.riskVetoReason && roomPtsStretch >= minHunterRoom && hunterStretch <= maxHunterStretch) {
              const optHunter = this.optimalEntryFinder.findOptimalEntry({
                ativo: this.ativo,
                side: flowDirNow,
                currentPrice: this.currentPrice,
                indicators: this.lastEffectiveIndicators || piLive,
                zoneReport: quantEval.zones || null,
                decisionPoints: piLive.decisionPoints || null,
                stopAtrLevel: Number(piLive.stopAtrLevel || 0)
              });
              this.optimalEntryFinder.armSniper({
                ativo: this.ativo,
                side: flowDirNow,
                optimalPlan: optHunter,
                signalPayload: {
                  side: flowDirNow,
                  tfLabel,
                  finalProb: qProb,
                  finalConf: qConf,
                  bucketKey: check.bucketKey,
                  patternKey: `${this.ativo}_${tfLabel}_${flowDirNow}_SNIPER_HORA`,
                  stopDist: this.ativo === 'WDO' ? 6.0 : 300,
                  gainDist: this.ativo === 'WDO' ? 10.0 : 450,
                  sig: {
                    side: flowDirNow,
                    ativo: this.ativo,
                    strategyId: `SNIPER_FLUXO_HORA_${tfLabel}`,
                    strategyName: `SNIPER Fluxo ${hourKey}h (${optHunter.anchorLabel} ${optHunter.optimalPrice}) [Prob ${qProb}%]`
                  }
                }
              });
              this.log('SNIPER_PONTO_OTIMO_ARMADO', `[${this.ativo} ${tfLabel}] [GARIMPAGEM_HORA ${hourKey}h] Fluxo + Debate (${qProb}%) -> ${optHunter.reason}`, 'INFO');
            }
          }

          if (qApproved) {
            this.lastQuantContext = {
              opportunityId: quantEval.opportunityId || null,
              pattern: patName !== 'NONE' ? patName : (quantEval.timing.setupType || 'TREND_FLOW'),
              regime: quantEval.regime.regime,
              macroRegime: (quantEval.macro && quantEval.macro.macroRegime) || 'NEUTRO_REPLAY',
              alignedWithMacro: Boolean(quantEval.macro && quantEval.macro.preferredSide === quantEval.finalAction),
              hourBrt: Number.isFinite(brtHour) ? brtHour : 10,
              indicators: {
                vwap: effVwap,
                ema9: effEma9,
                ema21: effEma21,
                atr: atrEst,
                rsi: effRsi,
                adx: effAdx,
                volume: Number(piLive.financialVolume || 0),
                cumDelta: realCumDelta,
                aggressionBuyPct: realAggression
              }
            };
            finalApproved = true;
            finalSide = quantEval.finalAction;
            finalProb = qProb;
            finalConf = qConf;
            finalReason = qReason;
            gptMeta = {
              model: 'QUANT_ML_LOCAL',
              mlPrediction,
              stopPts: quantEval.riskPlan ? quantEval.riskPlan.stopDistPts : (this.ativo === 'WDO' ? 6.0 : 300),
              targetPts: quantEval.riskPlan ? quantEval.riskPlan.targetDistPts : (this.ativo === 'WDO' ? 10.0 : 450),
              reasoning: qReason
            };
          } else {
            finalApproved = false;
            finalSide = 'WAIT';
            finalProb = qProb;
            finalConf = qConf;
            finalReason = qReason;
          }

          candleSignalValidator.appendActionLog({
            type: finalApproved ? 'QUANT_LOCAL_APPROVED' : 'QUANT_LOCAL_WAIT',
            trigger: isNewCandleClose ? `FECHAMENTO_CANDLE_${tfLabel}` : `CANDLE_COLORIDO_${cSig.color}_${tfLabel}`,
            timeframe: tfLabel,
            candleKey,
            ativo: this.ativo,
            price: this.currentPrice,
            candleColor: cSig.color,
            decision: finalApproved ? finalSide : 'WAIT',
            probabilityPct: finalProb,
            confidence: finalConf,
            reasoning: finalReason,
            model: 'QUANT_ML_LOCAL',
            tokens: 0
          });
        }

        if (finalApproved && (finalSide === 'BUY' || finalSide === 'SELL')) {
          const mlHighConviction = Boolean(
            gptMeta && gptMeta.mlPrediction && gptMeta.mlPrediction.available && (
              (finalSide === 'BUY' && Number(gptMeta.mlPrediction.buyProb || 0) >= 72) ||
              (finalSide === 'SELL' && Number(gptMeta.mlPrediction.sellProb || 0) >= 72)
            )
          );
          const hardGuard = candleSignalValidator.checkHardLearningGuard({
            ativo: this.ativo,
            side: finalSide,
            currentPrice: this.currentPrice,
            platformIndicators: this.lastEffectiveIndicators || this.livePlatformIndicators || {},
            mlHighConviction
          });
          if (hardGuard.blocked) {
            this.log('TRAVA_APRENDIZADO_RIGIDA', `[${this.ativo} ${tfLabel}] ${hardGuard.code}: ${hardGuard.reason}`, 'WARNING');
            candleSignalValidator.appendActionLog({
              type: 'HARD_LEARNING_BLOCK',
              code: hardGuard.code,
              ativo: this.ativo,
              timeframe: tfLabel,
              side: finalSide,
              price: this.currentPrice,
              reason: hardGuard.reason
            });
            const loopFix = selfHealingMonitor.recordHighConfidenceBlock({
              ativo: this.ativo,
              code: hardGuard.code,
              price: this.currentPrice,
              probabilityPct: Number((gptMeta && gptMeta.probabilityPct) || finalProb || 0),
              candleSignalValidator
            });
            if (loopFix) {
              this.log('AUTO_CURA_SISTEMA', `[${loopFix.type}] ${loopFix.detail} -> ${loopFix.actionTaken}`, 'WARNING');
            }
            this.emit('tick_processed', this.getState());
            return;
          }
          const sideText = finalSide === 'BUY' ? 'COMPRA' : 'VENDA';
          this.lastCandlePatternKey = `${this.ativo}_${tfLabel}_${finalSide}_GPT`;
          this.lastAiEntryContext = {
            reasoning: gptMeta ? gptMeta.reasoning : finalReason,
            indicators: {
              price: this.currentPrice,
              vwap: (this.livePlatformIndicators && (this.livePlatformIndicators.vwapDaily || this.livePlatformIndicators.vwap)) || null,
              ema9: (this.livePlatformIndicators && this.livePlatformIndicators.ema9) || null,
              ema21: (this.livePlatformIndicators && this.livePlatformIndicators.ema21) || null,
              delta: this.cumulativeDelta,
              aggr: this.aggressionRatio
            }
          };
          // BUSCA DE PONTO ÓTIMO DE ENTRADA: se o preço já está na zona ótima (<= 1.5 pt do apoio), executa agora;
          // se estiver adiantado (> 1.5 pt), arma o Sniper para esperar o recuo até o ponto ótimo sem tomar stop na volta!
          const piOpt = this.livePlatformIndicators || {};
          const optPlan = this.optimalEntryFinder.findOptimalEntry({
            ativo: this.ativo,
            side: finalSide,
            currentPrice: this.currentPrice,
            indicators: this.lastEffectiveIndicators || piOpt,
            zoneReport: (this.lastQuantEval && this.lastQuantEval.zones) || null,
            decisionPoints: piOpt.decisionPoints || null,
            stopAtrLevel: Number(piOpt.stopAtrLevel || 0)
          });
          const maxStopPre = this.ativo === 'WDO' ? 6.0 : 300;
          const stopDistPre = (gptMeta && Number.isFinite(gptMeta.stopPts)) ? Math.min(maxStopPre, gptMeta.stopPts) : maxStopPre;
          const gainDistPre = (gptMeta && Number.isFinite(gptMeta.targetPts)) ? gptMeta.targetPts : (this.ativo === 'WDO' ? 10.0 : 450);

          if (optPlan.action === 'ARM_SNIPER') {
            this.optimalEntryFinder.armSniper({
              ativo: this.ativo,
              side: finalSide,
              optimalPlan: optPlan,
              signalPayload: {
                side: finalSide,
                tfLabel,
                finalProb,
                finalConf,
                bucketKey: check.bucketKey,
                patternKey: this.lastCandlePatternKey,
                stopDist: stopDistPre,
                gainDist: gainDistPre,
                sig: {
                  side: finalSide,
                  ativo: this.ativo,
                  strategyId: gptMeta ? `CHATGPT_AI_${tfLabel}` : 'CANDLE_COLOR_CONFLUENCE',
                  strategyName: `SNIPER Ponto Ótimo (${optPlan.anchorLabel} ${optPlan.optimalPrice}) [Prob ${finalProb}%]`
                }
              }
            });
            this.log('SNIPER_PONTO_OTIMO_ARMADO', `[${this.ativo} ${tfLabel}] ${optPlan.reason}`, 'INFO');
            this.emit('tick_processed', this.getState());
            return;
          }

          this.log('CANDLE_COLORIDO_APROVADO', `[${this.ativo} ${tfLabel}] ${sideText} APROVADA NO PONTO ÓTIMO (${optPlan.anchorLabel} ${optPlan.optimalPrice}) | Prob=${finalProb}% | Confiança=${finalConf} | ${finalReason}`, 'SUCCESS');
          this.executionInFlight = true;
          try {
            // Risco máximo rigoroso: R$ 60,00 por contrato (WDO máx 6.0 pts | WIN máx 300 pts)
            const maxStop = this.ativo === 'WDO' ? 6.0 : 300;
            const stopDist = (gptMeta && Number.isFinite(gptMeta.stopPts))
              ? Math.min(maxStop, gptMeta.stopPts)
              : maxStop;
            const gainDist = (gptMeta && Number.isFinite(gptMeta.targetPts))
              ? gptMeta.targetPts
              : (this.ativo === 'WDO' ? 10.0 : 450);
            // Atualiza o feed imediatamente após a resposta do GPT-5.5 (~12-15s) para evitar falso FEED_DESATUALIZADO no roteador
            try {
              const freshTick = await liveMarketFeed.poll(this.ativo);
              if (freshTick && freshTick.valid && freshTick.price > 0) {
                this.currentPrice = freshTick.price;
              }
            } catch (_) {}
            const sig = {
              side: finalSide,
              ativo: this.ativo,
              price: this.currentPrice,
              entryPrice: this.currentPrice,
              stopLoss: finalSide === 'BUY' ? Number((this.currentPrice - stopDist).toFixed(2)) : Number((this.currentPrice + stopDist).toFixed(2)),
              takeProfit: finalSide === 'BUY' ? Number((this.currentPrice + gainDist).toFixed(2)) : Number((this.currentPrice - gainDist).toFixed(2)),
              strategyId: gptMeta ? `CHATGPT_AI_${tfLabel}` : 'CANDLE_COLOR_CONFLUENCE',
              strategyName: gptMeta
                ? `IA Trader (${gptMeta.model} | ${tfLabel}) [Prob ${finalProb}% | Stop ${stopDist} | Alvo ${gainDist}]`
                : `Regra de Coloração (${cSig.color}) + Indicadores [Prob ${finalProb}% | Stop ${stopDist} | Alvo ${gainDist}]`
            };
            const result = await strategyManager.executeSignal(sig, environmentManager.getApprovedContracts(), {
              dataSource: this.dataSource,
              router: executionRouter
            });
            if (result && result.blocked && !/aguardando confirma/i.test(result.reason || '')) {
              this.log('ORDEM_BLOQUEADA_ROTEADOR', `[${this.ativo}] Ordem ${finalSide} aprovada pela IA foi bloqueada no roteador: ${result.reason}`, 'WARNING');
            }
            if (result && ((result.execution && result.execution.dispatched) || /aguardando confirma/i.test(result.reason || ''))) {
              candleSignalValidator.markExecuted(check.bucketKey);
              candleSignalValidator.appendActionLog({
                type: 'ORDER_DISPATCHED',
                ativo: this.ativo,
                timeframe: tfLabel,
                side: finalSide,
                price: this.currentPrice,
                stopLoss: sig.stopLoss,
                takeProfit: sig.takeProfit,
                probabilityPct: finalProb,
                confidenceLevel: finalConf,
                source: gptMeta ? `ChatGPT (${gptMeta.model})` : 'LOCAL_VALIDATOR',
                patternKey: this.lastCandlePatternKey
              });
              this.lastOrderDispatchAt = Date.now();
              if (!this.lastOrderDispatchByAsset) this.lastOrderDispatchByAsset = {};
              this.lastOrderDispatchByAsset[this.ativo] = this.lastOrderDispatchAt;
              if (!this.lastQuantEntryBySide) this.lastQuantEntryBySide = {};
              this.lastQuantEntryBySide[`${this.ativo}_${finalSide}`] = { price: this.currentPrice, at: this.lastOrderDispatchAt };
              if (Number.isFinite(this.lastActiveMarketHour)) {
                if (!this.hourlyTradesByAsset) this.hourlyTradesByAsset = {};
                if (!this.hourlyTradesByAsset[this.ativo]) this.hourlyTradesByAsset[this.ativo] = { lastHour: this.lastActiveMarketHour, counts: {} };
                const hk = String(this.lastActiveMarketHour).padStart(2, '0');
                this.hourlyTradesByAsset[this.ativo].counts[hk] = (this.hourlyTradesByAsset[this.ativo].counts[hk] || 0) + 1;
                riskManager._saveDailyState();
              }
              if (!this.lastDispatchedOrderByAsset) this.lastDispatchedOrderByAsset = {};
              this.lastDispatchedOrderByAsset[this.ativo] = { side: finalSide, price: this.currentPrice, stopLoss: sig.stopLoss, takeProfit: sig.takeProfit, at: this.lastOrderDispatchAt };
              if (this.platformOpenByAsset) {
                this.platformOpenByAsset[this.ativo] = { open: true, flatStreak: 0 };
              }
            }
            this.lastExecution = (result && result.execution) || null;
          } finally {
            this.executionInFlight = false;
          }
        } else {
          this.log('CHATGPT_ANALISE_CANDLE', `[${this.ativo} ${tfLabel}] IA DECIDIU WAIT (Prob=${finalProb}% | Confiança=${finalConf}): ${finalReason}`, 'INFO');
        }
      } else {
        this.throttledLog('CANDLE_COLORIDO_AGUARDANDO', `Monitorando ${this.ativo} [${tfLabel}] (IA ${openaiTraderAdvisor.isConfigured() ? openaiTraderAdvisor.getModel() : 'offline'}): analisando Macro + Notícias da Internet + Todos os Indicadores a cada fechamento de candle (${candleKey})...`, 'INFO');
      }
      this.emit('tick_processed', this.getState());
      return;
    }

    // 5. Formulação e Registro da Hipótese Operacional Pré-Entrada (Decision Engine)
    const engineSnapshot = {
      ativo: this.ativo,
      currentPrice: this.currentPrice,
      base1mCandles: this.simulatedCandles,
      macroBias: macroReport.winBias || 0,
      cumulativeDelta: this.cumulativeDelta,
      aggressionRatio: this.aggressionRatio,
      platformIndicators: this.isLiveData() ? this.livePlatformIndicators : null,
      platformClock,
      winTrendContext: this.isLiveData() ? this.lastWinTrend : null,
      wdoTrendContext: this.isLiveData() ? this.lastWdoTrend : null
    };
    const hypothesis = decisionEngine.evaluateOpportunity(engineSnapshot);
    try { shadowModeObserver.observe(engineSnapshot, hypothesis); } catch (_) {}

    if ((this.ativo === 'WIN' || this.ativo === 'WDO') && hypothesis) {
      const pi = this.livePlatformIndicators || {};
      const aggBuy = Number(pi.powerMeterBuyPct || 0);
      const aggSell = Number(pi.powerMeterSellPct || 0);
      const pressBuy = Number(pi.powerMeterPressureBuyPct || 0);
      const pressSell = Number(pi.powerMeterPressureSellPct || 0);
      const hasPowerMeters = (aggBuy > 0 || aggSell > 0) && (pressBuy > 0 || pressSell > 0);
      const flowDir = hasPowerMeters
        ? ((aggBuy > 50 && pressBuy > 50) ? 'ALTA' : ((aggSell > 50 && pressSell > 50) ? 'BAIXA' : 'NEUTRO'))
        : null;
      const snapshotTrend = {
        trend5m: (hypothesis.signal5m && hypothesis.signal5m.ema) || 'NEUTRO',
        trend60m: (hypothesis.context60m && hypothesis.context60m.trend) || 'NEUTRO',
        flowDir,
        aggBuy,
        aggSell,
        pressBuy,
        pressSell,
        updatedAt: Date.now()
      };
      if (this.ativo === 'WIN') this.lastWinTrend = snapshotTrend;
      else this.lastWdoTrend = snapshotTrend;
    }

    this.lastHypothesis = hypothesis;

    // 6. Análise Técnica Contextual Multitemporal (15M, 5M, 2M)
    const technicalReport = contextualTechnicalAnalyzer.analyzeFullContext({
      ativo: this.ativo,
      currentPrice: this.currentPrice,
      base1mCandles: this.simulatedCandles,
      platformIndicators: this.isLiveData() ? this.livePlatformIndicators : null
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
      base1mCandles: this.simulatedCandles,
      platformIndicators: this.isLiveData() ? this.livePlatformIndicators : null,
      cumulativeDelta: this.cumulativeDelta,
      aggressionRatio: this.aggressionRatio,
      platformClock
    });

    // 9. Tomada de Decisão: Apenas dispara se a hipótese foi APROVADA e calibrada >= 55%
    if (strategyResult.triggered && hypothesis.isApproved) {
      const sig = { ...strategyResult.signal, ativo: this.ativo, price: this.currentPrice };
      const stratName = sig.strategyName;
      const sideText = sig.side === 'BUY' ? 'COMPRA' : 'VENDA';
      const destino = this.dataSource === 'LIVE_FEED'
        ? `ambiente ${environmentManager.getSelectedEnvironment()}`
        : 'execução VIRTUAL (replay histórico isolado)';
      this.log('SETUP_DISPARADO', `[${stratName}] Hipótese aprovada (${hypothesis.calibratedProbability}% OOS): ${sideText} em ${this.currentPrice} -> ${destino}.`, 'SUCCESS');

      // Fonte de dados e destino independentes: o roteador decide se pode enviar à plataforma
      let result;
      this.executionInFlight = true;
      try {
        result = await strategyManager.executeSignal(sig, environmentManager.getApprovedContracts(), {
          dataSource: this.dataSource,
          router: executionRouter
        });
        if (result && ((result.execution && result.execution.dispatched) || /aguardando confirma/i.test(result.reason || ''))) {
          const nowTs = Date.now();
          this.lastOrderDispatchAt = nowTs;
          if (!this.lastOrderDispatchByAsset) this.lastOrderDispatchByAsset = {};
          this.lastOrderDispatchByAsset[this.ativo] = nowTs;
          if (this.platformOpenByAsset) {
            this.platformOpenByAsset[this.ativo] = { open: true, flatStreak: 0 };
          }
        }
      } finally {
        this.executionInFlight = false;
      }
      this.lastExecution = result.execution || null;
      if (result.blocked) {
        this.log('ORDEM_NAO_ENVIADA', `${result.reason}`, 'WARNING');
      } else if (result.execution && !result.execution.virtual) {
        const ex = result.execution;
        this.log(ex.executionConfirmed ? 'EXECUCAO_CONFIRMADA' : 'EXECUCAO_NAO_CONFIRMADA',
          `${sideText} ${ex.contracts}c ${this.ativo} enviada em ${ex.selectedEnvironment}. ${ex.confirmationEvidence}`,
          ex.executionConfirmed ? 'SUCCESS' : 'WARNING');
      }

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

    this.lastIntermarket = intermarketIntelligence.analyzeWinWdoDynamics(
      liveMarketFeed.getCandles('WIN'),
      liveMarketFeed.getCandles('WDO'),
      macroReport
    );
    agentLearningMemory.publishSharedContext('macro', { winBias: macroReport.winBias, wdoBias: macroReport.wdoBias, isEventLockout: macroReport.isEventLockout });
    agentLearningMemory.publishSharedContext('intermarket', { regime: this.lastIntermarket.regime, correlations: this.lastIntermarket.correlations });
    agentLearningMemory.publishSharedContext('risk', riskManager.getTelemetryStats());
    agentLearningMemory.publishSharedContext('omsTca', institutionalOmsEms.getSummary());
    agentLearningMemory.publishSharedContext('aiGovernance', aiGovernanceRegistry.getGovernanceSummary());
    infrastructureResilience.recordLatency('decisionCycleMs', Date.now() - cycleStartMs);

    this.emit('tick_processed', this.getState());
  }

  setAsset(ativo) {
    if (ativo === 'WIN' || ativo === 'WDO') {
      this.ativo = ativo;
      this.fullRealCandles = this.loadAllRealCandles(ativo);
      this.replayCursor = Math.min(150, Math.max(30, Math.floor(this.fullRealCandles.length * 0.1)));
      if (this.mode === 'REPLAY') {
        this.simulatedCandles = this.fullRealCandles.slice(0, this.replayCursor);
        const lastCandle = this.simulatedCandles[this.simulatedCandles.length - 1];
        this.currentPrice = lastCandle ? lastCandle.close : (ativo === 'WIN' ? 128450 : 5820.5);
        this.cumulativeDelta = lastCandle ? (lastCandle.cumDelta || 0) : 0;
      } else {
        this.simulatedCandles = liveMarketFeed.getCandles(ativo);
        this.currentPrice = liveMarketFeed.lastPrice[ativo] || 0;
        this.cumulativeDelta = liveMarketFeed.lastDelta[ativo] || 0;
      }
      this.log('ATIVO_ALTERADO', `Ativo operacional alterado para ${ativo} (fonte: ${this.isLiveData() ? 'LIVE_FEED' : 'HISTORICAL_REPLAY'}).`, 'INFO');
    }
  }

  /**
   * Seletor existente do sistema (/api/mode):
   *  - REPLAY      -> dados históricos, execução VIRTUAL isolada (nenhuma ordem na plataforma)
   *  - SIMULATION  -> feed ao vivo + ordens na conta de SIMULAÇÃO da Toro
   *  - LIVE        -> feed ao vivo + ordens na conta REAL da Toro
   * A escolha é exclusiva do usuário e persistida; o sistema nunca a altera sozinho.
   */
  setMode(mode, source = 'USUARIO') {
    const m = String(mode || '').toUpperCase();
    if (!['REPLAY', 'SIMULATION', 'LIVE'].includes(m)) {
      this.log('MODO_INVALIDO', `Modo desconhecido: ${mode}.`, 'WARNING');
      return { success: false };
    }
    this.mode = m;
    this.dataSource = m === 'REPLAY' ? 'HISTORICAL_REPLAY' : 'LIVE_FEED';
    if (m !== 'REPLAY') {
      environmentManager.setEnvironment(m === 'LIVE' ? 'REAL' : 'SIMULATION', source);
      liveMarketFeed.reanchor();
      this.simulatedCandles = liveMarketFeed.getCandles(this.ativo);
      this.currentPrice = 0;
      this.lastEnvStatusLogged = null;
    } else {
      this.simulatedCandles = this.fullRealCandles.slice(Math.max(0, this.replayCursor - 200), this.replayCursor);
      const lastBar = this.simulatedCandles[this.simulatedCandles.length - 1];
      if (lastBar) this.currentPrice = lastBar.close;
    }
    environmentManager.setEngineMode(m, source);
    const desc = m === 'REPLAY'
      ? 'Replay histórico com execução virtual isolada.'
      : `Feed ao vivo + execução automática na conta ${environmentManager.getSelectedEnvironment()} da plataforma.`;
    this.log('MODO_ALTERADO', `Modo alterado para ${m}: ${desc}`, 'INFO');
    return { success: true, mode: m };
  }

  isLiveData() {
    return this.mode === 'LIVE' || this.mode === 'SIMULATION';
  }

  setContracts(qty) {
    // Quantidade definida exclusivamente pelo usuário (1 a 100). Nunca aumenta automaticamente.
    const res = environmentManager.setApprovedContracts(qty, 'USUARIO');
    this.contracts = environmentManager.getApprovedContracts();
    const elig = capacityScaler.evaluateScaleEligibility(agentLearningMemory.getDashboardData());
    if (this.contracts > 1 && !elig.eligibleForScaleUp) {
      this.log('ESCALA_SEM_EVIDENCIA', `Lote definido pelo usuário em ${this.contracts} contratos. Atenção: critérios de escala ainda não cumpridos (${elig.rejectionReasons.join('; ')}).`, 'WARNING');
    } else {
      this.log('LOTE_DEFINIDO', `Lote definido pelo usuário: ${this.contracts} contrato(s).`, 'INFO');
    }
    const impact = capacityScaler.estimateMarketImpact(this.contracts, this.ativo);
    this.log('IMPACTO_ESTIMADO', `Slippage estimado para ${this.contracts}c em ${this.ativo}: ${impact.expectedSlippagePts} pts (custo total estimado R$ ${impact.totalExecutionCostBRL}).`, 'INFO');
    return res;
  }

  getState() {
    return {
      ativo: this.ativo,
      mode: this.mode,
      dataSource: this.dataSource,
      selectedEnvironment: environmentManager.getSelectedEnvironment(),
      environmentState: environmentManager.getState(),
      liveFeedStatus: liveMarketFeed.getStatus(),
      livePlatformIndicators: this.livePlatformIndicators,
      lastExecution: this.lastExecution,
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
      selfHealingStatus: selfHealingMonitor.getStatus(),
      pendingOptimalEntry: this.optimalEntryFinder.getPending(this.ativo),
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
      institutionalGrade: {
        omsEms: institutionalOmsEms.getSummary(),
        aiGovernance: aiGovernanceRegistry.getGovernanceSummary(),
        marketPerception: {
          eventOrderFlow: marketPerceptionEngine.getLatestPerception(this.ativo),
          complementary: marketPerceptionEngine.evaluateComplementaryIndicators({
            ativo: this.ativo,
            currentPrice: this.currentPrice,
            base1mCandles: this.simulatedCandles,
            platformIndicators: this.isLiveData() ? this.livePlatformIndicators : null
          })
        },
        intermarket: this.lastIntermarket || intermarketIntelligence.analyzeWinWdoDynamics(
          liveMarketFeed.getCandles('WIN'),
          liveMarketFeed.getCandles('WDO'),
          macroRadar.getReport()
        ),
        observability: infrastructureResilience.getObservabilityReport()
      },
      auditLogs: this.auditLogs.slice(0, 50),
      timestamp: new Date().toISOString()
    };
  }

  /**
   * Detecta automaticamente o timeframe aberto no gráfico (1M, 2M, 5M, 10M, 15M, 30M, 60M, Renko, etc.)
   * e identifica o fechamento de CADA candle (seja por virada de tempo OU por mudança do preço de abertura Abr).
   */
  detectActiveTimeframeAndCandleClose(liveSnap, platformClock, scope = 'entry') {
    if (!this.lastCandleStateByScope) this.lastCandleStateByScope = {};
    const prev = this.lastCandleStateByScope[scope] || { key: null, open: null, tfLabel: null };

    // 1. Detecta timeframe no cabeçalho OCR do ProfitChart (ex.: "WDOF27 2Min", "WDOF27 5Min", "WDOF27 10R")
    // Remove "TPO Profile 30 minutos" para NUNCA confundir com gráfico 30M!
    const rawHeaderOnly = [
      liveSnap && liveSnap.timeframe,
      liveSnap && liveSnap.rawHeader,
      liveSnap && liveSnap.headerText,
      liveSnap && liveSnap.rawText,
      liveSnap && liveSnap.platformState && liveSnap.platformState.rawText
    ].filter(Boolean).join(' ').replace(/TPO\s*Profile\s*30\s*min\w*/gi, '');

    let tfMinutes = null;
    let timeframeLabel = prev.tfLabel || '5M';
    const tickerMinMatch = rawHeaderOnly.match(/(?:WDO|WIN)[A-Z0-9]{2,4}\s*(1|2|3|4|5|10|15|20|30|60|120)\s*(?:Min|min)\b/i);
    const genericMinMatch = !tickerMinMatch ? rawHeaderOnly.match(/\b(1|2|3|4|5|10|15|20|30|60|120)\s*(?:Min|min)\b/) : null;
    const minMatch = tickerMinMatch || genericMinMatch;
    const renkoMatch = rawHeaderOnly.match(/(?:WDO|WIN)[A-Z0-9]{2,4}\s+(\d{1,2})R\b/i);
    if (minMatch) {
      tfMinutes = Number(minMatch[1]);
      timeframeLabel = `${tfMinutes}M`;
    } else if (renkoMatch) {
      tfMinutes = null;
      timeframeLabel = `${renkoMatch[1]}R`;
    } else if (prev.tfMinutes) {
      tfMinutes = prev.tfMinutes;
    }
    if (!tfMinutes && /^(\d+)M$/i.test(timeframeLabel)) {
      tfMinutes = Number(timeframeLabel.replace(/M$/i, '')) || 5;
    }

    // 2. Relógio atual (da plataforma Replay/Ao Vivo ou local)
    let clockH = new Date().getHours();
    let clockM = new Date().getMinutes();
    if (platformClock && /^\d{1,2}:\d{2}/.test(platformClock)) {
      const [ph, pm] = platformClock.split(':').map(Number);
      if (Number.isFinite(ph) && Number.isFinite(pm)) { clockH = ph; clockM = pm; }
    }

    // 3. Calcula chave do bucket de tempo (para qualquer timeframe em minutos; se Renko usa abertura Abr)
    const stepMin = tfMinutes || 5;
    const totalMin = clockH * 60 + clockM;
    const bucketTotal = Math.floor(totalMin / stepMin) * stepMin;
    const bH = Math.floor(bucketTotal / 60) % 24;
    const bM = bucketTotal % 60;
    const snapCandle = (liveSnap && ((liveSnap.marketData && liveSnap.marketData.candle) || liveSnap.candle || liveSnap.candleData)) || null;
    const curOpen = (snapCandle && Number(snapCandle.open) > 0)
      ? Number(snapCandle.open)
      : null;

    const timeKey = `${this.ativo}_${timeframeLabel}_${String(bH).padStart(2, '0')}:${String(bM).padStart(2, '0')}`;
    const openChanged = Boolean(prev.open != null && curOpen != null && Math.abs(curOpen - prev.open) >= (this.ativo === 'WDO' ? 0.5 : 5));
    const timeChanged = Boolean(prev.key && prev.key !== timeKey && (tfMinutes != null || openChanged));

    // Em qualquer timeframe: fechamento ocorre se mudou o bucket do timeframe OU se mudou o preço de abertura (Abr) do candle.
    // Em gráficos >= 5M (ex.: 5Min), libera também pulso de avaliação intra-candle a cada 60s para pegar pullbacks/rompimentos
    // na formação sem chegar 4 minutos atrasado no topo/fundo!
    const nowEvalMs = Date.now();
    const lastEvalMs = Number(prev.lastEvalMs || 0);
    const intraCandlePulse = Boolean(prev.key && tfMinutes && tfMinutes >= 5 && (nowEvalMs - lastEvalMs) >= 60000);
    const isNewCandleClose = Boolean(prev.key && (timeChanged || openChanged || intraCandlePulse));

    this.lastCandleStateByScope[scope] = {
      key: timeKey,
      open: curOpen != null ? curOpen : prev.open,
      tfLabel: timeframeLabel,
      tfMinutes,
      lastEvalMs: isNewCandleClose ? nowEvalMs : (lastEvalMs || nowEvalMs)
    };

    return {
      timeframeLabel,
      tfMinutes,
      candleKey: curOpen != null ? `${timeKey}_O${curOpen}` : timeKey,
      isNewCandleClose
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
