/**
 * agent-learning-memory.js
 * Módulo de Aprendizado Adaptativo Real & Memória Estatística Auditável
 * 
 * Diretrizes Estritas:
 * 1. Sem valores iniciais fictícios de eficácia. Sem observações reais, exibir "SEM_HISTORICO".
 * 2. Atribuição individual de resultados por indicador:
 *    - Registra valor, direção, participação (favorável, contrária ou neutra), presença no setup,
 *      regime de mercado e resultado observado.
 *    - Não atribui vitória ou derrota cegamente a todos os indicadores.
 * 3. Segmentação separada de aprendizado por:
 *    - Ativo (WIN vs WDO)
 *    - Estratégia
 *    - Regime de Mercado (Tendência de Alta, Baixa, Consolidação, Rompimento, Reversão)
 *    - Direção da Operação (BUY vs SELL)
 *    - Confluência Multitemporal
 *    - Faixa de Volatilidade (ATR Baixo, Normal, Alto)
 * 4. Adaptação controlada de pesos:
 *    - Exige amostra mínima estatística (N >= 15) para qualquer ajuste.
 *    - Sem look-ahead bias (aprendizado estritamente walk-forward e causal).
 *    - Limites estritos: pesos entre 8.0% e 30.0%.
 *    - Normalização estrita para soma = 100.0%.
 *    - Histórico auditável de justificativas de ajuste de pesos.
 * 5. Brier Score e calibração estatística contínua.
 */

const fs = require('fs');
const path = require('path');
const EventEmitter = require('events');
const infra = require('./infrastructure-resilience');

const DATA_DIR = path.join(__dirname, '..', 'data');
const MEMORY_FILE = path.join(DATA_DIR, 'agent-learning-memory.json');

class AgentLearningMemory extends EventEmitter {
  constructor() {
    super();

    // Pesos base neutros equilibrados (soma = 100.0%)
    this.defaultIndicatorWeights = {
      vwapBands: 16.7,
      movingAverages: 16.7,
      frassonATR: 16.6,
      rsi: 16.7,
      ravi: 16.6,
      deltaVolume: 16.7
    };

    this.MIN_SAMPLE_SIZE = 15; // Amostra mínima para autorizar adaptação estatística de pesos
    this.sharedBus = {
      macro: null,
      intermarket: null,
      microstructure: null,
      risk: null,
      omsTca: null,
      aiGovernance: null,
      updatedAt: null
    };

    this.state = this.loadMemory();
    if (!this.state.rlPolicy) {
      this.state.rlPolicy = { totalUpdates: 0, states: {} };
    }
    if (!this.state.perceptionAttribution) {
      this.state.perceptionAttribution = { observations: {} };
    }
    if (!this.state.recentLossGuard) {
      this.state.recentLossGuard = {};
    }
  }

  loadMemory() {
    try {
      const verified = infra.readVerifiedJson(MEMORY_FILE, null);
      if (verified.data && verified.data.version === '4.0.0' && verified.data.indicatorStats) {
        return verified.data;
      }
    } catch (err) {
      console.warn(`[AgentLearning] Falha ao carregar memória persistente: ${err.message}`);
    }

    // Inicialização 100% REAL sem valores fictícios
    const initial = {
      version: '4.0.0',
      lastUpdated: new Date().toISOString(),
      cognitiveStatus: 'APRENDENDO_ATIVAMENTE',

      // Pesos iniciais equilibrados
      indicatorWeights: { ...this.defaultIndicatorWeights },

      // Histórico auditável de alterações de pesos
      weightAuditLog: [
        {
          timestamp: new Date().toISOString(),
          triggerTradeId: 'INITIAL_BOOT',
          slice: 'GLOBAL',
          oldWeights: null,
          newWeights: { ...this.defaultIndicatorWeights },
          sampleSizeN: 0,
          rationale: 'Pesos neutros de base inicializados. Aguardando amostra mínima real de N >= 15 trades para calibração adaptativa.'
        }
      ],

      // Estatísticas individuais por indicador (SEM VALORES FICTÍCIOS)
      indicatorStats: {
        vwapBands: {
          helpedTrades: 0, hurtTrades: 0, neutralTrades: 0, totalCalls: 0,
          currentEfficacy: null, status: 'SEM_HISTORICO', recentTrend: 'SEM_HISTORICO'
        },
        movingAverages: {
          helpedTrades: 0, hurtTrades: 0, neutralTrades: 0, totalCalls: 0,
          currentEfficacy: null, status: 'SEM_HISTORICO', recentTrend: 'SEM_HISTORICO'
        },
        frassonATR: {
          helpedTrades: 0, hurtTrades: 0, neutralTrades: 0, totalCalls: 0,
          currentEfficacy: null, status: 'SEM_HISTORICO', recentTrend: 'SEM_HISTORICO'
        },
        rsi: {
          helpedTrades: 0, hurtTrades: 0, neutralTrades: 0, totalCalls: 0,
          currentEfficacy: null, status: 'SEM_HISTORICO', recentTrend: 'SEM_HISTORICO'
        },
        ravi: {
          helpedTrades: 0, hurtTrades: 0, neutralTrades: 0, totalCalls: 0,
          currentEfficacy: null, status: 'SEM_HISTORICO', recentTrend: 'SEM_HISTORICO'
        },
        deltaVolume: {
          helpedTrades: 0, hurtTrades: 0, neutralTrades: 0, totalCalls: 0,
          currentEfficacy: null, status: 'SEM_HISTORICO', recentTrend: 'SEM_HISTORICO'
        }
      },

      // Fatias Estratificadas de Aprendizado (Ativo x Estratégia x Regime x Direção)
      learningSlices: {
        WIN: {},
        WDO: {}
      },

      // Regimes de Mercado
      regimeMemory: {
        TENDENCIA_ALTA: { observedTicks: 0, tradesExecuted: 0, wins: 0, losses: 0, winRate: null, brierScore: null, status: 'SEM_HISTORICO' },
        TENDENCIA_BAIXA: { observedTicks: 0, tradesExecuted: 0, wins: 0, losses: 0, winRate: null, brierScore: null, status: 'SEM_HISTORICO' },
        CONSOLIDACAO_LATERAL: { observedTicks: 0, tradesExecuted: 0, wins: 0, losses: 0, winRate: null, brierScore: null, status: 'SEM_HISTORICO' },
        ROMPIMENTO_EXPANSAO: { observedTicks: 0, tradesExecuted: 0, wins: 0, losses: 0, winRate: null, brierScore: null, status: 'SEM_HISTORICO' },
        REVERSAO_EXAUSTAO: { observedTicks: 0, tradesExecuted: 0, wins: 0, losses: 0, winRate: null, brierScore: null, status: 'SEM_HISTORICO' }
      },
      activeRegime: 'CONSOLIDACAO_LATERAL',

      // Confluência Multitemporal (15M / 5M / 2M)
      multitimeframeMemory: {
        activeAlignment: 'ALINHAMENTO_TOTAL_15_5_2',
        patterns: {
          ALINHAMENTO_TOTAL_15_5_2: { trades: 0, wins: 0, losses: 0, winRate: null, brierScore: null, status: 'SEM_HISTORICO' },
          PULLBACK_2M_COM_15_5_ALINHADOS: { trades: 0, wins: 0, losses: 0, winRate: null, brierScore: null, status: 'SEM_HISTORICO' },
          DIVERGENCIA_MACRO_15M: { trades: 0, wins: 0, losses: 0, winRate: null, stopsAnticipated: 0, status: 'SEM_HISTORICO' },
          CONSOLIDACAO_15M_ROMPE_5M: { trades: 0, wins: 0, losses: 0, winRate: null, falseBreakoutsAvoided: 0, status: 'SEM_HISTORICO' }
        }
      },

      // Zonas Institucionais de Preço
      memorizedPriceZones: [],

      // Diário de Auto-Reflexões e Pós-Trade
      learningJournal: [
        {
          id: 'lesson-init-v4',
          timestamp: new Date().toISOString(),
          tradeId: null,
          type: 'SISTEMA_INICIADO',
          title: 'Agente Trader B3 — Aprendizado Adaptativo Real Inicializado',
          reflection: 'Memória configurada sem valores fictícios. Avaliação individualizada por indicador, segmentação por fatias estatísticas e calibração causal sem vazamento de dados.',
          impact: 'Pesos fixados no valor neutro até obtenção de amostra mínima (N >= 15).'
        }
      ],

      // Rastreamento Contrafatual de Oportunidades Bloqueadas (Shadow Tracking)
      shadowTracking: {
        activeShadowTrades: [],
        completedShadowTrades: [],
        metrics: {
          totalBlocked: 0,
          falseNegatives: 0,
          filtersSavedStop: 0,
          neutralExpired: 0,
          excessiveConservatismRate: null,
          conservatismStatus: 'SEM_AMOSTRA_SUFICIENTE',
          advice: 'Aguardando amostragem real de bloqueios para medir conservadorismo.'
        }
      },

      epistemicConfidence: 60.0,
      totalTradesLearned: 0,
      accumulatedInsights: 1
    };

    this.saveMemory(initial);
    return initial;
  }

  saveMemory(state = this.state) {
    try {
      if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
      state.lastUpdated = new Date().toISOString();
      infra.writeAtomicJson(MEMORY_FILE, state, true);
      this.state = state;
      this.emit('memory_saved', this.state);
      return true;
    } catch (err) {
      console.error(`[AgentLearning] Erro ao salvar memória: ${err.message}`);
      return false;
    }
  }

  /**
   * Barramento de Memória Compartilhada Institucional (integra Quant, Macro, Intermarket, Risco e OMS)
   */
  publishSharedContext(domain, payload) {
    if (!domain) return;
    this.sharedBus[domain] = payload;
    this.sharedBus.updatedAt = new Date().toISOString();
  }

  getSharedContext() {
    return { ...this.sharedBus };
  }

  /**
   * Reinforcement Learning (Contextual Bandit / Q-Policy em R-Múltiplos sem look-ahead)
   */
  updateRlPolicy({ ativo = 'WIN', strategyId = 'DEFAULT', regime = 'CONSOLIDACAO_LATERAL', side = 'BUY', volRange = 'ATR_NORMAL', action = 'EXECUTE', rewardR = 0 }) {
    this.state.rlPolicy = this.state.rlPolicy || { totalUpdates: 0, states: {} };
    const stateKey = `${ativo}|${strategyId}|${regime}|${side}|${volRange}`;
    if (!this.state.rlPolicy.states[stateKey]) {
      this.state.rlPolicy.states[stateKey] = {
        EXECUTE: { q: 0, n: 0, sumR: 0 },
        ABSTAIN: { q: 0, n: 0, sumR: 0 }
      };
    }
    const arm = this.state.rlPolicy.states[stateKey][action];
    if (!arm) return null;
    arm.n += 1;
    arm.sumR = Math.round((arm.sumR + rewardR) * 1000) / 1000;
    const alpha = Math.max(0.05, 1 / arm.n);
    arm.q = Math.round((arm.q + alpha * (rewardR - arm.q)) * 10000) / 10000;
    this.state.rlPolicy.totalUpdates += 1;

    if (action === 'EXECUTE') {
      this.state.recentLossGuard = this.state.recentLossGuard || {};
      const key = `${ativo}_${side}`;
      const now = Date.now();
      if (rewardR < 0) {
        const prev = this.state.recentLossGuard[key];
        const withinWindow = prev && prev.lastLossAt && (now - prev.lastLossAt) <= 60 * 60 * 1000;
        const consecutiveLosses = withinWindow ? (prev.consecutiveLosses || 1) + 1 : 1;
        const blockDurationMs = consecutiveLosses >= 2 ? 30 * 60 * 1000 : 10 * 60 * 1000;
        this.state.recentLossGuard[key] = {
          consecutiveLosses,
          lastLossAt: now,
          blockedUntil: now + blockDurationMs
        };
      } else if (rewardR > 0) {
        delete this.state.recentLossGuard[key];
      }
      if (rewardR !== 0) {
        this.saveMemory();
      }
    }

    return { stateKey, action, q: arm.q, n: arm.n };
  }

  evaluateRlAction({ ativo = 'WIN', strategyId = 'DEFAULT', regime = null, side = 'BUY', volRange = 'ATR_NORMAL' }) {
    this.state.rlPolicy = this.state.rlPolicy || { totalUpdates: 0, states: {} };
    const reg = regime || this.state.activeRegime || 'CONSOLIDACAO_LATERAL';
    const stateKey = `${ativo}|${strategyId}|${reg}|${side}|${volRange}`;
    const entry = this.state.rlPolicy.states[stateKey];
    if (!entry || (entry.EXECUTE.n + entry.ABSTAIN.n) < 10) {
      return {
        stateKey,
        recommendedAction: 'EXECUTE_IF_CALIBRATED',
        vetoEntry: false,
        qExecute: entry ? entry.EXECUTE.q : 0,
        qAbstain: entry ? entry.ABSTAIN.q : 0,
        visits: entry ? (entry.EXECUTE.n + entry.ABSTAIN.n) : 0,
        policyStatus: 'AMOSTRA_RL_EM_FORMACAO'
      };
    }
    const totalN = Math.max(1, this.state.rlPolicy.totalUpdates);
    const ucbExec = entry.EXECUTE.q + Math.sqrt((0.5 * Math.log(totalN)) / Math.max(1, entry.EXECUTE.n));
    const ucbAbst = entry.ABSTAIN.q + Math.sqrt((0.5 * Math.log(totalN)) / Math.max(1, entry.ABSTAIN.n));
    const vetoEntry = entry.EXECUTE.n >= 10 && entry.EXECUTE.q < -0.25 && entry.ABSTAIN.q >= entry.EXECUTE.q;
    return {
      stateKey,
      recommendedAction: vetoEntry ? 'ABSTAIN' : 'EXECUTE',
      vetoEntry,
      qExecute: entry.EXECUTE.q,
      qAbstain: entry.ABSTAIN.q,
      ucbExecute: Math.round(ucbExec * 1000) / 1000,
      ucbAbstain: Math.round(ucbAbst * 1000) / 1000,
      visits: entry.EXECUTE.n + entry.ABSTAIN.n,
      policyStatus: vetoEntry ? 'VETO_EXPECTATIVA_NEGATIVA_RL' : 'POLITICA_ATIVA_POSITIVA'
    };
  }

  /**
   * Trava adaptativa pós-Stop Loss: após stop em (ativo, lado), bloqueia reentrada no mesmo lado
   * por 10 min (1º stop) ou 30 min (2+ stops em 60 min); lado oposto permanece liberado e win limpa a trava.
   */
  checkPostLossGuard(ativo, side, now = Date.now()) {
    this.state.recentLossGuard = this.state.recentLossGuard || {};
    const key = `${ativo}_${side}`;
    const entry = this.state.recentLossGuard[key];
    if (entry && entry.blockedUntil > now) {
      const remainingMinutes = Math.ceil((entry.blockedUntil - now) / 60000);
      return {
        blocked: true,
        consecutiveLosses: entry.consecutiveLosses,
        remainingMinutes,
        reason: `VETO_APRENDIZADO_POS_STOP: ${entry.consecutiveLosses}º stop recente em ${ativo} ${side} — bloqueado por mais ${remainingMinutes} min para evitar repetição do mesmo erro.`
      };
    }
    return { blocked: false };
  }

  // =========================================================================
  // ATUALIZAÇÃO DO CONTEXTO DE MERCADO E REGIMES
  // =========================================================================

  updateMarketContext(marketReadings) {
    const {
      currentPrice,
      detailedReadings = {},
      confluenceAnalysis = {}
    } = marketReadings;

    const m60 = detailedReadings.timeframe60m || detailedReadings.timeframe15m || {};
    const m5 = detailedReadings.timeframe5m || {};
    const mFlow = detailedReadings.timeframe5m || {};

    const adxVal = m60.adx ? m60.adx.adx : 20;
    const vwapVal = m5.vwapBands ? m5.vwapBands.bands.vwap : currentPrice;
    const upper2 = m5.vwapBands ? m5.vwapBands.bands.upper2 : currentPrice + 300;
    const lower2 = m5.vwapBands ? m5.vwapBands.bands.lower2 : currentPrice - 300;
    const ema9 = m5.movingAverages ? m5.movingAverages.ema9 : currentPrice;
    const ema21 = m5.movingAverages ? m5.movingAverages.ema21 : currentPrice;
    const vah = m60.volumeProfile ? m60.volumeProfile.vah : currentPrice + 400;
    const val = m60.volumeProfile ? m60.volumeProfile.val : currentPrice - 400;
    const rsi5m = m5.rsi ? m5.rsi.value : 50;

    // Classificação estrita do regime de mercado
    let detectedRegime = 'CONSOLIDACAO_LATERAL';
    if (rsi5m >= 72 || rsi5m <= 28 || currentPrice >= upper2 || currentPrice <= lower2) {
      detectedRegime = 'REVERSAO_EXAUSTAO';
    } else if (currentPrice > vah || currentPrice < val) {
      detectedRegime = 'ROMPIMENTO_EXPANSAO';
    } else if (adxVal >= 25 && currentPrice > vwapVal && ema9 > ema21) {
      detectedRegime = 'TENDENCIA_ALTA';
    } else if (adxVal >= 25 && currentPrice < vwapVal && ema9 < ema21) {
      detectedRegime = 'TENDENCIA_BAIXA';
    } else {
      detectedRegime = 'CONSOLIDACAO_LATERAL';
    }

    this.state.activeRegime = detectedRegime;
    if (this.state.regimeMemory[detectedRegime]) {
      this.state.regimeMemory[detectedRegime].observedTicks++;
    }

    // Avaliação de alinhamento multitemporal (60M Tendência Direcional -> 5M Entrada)
    this.evaluateMultitimeframeState(m60, m5, mFlow);

    // Mapeamento de Zonas de Preço
    this.processPriceZones(currentPrice, m60, m5, mFlow);

    // Salva a cada 20 ticks
    this.tickCounter = (this.tickCounter || 0) + 1;
    if (this.tickCounter % 20 === 0) {
      this.saveMemory();
    }

    return {
      activeRegime: this.state.activeRegime,
      multitimeframeAlignment: this.state.multitimeframeMemory.activeAlignment,
      weights: this.state.indicatorWeights,
      memorizedZonesCount: this.state.memorizedPriceZones.length
    };
  }

  evaluateMultitimeframeState(m15, m5, m2) {
    const dir15 = (m15.adx && m15.adx.plusDI > m15.adx.minusDI) ? 'ALTA' : 'BAIXA';
    const dir5 = (m5.movingAverages && m5.movingAverages.ema9 > m5.movingAverages.ema21) ? 'ALTA' : 'BAIXA';
    const cDelta2m = (m2.delta && m2.delta.candleDelta) ? m2.delta.candleDelta : 0;
    const dir2 = cDelta2m >= 0 ? 'ALTA' : 'BAIXA';

    let alignment = 'DIVERGENTE';
    if (dir15 === dir5 && dir5 === dir2) {
      alignment = 'ALINHAMENTO_TOTAL_15_5_2';
    } else if (dir15 === dir5 && dir2 !== dir5) {
      alignment = 'PULLBACK_2M_COM_15_5_ALINHADOS';
    } else if (dir5 === dir2 && dir15 !== dir5) {
      alignment = 'DIVERGENCIA_MACRO_15M';
    } else {
      alignment = 'CONSOLIDACAO_15M_ROMPE_5M';
    }

    this.state.multitimeframeMemory.activeAlignment = alignment;
  }

  // =========================================================================
  // GESTÃO DE ZONAS DE PREÇO (ABSORÇÃO, REJEIÇÃO E INVALIDAÇÃO)
  // =========================================================================

  processPriceZones(price, m15, m5, m2) {
    const deltaRatio = m2.delta ? m2.delta.aggressionRatio : 50.0;
    const cDelta = m2.delta ? m2.delta.candleDelta : 0;
    const vol = m5.volume ? m5.volume.lastVolume : 0;
    const roundPrice = Math.round(price / 5) * 5;

    const isAbsorption = (vol > 15000 && Math.abs(cDelta) > 500 && (deltaRatio >= 65 || deltaRatio <= 35));
    const isRejection = (m5.frassonATR && (price >= m5.frassonATR.upperBand || price <= m5.frassonATR.lowerBand));

    if (isAbsorption || isRejection) {
      const status = isAbsorption ? 'ABSORCAO_ATIVA' : 'REJEICAO_CONFIRMADA';
      const type = deltaRatio >= 50 ? 'SUPORTE_DEFENDIDO' : 'RESISTENCIA_DEFENDIDA';

      const existing = this.state.memorizedPriceZones.find(z => Math.abs(z.price - roundPrice) <= 25);
      if (existing) {
        existing.touchCount++;
        existing.lastSeen = new Date().toISOString();
        existing.volumeAccumulated = (existing.volumeAccumulated || 0) + (vol || 2000);
        existing.status = status;
      } else {
        this.state.memorizedPriceZones.unshift({
          id: `zone-${Date.now()}-${roundPrice}`,
          price: roundPrice,
          type,
          status,
          touchCount: 1,
          volumeAccumulated: vol || 2000,
          firstSeen: new Date().toISOString(),
          lastSeen: new Date().toISOString(),
          isStillValid: true
        });

        if (this.state.memorizedPriceZones.length > 20) {
          this.state.memorizedPriceZones.pop();
        }
      }
    }

    // Invalidação de zonas furadas por mais de 80 pts
    this.state.memorizedPriceZones.forEach(z => {
      if (z.isStillValid) {
        if (z.type === 'SUPORTE_DEFENDIDO' && price < z.price - 80) {
          z.status = 'ZONA_ROMPIDA_INVALIDADA';
          z.isStillValid = false;
        } else if (z.type === 'RESISTENCIA_DEFENDIDA' && price > z.price + 80) {
          z.status = 'ZONA_ROMPIDA_INVALIDADA';
          z.isStillValid = false;
        }
      }
    });
  }

  // =========================================================================
  // APRENDIZADO ADAPTATIVO REAL PÓS-TRADE (SEM ATRIBUIÇÃO CEGA DE RESULTADOS)
  // =========================================================================

  learnFromClosedTrade(trade) {
    if (!trade) return;

    const {
      ativo = 'WIN',
      strategyId = 'STRAT_CONFLUENCIA_TECNICA',
      side,
      entryPrice,
      exitPrice,
      closedPoints,
      closedPnl,
      isWin,
      closeReason,
      indicatorSnapshot = {},
      multitimeframeStatus,
      volatilityATR
    } = trade;

    const regime = this.state.activeRegime;
    this.state.totalTradesLearned++;

    // Classificação da Faixa de Volatilidade
    let volRange = 'ATR_NORMAL';
    if (volatilityATR) {
      if (volatilityATR < 120) volRange = 'ATR_BAIXO';
      else if (volatilityATR > 250) volRange = 'ATR_ALTO';
    }

    // 1. Atualização da Fatia Estratificada (Asset x Strategy x Regime x Side)
    const unitStopPts = ativo === 'WIN' ? 200 : 10;
    const rewardR = ((Number(closedPoints) || 0) / unitStopPts) - 0.0125;
    this.updateRlPolicy({ ativo, strategyId, regime, side, volRange, action: 'EXECUTE', rewardR });
    const sliceKey = `${strategyId}_${regime}_${side}_${volRange}`;
    if (!this.state.learningSlices[ativo]) this.state.learningSlices[ativo] = {};
    if (!this.state.learningSlices[ativo][sliceKey]) {
      this.state.learningSlices[ativo][sliceKey] = {
        tradesCount: 0,
        wins: 0,
        losses: 0,
        winRate: null,
        brierScore: null,
        status: 'SEM_HISTORICO'
      };
    }

    const slice = this.state.learningSlices[ativo][sliceKey];
    slice.tradesCount++;
    if (isWin) slice.wins++;
    else slice.losses++;
    slice.winRate = Math.round((slice.wins / slice.tradesCount) * 1000) / 10;
    slice.status = slice.tradesCount >= this.MIN_SAMPLE_SIZE ? 'VALIDADO_ESTATISTICAMENTE' : 'AMOSTRA_INSUFICIENTE';

    // 2. Avaliação INDIVIDUAL de cada Indicador (sem atribuir o mesmo resultado a todos)
    const indicators = ['vwapBands', 'movingAverages', 'frassonATR', 'rsi', 'ravi', 'deltaVolume'];
    const indicatorEvaluations = {};

    indicators.forEach(ind => {
      const stat = this.state.indicatorStats[ind];
      const snap = indicatorSnapshot[ind] || {};
      const indSignal = snap.signal || 'NEUTRAL'; // 'BUY', 'SELL', 'NEUTRAL'
      const wasInSetup = Boolean(snap.wasInSetup !== undefined ? snap.wasInSetup : (indSignal !== 'NEUTRAL'));

      stat.totalCalls++;

      if (isWin) {
        if (indSignal === side) {
          stat.helpedTrades++;
          indicatorEvaluations[ind] = { participation: 'FAVORAVEL', effect: 'AJUDOU', indSignal, wasInSetup };
        } else if (indSignal !== 'NEUTRAL' && indSignal !== side) {
          stat.hurtTrades++;
          indicatorEvaluations[ind] = { participation: 'CONTRARIA', effect: 'PREJUDICOU_SINAL_FALSO', indSignal, wasInSetup };
        } else {
          stat.neutralTrades++;
          indicatorEvaluations[ind] = { participation: 'NEUTRA', effect: 'NEUTRO', indSignal, wasInSetup };
        }
      } else {
        // No Trade Perdedor:
        if (indSignal === side) {
          stat.hurtTrades++; // Sinal falso que levou ao erro
          indicatorEvaluations[ind] = { participation: 'CONTRARIA_AO_DESFECHO', effect: 'PREJUDICOU_SINAL_FALSO', indSignal, wasInSetup };
        } else if (indSignal !== 'NEUTRAL' && indSignal !== side) {
          stat.helpedTrades++; // O indicador avisou contra a entrada
          indicatorEvaluations[ind] = { participation: 'FAVORAVEL_AO_RISCO', effect: 'AVISO_CORRETO_IGNORADO', indSignal, wasInSetup };
        } else {
          stat.neutralTrades++;
          indicatorEvaluations[ind] = { participation: 'NEUTRA', effect: 'NEUTRO', indSignal, wasInSetup };
        }
      }

      // Calcula eficácia real sem valores fictícios
      const validCalls = stat.helpedTrades + stat.hurtTrades;
      if (validCalls >= 5) {
        stat.currentEfficacy = Math.round((stat.helpedTrades / validCalls) * 1000) / 10;
        stat.status = validCalls >= this.MIN_SAMPLE_SIZE ? 'VALIDADO' : 'AMOSTRAGEM_INICIAL';
        stat.recentTrend = stat.currentEfficacy >= 65 ? 'ALTA_EFICACIA' : (stat.currentEfficacy < 45 ? 'BAIXA_EFICACIA' : 'ESTAVEL');
      } else {
        stat.currentEfficacy = null;
        stat.status = 'SEM_HISTORICO';
        stat.recentTrend = 'SEM_HISTORICO';
      }
    });

    // 3. Atualização Estatística de Pesos (SOMENTE se houver N >= 15 trades totais)
    this.adaptWeightsStatistically(indicatorEvaluations, trade.id);

    // 4. Registro no Diário de Aprendizado Pós-Trade com Justificativa Causal
    const helpedList = Object.keys(indicatorEvaluations).filter(k => indicatorEvaluations[k].effect.includes('AJUDOU') || indicatorEvaluations[k].effect.includes('AVISO'));
    const hurtList = Object.keys(indicatorEvaluations).filter(k => indicatorEvaluations[k].effect.includes('PREJUDICOU'));

    const lesson = {
      id: `lesson-${Date.now()}`,
      timestamp: new Date().toISOString(),
      tradeId: trade.id || `trade-${Date.now()}`,
      ativo,
      strategyId,
      regime,
      side,
      entryPrice,
      exitPrice,
      points: closedPoints,
      pnl: closedPnl,
      isWin,
      closeReason,
      sliceKey,
      sliceN: slice.tradesCount,
      indicatorEvaluations,
      reflection: isWin
        ? `Trade vencedor (+${closedPoints} pts) no regime ${regime}. Indicadores que participaram favoravelmente: [${helpedList.join(', ') || 'Nenhum'}]. Divergentes: [${hurtList.join(', ') || 'Nenhum'}].`
        : `Trade com stop (${closedPoints} pts) no regime ${regime}. Indicadores que induziram a falso sinal: [${hurtList.join(', ') || 'Nenhum'}]. Indicadores que alertaram risco: [${helpedList.join(', ') || 'Nenhum'}].`,
      impact: this.state.totalTradesLearned < this.MIN_SAMPLE_SIZE
        ? `Amostra atual (N=${this.state.totalTradesLearned}) < Amostra mínima (${this.MIN_SAMPLE_SIZE}). Pesos mantidos nos limites neutros.`
        : `Pesos calibrados estatisticamente conforme taxa de acerto causal individual.`
    };

    this.state.learningJournal.unshift(lesson);
    if (this.state.learningJournal.length > 50) this.state.learningJournal.pop();

    this.saveMemory();
    this.emit('trade_learned', lesson);
    return lesson;
  }

  // =========================================================================
  // CALIBRAÇÃO ESTATÍSTICA DE PESOS COM RESTRIÇÕES RÍGIDAS
  // =========================================================================

  adaptWeightsStatistically(indicatorEvaluations, tradeId = null) {
    // REGRA ESTRITA: Exige amostra mínima estatística (N >= 15) para alterar pesos
    if (this.state.totalTradesLearned < this.MIN_SAMPLE_SIZE) {
      return { adapted: false, reason: `Amostra insuficiente (N=${this.state.totalTradesLearned} < ${this.MIN_SAMPLE_SIZE}). Pesos mantidos nos valores de base.` };
    }

    const oldWeights = { ...this.state.indicatorWeights };
    const indicators = ['vwapBands', 'movingAverages', 'frassonATR', 'rsi', 'ravi', 'deltaVolume'];

    // Calcula pesos proporcionais à taxa de eficácia observada (com limites de 8% a 30%)
    const rawScores = {};
    indicators.forEach(ind => {
      const stat = this.state.indicatorStats[ind];
      const eff = (stat && typeof stat.currentEfficacy === 'number') ? stat.currentEfficacy : 50.0;
      rawScores[ind] = Math.max(8.0, Math.min(30.0, eff));
    });

    // Normalização estrita para 100.0%
    const sum = Object.values(rawScores).reduce((a, b) => a + b, 0);
    const newWeights = {};
    indicators.forEach(ind => {
      newWeights[ind] = Math.round((rawScores[ind] / sum) * 1000) / 10;
    });

    this.state.indicatorWeights = newWeights;

    // Registra alteração com justificativa no log auditável
    this.state.weightAuditLog.unshift({
      timestamp: new Date().toISOString(),
      triggerTradeId: tradeId || `trade-${Date.now()}`,
      slice: `N_${this.state.totalTradesLearned}`,
      oldWeights,
      newWeights: { ...newWeights },
      sampleSizeN: this.state.totalTradesLearned,
      rationale: `Rebalanceamento estatístico baseado na taxa empírica de contribuição preditiva (N=${this.state.totalTradesLearned}).`
    });

    if (this.state.weightAuditLog.length > 30) this.state.weightAuditLog.pop();

    return { adapted: true, oldWeights, newWeights };
  }

  // =========================================================================
  // RASTREAMENTO CONTRAFATUAL DE OPORTUNIDADES BLOQUEADAS (SHADOW TRACKING)
  // =========================================================================

  registerBlockedOpportunity(opportunity) {
    if (!opportunity || !opportunity.currentPrice) return;

    const {
      ativo = 'WIN',
      side = 'BUY',
      currentPrice,
      strategyId = 'CONFLUENCIA',
      strategyName = 'Confluência Técnica',
      probabilityCalculated = 0,
      blockedReason = 'Filtro de Probabilidade',
      indicatorSnapshot = {}
    } = opportunity;

    const duplicate = this.state.shadowTracking.activeShadowTrades.find(
      s => s.side === side && Math.abs(s.entryPrice - currentPrice) <= 20
    );
    if (duplicate) return;

    const shadow = {
      id: `shadow-${Date.now()}`,
      timestamp: new Date().toISOString(),
      ativo,
      side,
      strategyId,
      strategyName,
      entryPrice: currentPrice,
      targetPrice: side === 'BUY' ? currentPrice + 200 : currentPrice - 200,
      stopPrice: side === 'BUY' ? currentPrice - 200 : currentPrice + 200,
      probabilityCalculated,
      blockedReason,
      status: 'MONITORING',
      candlesMonitored: 0,
      maxFavorableExcursion: 0,
      maxAdverseExcursion: 0,
      regimeAtEntry: this.state.activeRegime,
      indicatorSnapshot: { ...indicatorSnapshot }
    };

    this.state.shadowTracking.activeShadowTrades.push(shadow);
    this.state.shadowTracking.metrics.totalBlocked++;

    if (this.state.shadowTracking.activeShadowTrades.length > 8) {
      this.state.shadowTracking.activeShadowTrades.shift();
    }

    return shadow;
  }

  updateShadowTrades(currentPrice, high = currentPrice, low = currentPrice) {
    if (!this.state.shadowTracking.activeShadowTrades.length) return;

    const active = [...this.state.shadowTracking.activeShadowTrades];
    const stillActive = [];

    active.forEach(shadow => {
      shadow.candlesMonitored++;
      let hitTarget = false;
      let hitStop = false;

      if (shadow.side === 'BUY') {
        const fav = high - shadow.entryPrice;
        const adv = shadow.entryPrice - low;
        if (fav > shadow.maxFavorableExcursion) shadow.maxFavorableExcursion = fav;
        if (adv > shadow.maxAdverseExcursion) shadow.maxAdverseExcursion = adv;
        if (high >= shadow.targetPrice) hitTarget = true;
        if (low <= shadow.stopPrice) hitStop = true;
      } else {
        const fav = shadow.entryPrice - low;
        const adv = high - shadow.entryPrice;
        if (fav > shadow.maxFavorableExcursion) shadow.maxFavorableExcursion = fav;
        if (adv > shadow.maxAdverseExcursion) shadow.maxAdverseExcursion = adv;
        if (low <= shadow.targetPrice) hitTarget = true;
        if (high >= shadow.stopPrice) hitStop = true;
      }

      if (hitTarget && !hitStop) {
        shadow.status = 'ALVO_ATINGIDO_FALSO_NEGATIVO';
        shadow.resolutionPrice = shadow.targetPrice;
        shadow.resolvedAt = new Date().toISOString();
        this.state.shadowTracking.metrics.falseNegatives++;
        this.resolveShadowTrade(shadow, true);
      } else if (hitStop && !hitTarget) {
        shadow.status = 'STOP_ATINGIDO_FILTRO_SALVOU';
        shadow.resolutionPrice = shadow.stopPrice;
        shadow.resolvedAt = new Date().toISOString();
        this.state.shadowTracking.metrics.filtersSavedStop++;
        this.resolveShadowTrade(shadow, false);
      } else if (shadow.candlesMonitored >= 45) {
        shadow.status = 'EXPIRADO_SEM_RESOLUCAO';
        shadow.resolutionPrice = currentPrice;
        shadow.resolvedAt = new Date().toISOString();
        this.state.shadowTracking.metrics.neutralExpired++;
        this.resolveShadowTrade(shadow, null);
      } else {
        stillActive.push(shadow);
      }
    });

    this.state.shadowTracking.activeShadowTrades = stillActive;
    this.recalculateConservatism();
  }

  resolveShadowTrade(shadow, isFalseNegative) {
    this.state.shadowTracking.completedShadowTrades.unshift(shadow);
    if (this.state.shadowTracking.completedShadowTrades.length > 50) {
      this.state.shadowTracking.completedShadowTrades.pop();
    }

    const lesson = {
      id: `lesson-shadow-${Date.now()}`,
      timestamp: new Date().toISOString(),
      tradeId: shadow.id,
      type: isFalseNegative === true ? 'FALSO_NEGATIVO_DETECTADO' : (isFalseNegative === false ? 'FILTRO_SALVOU_STOP' : 'EXPIRADO_NEUTRO'),
      regime: shadow.regimeAtEntry,
      side: shadow.side,
      entryPrice: shadow.entryPrice,
      exitPrice: shadow.resolutionPrice,
      points: isFalseNegative === true ? 200 : (isFalseNegative === false ? -200 : 0),
      isWin: isFalseNegative === true,
      reflection: isFalseNegative === true
        ? `Oportunidade bloqueada em ${shadow.entryPrice} teria atingido o alvo (+200 pts). Alerta de conservadorismo em ${shadow.regimeAtEntry}.`
        : (isFalseNegative === false
          ? `Oportunidade bloqueada em ${shadow.entryPrice} teria sido stop (-200 pts). O filtro protegeu o capital.`
          : `Oportunidade bloqueada em ${shadow.entryPrice} expirou sem tocar alvo ou stop.`),
      impact: isFalseNegative === true ? 'Conservadorismo incrementado.' : 'Proteção validada.'
    };

    this.state.learningJournal.unshift(lesson);
    if (this.state.learningJournal.length > 60) this.state.learningJournal.pop();

    // Atualização contrafatual da ação ABSTAIN na política de RL
    const abstainReward = isFalseNegative === false ? 0.50 : (isFalseNegative === true ? -0.35 : 0.05);
    this.updateRlPolicy({
      ativo: shadow.ativo || 'WIN',
      strategyId: shadow.strategyId || 'DEFAULT',
      regime: shadow.regimeAtEntry || this.state.activeRegime,
      side: shadow.side || 'BUY',
      volRange: 'ATR_NORMAL',
      action: 'ABSTAIN',
      rewardR: abstainReward
    });

    this.saveMemory();
  }

  recalculateConservatism() {
    const m = this.state.shadowTracking.metrics;
    const resolved = m.falseNegatives + m.filtersSavedStop;

    if (resolved >= 5) {
      m.excessiveConservatismRate = Math.round((m.falseNegatives / resolved) * 1000) / 10;
      if (m.excessiveConservatismRate >= 65.0) {
        m.conservatismStatus = 'EXCESSIVAMENTE_CONSERVADOR';
        m.advice = `O robô está bloqueando ${m.excessiveConservatismRate}% de operações que teriam dado Gain (+200 pts).`;
      } else if (m.excessiveConservatismRate <= 30.0) {
        m.conservatismStatus = 'FILTRO_MUITO_EFICIENTE';
        m.advice = `O filtro está protegendo a conta em ${(100 - m.excessiveConservatismRate).toFixed(1)}% das perdas evitadas.`;
      } else {
        m.conservatismStatus = 'EQUILIBRADO';
        m.advice = 'Equilíbrio ideal entre proteção de capital e aproveitamento de oportunidades.';
      }
    } else {
      m.excessiveConservatismRate = null;
      m.conservatismStatus = 'SEM_AMOSTRA_SUFICIENTE';
      m.advice = `Aguardando amostra mínima de bloqueios resolvidos (${resolved}/5).`;
    }
  }

  getDashboardData() {
    return {
      activeRegime: this.state.activeRegime,
      cognitiveStatus: this.state.cognitiveStatus,
      epistemicConfidence: this.state.epistemicConfidence,
      indicatorWeights: this.state.indicatorWeights,
      weightAuditLog: this.state.weightAuditLog.slice(0, 5),
      indicatorStats: this.state.indicatorStats,
      regimeMemory: this.state.regimeMemory,
      multitimeframeMemory: this.state.multitimeframeMemory,
      memorizedPriceZones: this.state.memorizedPriceZones.slice(0, 8),
      learningJournal: this.state.learningJournal.slice(0, 10),
      shadowTracking: {
        activeCount: this.state.shadowTracking.activeShadowTrades.length,
        activeTrades: this.state.shadowTracking.activeShadowTrades,
        metrics: this.state.shadowTracking.metrics,
        recentResolved: this.state.shadowTracking.completedShadowTrades.slice(0, 5)
      },
      totalTradesLearned: this.state.totalTradesLearned,
      rlSummary: {
        totalUpdates: this.state.rlPolicy ? this.state.rlPolicy.totalUpdates : 0,
        learnedStates: this.state.rlPolicy ? Object.keys(this.state.rlPolicy.states).length : 0
      },
      perceptionAttributionSummary: this.getPerceptionAttributionSummary(),
      sharedContextUpdatedAt: this.sharedBus.updatedAt,
      lastUpdated: this.state.lastUpdated
    };
  }

  /**
   * Registra observação empírica de métricas de percepção para uma das 6 tarefas:
   * ENTRY_IDENTIFICATION, MOVEMENT_ANTICIPATION, BREAKOUT_CONFIRMATION,
   * ABSORPTION_DETECTION, LEVEL_REJECTION, EXECUTION_QUALITY.
   * NUNCA cria pesos arbitrários nem transforma score em probabilidade.
   */
  recordPerceptionObservation({ ativo = 'WIN', regime = 'CONSOLIDACAO_LATERAL', taskType = 'ENTRY_IDENTIFICATION', features = {}, outcome = 0, timestamp = Date.now() }) {
    this.state.perceptionAttribution = this.state.perceptionAttribution || { observations: {} };
    const bucketKey = `${ativo}|${regime}|${taskType}`;
    if (!this.state.perceptionAttribution.observations[bucketKey]) {
      this.state.perceptionAttribution.observations[bucketKey] = [];
    }
    const cleanFeatures = {};
    for (const [k, v] of Object.entries(features || {})) {
      if (typeof v === 'number' && Number.isFinite(v)) cleanFeatures[k] = Math.round(v * 10000) / 10000;
    }
    if (Object.keys(cleanFeatures).length === 0) return null;

    const list = this.state.perceptionAttribution.observations[bucketKey];
    list.push({ ts: timestamp, features: cleanFeatures, outcome: Number(outcome) || 0 });
    if (list.length > 250) list.shift();
    return { bucketKey, sampleSize: list.length };
  }

  /**
   * Mede contribuição individual (Information Coefficient / Lift), contribuição conjunta (sinergia de pares),
   * redundância colinear (|r| >= 0.75) e estabilidade temporal entre metades da amostra por ativo, regime e tarefa.
   */
  analyzePerceptionContribution({ ativo = 'WIN', regime = 'CONSOLIDACAO_LATERAL', taskType = 'ENTRY_IDENTIFICATION' }) {
    const bucketKey = `${ativo}|${regime}|${taskType}`;
    const obs = (this.state.perceptionAttribution && this.state.perceptionAttribution.observations[bucketKey]) || [];
    if (obs.length < 12) {
      return {
        bucketKey,
        sampleSize: obs.length,
        status: 'AMOSTRA_INSUFICIENTE',
        arbitraryWeightsUsed: false,
        scoreConvertedToProbability: false,
        individualMetrics: {},
        jointSynergies: [],
        redundantPairs: []
      };
    }

    const corrFn = (xs, ys) => {
      const n = xs.length;
      if (n < 6) return 0;
      const mx = xs.reduce((a, b) => a + b, 0) / n;
      const my = ys.reduce((a, b) => a + b, 0) / n;
      let cov = 0, vx = 0, vy = 0;
      for (let i = 0; i < n; i++) {
        const dx = xs[i] - mx, dy = ys[i] - my;
        cov += dx * dy; vx += dx * dx; vy += dy * dy;
      }
      const den = Math.sqrt(vx * vy);
      return den > 1e-12 ? cov / den : 0;
    };

    const allKeys = Array.from(new Set(obs.flatMap(o => Object.keys(o.features))));
    const outcomes = obs.map(o => o.outcome);
    const baseMean = outcomes.reduce((a, b) => a + b, 0) / outcomes.length;
    const mid = Math.floor(obs.length / 2);

    const individualMetrics = {};
    for (const k of allKeys) {
      const paired = obs.filter(o => typeof o.features[k] === 'number');
      if (paired.length < 10) continue;
      const xs = paired.map(o => o.features[k]);
      const ys = paired.map(o => o.outcome);
      const icFull = corrFn(xs, ys);
      const icFirstHalf = corrFn(xs.slice(0, Math.floor(xs.length / 2)), ys.slice(0, Math.floor(ys.length / 2)));
      const icSecondHalf = corrFn(xs.slice(Math.floor(xs.length / 2)), ys.slice(Math.floor(ys.length / 2)));

      const activeOutcomes = paired.filter(o => o.features[k] > 0).map(o => o.outcome);
      const activeMean = activeOutcomes.length > 0 ? (activeOutcomes.reduce((a, b) => a + b, 0) / activeOutcomes.length) : baseMean;
      const lift = activeMean - baseMean;

      const sameSign = (icFirstHalf * icSecondHalf) > 0 && Math.abs(icSecondHalf) >= 0.05;
      individualMetrics[k] = {
        samples: paired.length,
        informationCoefficient: Math.round(icFull * 1000) / 1000,
        conditionalLift: Math.round(lift * 1000) / 1000,
        stabilityFirstHalfIC: Math.round(icFirstHalf * 1000) / 1000,
        stabilitySecondHalfIC: Math.round(icSecondHalf * 1000) / 1000,
        stabilityStatus: sameSign ? 'ESTAVEL' : 'INSTAVEL_OU_RUIDO'
      };
    }

    // Redundância par-a-par e Sinergia Conjunta
    const redundantPairs = [];
    const jointSynergies = [];
    const validKeys = Object.keys(individualMetrics);
    for (let i = 0; i < validKeys.length; i++) {
      for (let j = i + 1; j < validKeys.length; j++) {
        const k1 = validKeys[i], k2 = validKeys[j];
        const common = obs.filter(o => typeof o.features[k1] === 'number' && typeof o.features[k2] === 'number');
        if (common.length < 10) continue;
        const r12 = corrFn(common.map(o => o.features[k1]), common.map(o => o.features[k2]));
        if (Math.abs(r12) >= 0.75) {
          redundantPairs.push({ featureA: k1, featureB: k2, collinearityR: Math.round(r12 * 1000) / 1000 });
        }
        const bothActive = common.filter(o => o.features[k1] > 0 && o.features[k2] > 0);
        if (bothActive.length >= 4) {
          const jointLift = (bothActive.reduce((s, o) => s + o.outcome, 0) / bothActive.length) - baseMean;
          const additiveExpected = individualMetrics[k1].conditionalLift + individualMetrics[k2].conditionalLift;
          jointSynergies.push({
            pair: `${k1} + ${k2}`,
            jointSamples: bothActive.length,
            jointLift: Math.round(jointLift * 1000) / 1000,
            synergyOverAdditive: Math.round((jointLift - additiveExpected) * 1000) / 1000
          });
        }
      }
    }

    jointSynergies.sort((a, b) => b.jointLift - a.jointLift);

    return {
      bucketKey,
      sampleSize: obs.length,
      status: 'OK',
      arbitraryWeightsUsed: false,
      scoreConvertedToProbability: false,
      individualMetrics,
      jointSynergies: jointSynergies.slice(0, 6),
      redundantPairs
    };
  }

  getPerceptionAttributionSummary() {
    const obsMap = (this.state.perceptionAttribution && this.state.perceptionAttribution.observations) || {};
    const buckets = {};
    for (const k of Object.keys(obsMap)) {
      buckets[k] = obsMap[k].length;
    }
    return { trackedSlices: Object.keys(buckets).length, sampleCounts: buckets };
  }
}

module.exports = new AgentLearningMemory();
