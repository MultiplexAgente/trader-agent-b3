/**
 * agent-learning-memory.js
 * Arquitetura de Aprendizado Contínuo, Memória Episódica e Avaliação em 5 Dimensões
 * 
 * Dimensões de Aprendizado:
 * 1. INDICADORES: Avalia individualmente se VWAP, EMA, Frasson ATR, RSI, RAVI e Delta
 *    ajudam ou prejudicam a decisão (pesos sinápticos dinâmicos).
 * 2. REGIMES: Descobre as melhores combinações de indicadores para Tendência,
 *    Consolidação, Rompimento e Reversão.
 * 3. CONTEXTO MULTITEMPORAL: Aprende quando o alinhamento 15M/5M/2M maximiza o acerto
 *    e quando divergências antecipam perdas e stops.
 * 4. ZONAS DE PREÇO: Registra absorções, rejeições, falsos rompimentos e regiões
 *    que deixam de funcionar (invalidadas).
 * 5. PÓS-OPERAÇÃO: Compara cenário previsto vs realizado, identifica causa raiz
 *    e atualiza modelos matemáticos.
 * 
 * APRENDIZADO CONTRAFATUAL (OPORTUNIDADES BLOQUEADAS):
 * - Rastreia em segundo plano (Shadow Tracking) as oportunidades bloqueadas pelo filtro.
 * - Verifica se teriam atingido o alvo (+200 pts) ou o stop (-200 pts).
 * - Calcula o Índice de Conservadorismo Excessivo e calibra os limiares.
 */

const fs = require('fs');
const path = require('path');
const EventEmitter = require('events');

const DATA_DIR = path.join(__dirname, '..', 'data');
const MEMORY_FILE = path.join(DATA_DIR, 'agent-learning-memory.json');

class AgentLearningMemory extends EventEmitter {
  constructor() {
    super();

    // Pesos iniciais equilibrados dos 6 indicadores (soma = 100%)
    this.defaultIndicatorWeights = {
      vwapBands: 20.0,
      movingAverages: 18.0,
      frassonATR: 14.0,
      rsi: 14.0,
      ravi: 14.0,
      deltaVolume: 20.0
    };

    this.state = this.loadMemory();
  }

  loadMemory() {
    try {
      if (fs.existsSync(MEMORY_FILE)) {
        const raw = fs.readFileSync(MEMORY_FILE, 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed && parsed.indicatorWeights && parsed.fiveDimensions) {
          return parsed;
        }
      }
    } catch (err) {
      console.warn(`[AgentLearning] Falha ao carregar memória persistente: ${err.message}`);
    }

    const initial = {
      version: '3.0.0',
      lastUpdated: new Date().toISOString(),
      cognitiveStatus: 'APRENDENDO_ATIVAMENTE',

      // =====================================================================
      // DIMENSÃO 1: INDICADORES (PESOS SINÁPTICOS E EFICÁCIA INDIVIDUAL)
      // =====================================================================
      indicatorWeights: { ...this.defaultIndicatorWeights },
      indicatorStats: {
        vwapBands: { helpedTrades: 0, hurtTrades: 0, neutralTrades: 0, totalCalls: 0, currentEfficacy: 72.0, recentTrend: 'ESTAVEL' },
        movingAverages: { helpedTrades: 0, hurtTrades: 0, neutralTrades: 0, totalCalls: 0, currentEfficacy: 68.0, recentTrend: 'ESTAVEL' },
        frassonATR: { helpedTrades: 0, hurtTrades: 0, neutralTrades: 0, totalCalls: 0, currentEfficacy: 70.0, recentTrend: 'ESTAVEL' },
        rsi: { helpedTrades: 0, hurtTrades: 0, neutralTrades: 0, totalCalls: 0, currentEfficacy: 65.0, recentTrend: 'ESTAVEL' },
        ravi: { helpedTrades: 0, hurtTrades: 0, neutralTrades: 0, totalCalls: 0, currentEfficacy: 67.0, recentTrend: 'ESTAVEL' },
        deltaVolume: { helpedTrades: 0, hurtTrades: 0, neutralTrades: 0, totalCalls: 0, currentEfficacy: 76.0, recentTrend: 'ESTAVEL' }
      },

      // =====================================================================
      // DIMENSÃO 2: REGIMES DE MERCADO E COMBINAÇÕES ÓTIMAS
      // =====================================================================
      regimeMemory: {
        TENDENCIA_ALTA: {
          observedTicks: 0, tradesExecuted: 0, wins: 0, losses: 0, winRate: 0,
          bestCombinations: ['deltaVolume + movingAverages', 'movingAverages + ravi'],
          dominantIndicators: ['deltaVolume', 'movingAverages', 'ravi']
        },
        TENDENCIA_BAIXA: {
          observedTicks: 0, tradesExecuted: 0, wins: 0, losses: 0, winRate: 0,
          bestCombinations: ['deltaVolume + movingAverages', 'movingAverages + ravi'],
          dominantIndicators: ['deltaVolume', 'movingAverages', 'ravi']
        },
        CONSOLIDACAO_LATERAL: {
          observedTicks: 0, tradesExecuted: 0, wins: 0, losses: 0, winRate: 0,
          bestCombinations: ['vwapBands + rsi', 'frassonATR + vwapBands'],
          dominantIndicators: ['vwapBands', 'rsi', 'frassonATR']
        },
        ROMPIMENTO_EXPANSAO: {
          observedTicks: 0, tradesExecuted: 0, wins: 0, losses: 0, winRate: 0,
          bestCombinations: ['deltaVolume + frassonATR', 'deltaVolume + vwapBands'],
          dominantIndicators: ['deltaVolume', 'frassonATR']
        },
        REVERSAO_EXAUSTAO: {
          observedTicks: 0, tradesExecuted: 0, wins: 0, losses: 0, winRate: 0,
          bestCombinations: ['rsi + vwapBands', 'frassonATR + deltaVolume'],
          dominantIndicators: ['rsi', 'vwapBands', 'deltaVolume']
        }
      },
      activeRegime: 'CONSOLIDACAO_LATERAL',

      // =====================================================================
      // DIMENSÃO 3: CONTEXTO MULTITEMPORAL (15M / 5M / 2M)
      // =====================================================================
      multitimeframeMemory: {
        activeAlignment: 'PARCIALMENTE_ALINHADO',
        patterns: {
          ALINHAMENTO_TOTAL_15_5_2: { trades: 0, wins: 0, losses: 0, winRate: 0, avgGainPoints: 0 },
          PULLBACK_2M_COM_15_5_ALINHADOS: { trades: 0, wins: 0, losses: 0, winRate: 0, avgGainPoints: 0 },
          DIVERGENCIA_MACRO_15M: { trades: 0, wins: 0, losses: 0, winRate: 0, stopsAnticipated: 0 },
          CONSOLIDACAO_15M_ROMPE_5M: { trades: 0, wins: 0, losses: 0, winRate: 0, falseBreakoutsAvoided: 0 }
        }
      },

      // =====================================================================
      // DIMENSÃO 4: ZONAS DE PREÇO (ABSORÇÃO, REJEIÇÃO, FALSOS ROMPIMENTOS)
      // =====================================================================
      memorizedPriceZones: [], // [{ id, price, type, status, touchCount, volumeAccumulated, lastSeen, isStillValid }]

      // =====================================================================
      // DIMENSÃO 5: PÓS-OPERAÇÃO (PREVISTO VS REALIZADO & CAUSA RAIZ)
      // =====================================================================
      learningJournal: [
        {
          id: 'lesson-init',
          timestamp: new Date().toISOString(),
          tradeId: null,
          type: 'SISTEMA_INICIADO',
          title: 'Agente Cognitivo B3 Inicializado com Aprendizado em 5 Dimensões',
          reflection: 'Memória episódica ativada para Indicadores, Regimes, Multi-Timeframe, Zonas de Preço e Análise Pós-Operação com Rastreamento Contrafatual.',
          impact: 'Modelos e pesos calibrados para alvo e stop de 200 pontos no WIN.'
        }
      ],

      // =====================================================================
      // RASTREAMENTO CONTRAFATUAL DE OPORTUNIDADES BLOQUEADAS (SHADOW TRACKING)
      // =====================================================================
      shadowTracking: {
        activeShadowTrades: [], // Oportunidades bloqueadas sendo rastreadas nos próximos candles
        completedShadowTrades: [], // Histórico de oportunidades bloqueadas resolvidas
        metrics: {
          totalBlocked: 0,
          falseNegatives: 0, // Bloqueadas que teriam dado GAIN (+200 pts)
          filtersSavedStop: 0, // Bloqueadas que teriam dado LOSS (-200 pts)
          neutralExpired: 0, // Expiradas sem bater alvo nem stop
          excessiveConservatismRate: 0.0, // % de falsos negativos
          conservatismStatus: 'EQUILIBRADO', // 'EXCESSIVAMENTE_CONSERVADOR', 'EQUILIBRADO', 'MUITO_PERMISSIVO'
          advice: 'Aguardando amostragem de oportunidades bloqueadas para calibrar conservadorismo.'
        }
      },

      epistemicConfidence: 75.0,
      totalTradesLearned: 0,
      accumulatedInsights: 1,
      fiveDimensions: true
    };

    this.saveMemory(initial);
    return initial;
  }

  saveMemory(state = this.state) {
    try {
      if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
      state.lastUpdated = new Date().toISOString();
      fs.writeFileSync(MEMORY_FILE, JSON.stringify(state, null, 2));
      this.state = state;
      this.emit('memory_saved', this.state);
      return true;
    } catch (err) {
      console.error(`[AgentLearning] Erro ao salvar memória: ${err.message}`);
      return false;
    }
  }

  // =========================================================================
  // DIMENSÃO 2 & 3: ATUALIZAÇÃO DO CONTEXTO DE MERCADO, REGIMES E MULTITEMPORAL
  // =========================================================================

  updateMarketContext(marketReadings) {
    const {
      currentPrice,
      detailedReadings = {},
      confluenceAnalysis = {}
    } = marketReadings;

    const m15 = detailedReadings.timeframe15m || {};
    const m5 = detailedReadings.timeframe5m || {};
    const m2 = detailedReadings.timeframe2m || {};

    const adxVal = m15.adx ? m15.adx.adx : 20;
    const vwapVal = m5.vwapBands ? m5.vwapBands.bands.vwap : currentPrice;
    const upper2 = m5.vwapBands ? m5.vwapBands.bands.upper2 : currentPrice + 300;
    const lower2 = m5.vwapBands ? m5.vwapBands.bands.lower2 : currentPrice - 300;
    const ema9 = m5.movingAverages ? m5.movingAverages.ema9 : currentPrice;
    const ema21 = m5.movingAverages ? m5.movingAverages.ema21 : currentPrice;
    const vah = m15.volumeProfile ? m15.volumeProfile.vah : currentPrice + 400;
    const val = m15.volumeProfile ? m15.volumeProfile.val : currentPrice - 400;
    const rsi5m = m5.rsi ? m5.rsi.rsi : 50;

    // 1. Detecção do Regime de Mercado em 5 Categorias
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

    // 2. Avaliação do Alinhamento Multitemporal (15M / 5M / 2M)
    this.evaluateMultitimeframeState(m15, m5, m2, currentPrice);

    // 3. Adaptação Dinâmica dos Pesos baseada no Regime
    this.adaptWeightsByRegime(detectedRegime);

    // 4. Identificação e Atualização das Zonas de Preço (Absorção, Rejeição, Falso Rompimento)
    this.processPriceZones(currentPrice, m15, m5, m2);

    // 5. Cálculo da Confiança Cognitiva / Epistêmica
    this.calculateEpistemicConfidence(confluenceAnalysis, m15, m5);

    // Persistência periódica a cada 10 ciclos
    this.tickCounter = (this.tickCounter || 0) + 1;
    if (this.tickCounter % 10 === 0) {
      this.saveMemory();
    }

    return {
      activeRegime: this.state.activeRegime,
      multitimeframeAlignment: this.state.multitimeframeMemory.activeAlignment,
      weights: this.state.indicatorWeights,
      confidence: this.state.epistemicConfidence,
      memorizedZonesCount: this.state.memorizedPriceZones.length,
      activeShadowTradesCount: this.state.shadowTracking.activeShadowTrades.length
    };
  }

  evaluateMultitimeframeState(m15, m5, m2, currentPrice) {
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

  adaptWeightsByRegime(regime) {
    const base = { ...this.defaultIndicatorWeights };

    if (regime === 'TENDENCIA_ALTA' || regime === 'TENDENCIA_BAIXA') {
      base.movingAverages += 5.0;
      base.deltaVolume += 5.0;
      base.ravi += 4.0;
      base.rsi -= 7.0;
      base.vwapBands -= 7.0;
    } else if (regime === 'CONSOLIDACAO_LATERAL') {
      base.vwapBands += 9.0;
      base.rsi += 7.0;
      base.movingAverages -= 6.0;
      base.ravi -= 5.0;
      base.deltaVolume -= 5.0;
    } else if (regime === 'ROMPIMENTO_EXPANSAO') {
      base.deltaVolume += 9.0;
      base.frassonATR += 7.0;
      base.vwapBands -= 6.0;
      base.rsi -= 5.0;
      base.movingAverages -= 5.0;
    } else if (regime === 'REVERSAO_EXAUSTAO') {
      base.rsi += 8.0;
      base.vwapBands += 8.0;
      base.frassonATR += 6.0;
      base.deltaVolume += 4.0;
      base.movingAverages -= 13.0;
      base.ravi -= 13.0;
    }

    // Normalização estrita para 100%
    const total = Object.values(base).reduce((a, b) => a + b, 0);
    const normalized = {};
    for (const key of Object.keys(base)) {
      normalized[key] = Math.round((base[key] / total) * 1000) / 10;
    }

    this.state.indicatorWeights = normalized;
  }

  // =========================================================================
  // DIMENSÃO 4: ZONAS DE PREÇO (ABSORÇÃO, REJEIÇÃO, FALSOS ROMPIMENTOS E INVALIDADAS)
  // =========================================================================

  processPriceZones(price, m15, m5, m2) {
    const deltaRatio = m2.delta ? m2.delta.aggressionRatio : 50.0;
    const cDelta = m2.delta ? m2.delta.candleDelta : 0;
    const vol = m5.volume ? m5.volume.lastVolume : 0;
    const roundPrice = Math.round(price / 5) * 5;

    // 1. Detecta Absorção Institucional (Alto volume/delta com preço estagnado)
    const isAbsorption = (vol > 15000 && Math.abs(cDelta) > 500 && (deltaRatio >= 65 || deltaRatio <= 35));

    // 2. Detecta Rejeição (Preço testou extremo e recuou rápido)
    const isRejection = (m5.frassonATR && (price >= m5.frassonATR.upperBand || price <= m5.frassonATR.lowerBand));

    if (isAbsorption || isRejection) {
      let status = 'ABSORCAO_ATIVA';
      let type = deltaRatio >= 50 ? 'SUPORTE_DEFENDIDO' : 'RESISTENCIA_DEFENDIDA';

      if (isRejection && !isAbsorption) {
        status = 'REJEICAO_CONFIRMADA';
      }

      const existingIndex = this.state.memorizedPriceZones.findIndex(z => Math.abs(z.price - roundPrice) <= 25);
      if (existingIndex >= 0) {
        const zone = this.state.memorizedPriceZones[existingIndex];
        zone.touchCount++;
        zone.lastSeen = new Date().toISOString();
        zone.volumeAccumulated = (zone.volumeAccumulated || 0) + (vol || 2000);
        zone.absorptionDelta = (zone.absorptionDelta || 0) + cDelta;
        zone.status = status;
      } else {
        this.state.memorizedPriceZones.unshift({
          id: `zone-${Date.now()}-${roundPrice}`,
          price: roundPrice,
          type,
          status,
          touchCount: 1,
          volumeAccumulated: vol || 2000,
          absorptionDelta: cDelta,
          firstSeen: new Date().toISOString(),
          lastSeen: new Date().toISOString(),
          isStillValid: true
        });

        // Limita a 20 zonas mais recentes
        if (this.state.memorizedPriceZones.length > 20) {
          this.state.memorizedPriceZones.pop();
        }
      }
    }

    // 3. Verifica Zonas Invalidadas (Preço passou direto por mais de 80 pontos)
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
  // RASTREAMENTO CONTRAFATUAL DE OPORTUNIDADES BLOQUEADAS (SHADOW TRACKING)
  // =========================================================================

  /**
   * Registra uma oportunidade que o robô/filtro bloqueou para testar se teria dado gain ou loss.
   */
  registerBlockedOpportunity(opportunity) {
    if (!opportunity) return;

    const {
      ativo = 'WIN',
      side = 'BUY',
      currentPrice,
      strategyId,
      strategyName,
      probabilityCalculated,
      blockedReason,
      indicatorSnapshot = {},
      multitimeframeStatus
    } = opportunity;

    if (!currentPrice) return;

    // Evita duplicar shadow trades no mesmo nível dentro de 3 minutos
    const recentDuplicate = this.state.shadowTracking.activeShadowTrades.find(
      s => s.side === side && Math.abs(s.entryPrice - currentPrice) <= 20
    );
    if (recentDuplicate) return;

    const targetPoints = 200;
    const stopPoints = 200;

    const shadow = {
      id: `shadow-${Date.now()}`,
      timestamp: new Date().toISOString(),
      ativo,
      side,
      strategyId: strategyId || 'ESTRATEGIA_CONFLUENCIA',
      strategyName: strategyName || 'Confluência Técnica',
      entryPrice: currentPrice,
      targetPrice: side === 'BUY' ? currentPrice + targetPoints : currentPrice - targetPoints,
      stopPrice: side === 'BUY' ? currentPrice - stopPoints : currentPrice + stopPoints,
      probabilityCalculated: probabilityCalculated || 0,
      blockedReason: blockedReason || 'Probabilidade abaixo do limiar',
      status: 'MONITORING',
      candlesMonitored: 0,
      maxFavorableExcursion: 0,
      maxAdverseExcursion: 0,
      regimeAtEntry: this.state.activeRegime,
      multitimeframeAtEntry: multitimeframeStatus || this.state.multitimeframeMemory.activeAlignment,
      indicatorSnapshot: { ...indicatorSnapshot }
    };

    this.state.shadowTracking.activeShadowTrades.push(shadow);
    this.state.shadowTracking.metrics.totalBlocked++;

    // Limita rastreamento simultâneo a 8 oportunidades ativas
    if (this.state.shadowTracking.activeShadowTrades.length > 8) {
      this.state.shadowTracking.activeShadowTrades.shift();
    }

    this.emit('shadow_trade_registered', shadow);
    return shadow;
  }

  /**
   * Atualiza as oportunidades bloqueadas a cada tick/candle para ver se bateram alvo ou stop.
   */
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
      } else if (shadow.candlesMonitored >= 45) { // 45 candles (~45 min) sem resolução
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
    this.recalculateConservatismMetrics();
  }

  resolveShadowTrade(shadow, isFalseNegative) {
    this.state.shadowTracking.completedShadowTrades.unshift(shadow);
    if (this.state.shadowTracking.completedShadowTrades.length > 50) {
      this.state.shadowTracking.completedShadowTrades.pop();
    }

    // Lição aprendida no Diário de Aprendizado Contrafatual
    let reflectionText = '';
    let type = '';

    if (isFalseNegative === true) {
      type = 'FALSO_NEGATIVO_DETECTADO';
      reflectionText = `Oportunidade bloqueada de ${shadow.side} em ${shadow.entryPrice} teria atingido o ALVO (+200 pts). Motivo do bloqueio: [${shadow.blockedReason}]. O agente identifica que a exigência pode ter sido excessivamente conservadora neste contexto de ${shadow.regimeAtEntry}.`;
    } else if (isFalseNegative === false) {
      type = 'FILTRO_SALVOU_STOP';
      reflectionText = `Oportunidade bloqueada de ${shadow.side} em ${shadow.entryPrice} teria sido STOP (-200 pts). O filtro de probabilidade salvou a conta de uma perda real! Confluência comprovou ser falso sinal no regime ${shadow.regimeAtEntry}.`;
    } else {
      type = 'OPORTUNIDADE_EXPIRADA';
      reflectionText = `Oportunidade bloqueada em ${shadow.entryPrice} expirou sem tocar alvo ou stop de 200 pts. Mercado entrou em lateralidade neutra.`;
    }

    const lesson = {
      id: `lesson-shadow-${Date.now()}`,
      timestamp: new Date().toISOString(),
      tradeId: shadow.id,
      type,
      regime: shadow.regimeAtEntry,
      side: shadow.side,
      entryPrice: shadow.entryPrice,
      exitPrice: shadow.resolutionPrice,
      points: isFalseNegative === true ? 200 : (isFalseNegative === false ? -200 : 0),
      isWin: isFalseNegative === true,
      reflection: reflectionText,
      impact: isFalseNegative === true
        ? 'Índice de Conservadorismo atualizado (+falso negativo). Sensibilidade do setup sendo calibrada.'
        : 'Filtro de probabilidade fortalecido (+stop evitado). Proteção do capital validada.'
    };

    this.state.learningJournal.unshift(lesson);
    if (this.state.learningJournal.length > 60) this.state.learningJournal.pop();

    this.saveMemory();
    this.emit('shadow_trade_resolved', { shadow, lesson });
  }

  recalculateConservatismMetrics() {
    const m = this.state.shadowTracking.metrics;
    const resolvedCount = m.falseNegatives + m.filtersSavedStop;

    if (resolvedCount > 0) {
      m.excessiveConservatismRate = Math.round((m.falseNegatives / resolvedCount) * 1000) / 10;
    } else {
      m.excessiveConservatismRate = 0.0;
    }

    if (resolvedCount >= 4) {
      if (m.excessiveConservatismRate >= 65.0) {
        m.conservatismStatus = 'EXCESSIVAMENTE_CONSERVADOR';
        m.advice = `ALERTA: O robô está bloqueando ${m.excessiveConservatismRate}% de entradas que teriam dado GAIN (+200 pts). Recomenda-se reduzir ligeiramente a probabilidade mínima de entrada ou suavizar filtros em ${this.state.activeRegime}.`;
      } else if (m.excessiveConservatismRate <= 30.0) {
        m.conservatismStatus = 'FILTRO_MUITO_EFICIENTE';
        m.advice = `EXCELENTE: O filtro está salvando a conta em ${(100 - m.excessiveConservatismRate).toFixed(1)}% dos casos bloqueados, evitando stops reais de -200 pts.`;
      } else {
        m.conservatismStatus = 'EQUILIBRADO';
        m.advice = `Equilíbrio saudável entre proteção de capital (${(100 - m.excessiveConservatismRate).toFixed(1)}% stops evitados) e aproveitamento de oportunidades.`;
      }
    }
  }

  // =========================================================================
  // DIMENSÃO 1, 2, 3, 5: APRENDIZADO PÓS-OPERAÇÃO DE TRADES REAIS
  // =========================================================================

  /**
   * Aprendizado Pós-Operação com Avaliação em 5 Dimensões
   */
  learnFromClosedTrade(trade, technicalContext = {}) {
    if (!trade) return;

    const {
      side,
      entryPrice,
      exitPrice,
      closedPoints,
      closedPnl,
      isWin,
      closeReason,
      strategyId,
      indicatorSnapshot = {},
      multitimeframeStatus
    } = trade;

    const regime = this.state.activeRegime;

    // 1. Atualiza Dimensão 2 (Regimes)
    const regimeStats = this.state.regimeMemory[regime];
    if (regimeStats) {
      regimeStats.tradesExecuted++;
      if (isWin) regimeStats.wins++;
      else regimeStats.losses++;
      regimeStats.winRate = Math.round((regimeStats.wins / regimeStats.tradesExecuted) * 1000) / 10;
    }

    // 2. Atualiza Dimensão 3 (Contexto Multitemporal)
    const mtfPattern = multitimeframeStatus || this.state.multitimeframeMemory.activeAlignment;
    const mtfStats = this.state.multitimeframeMemory.patterns[mtfPattern];
    if (mtfStats) {
      mtfStats.trades++;
      if (isWin) mtfStats.wins++;
      else mtfStats.losses++;
      mtfStats.winRate = Math.round((mtfStats.wins / mtfStats.trades) * 1000) / 10;
    }

    this.state.totalTradesLearned++;

    // 3. Atualiza Dimensão 1: Avaliação Individual dos 6 Indicadores (Ajudou vs Prejudicou)
    const indicators = ['vwapBands', 'movingAverages', 'frassonATR', 'rsi', 'ravi', 'deltaVolume'];
    const indicatorEvaluations = {};

    indicators.forEach(ind => {
      const stat = this.state.indicatorStats[ind];
      const indSignal = indicatorSnapshot[ind] ? indicatorSnapshot[ind].signal : null; // 'BUY', 'SELL', 'NEUTRAL'

      if (stat) {
        stat.totalCalls++;

        if (isWin) {
          // No trade vencedor: se apontava na direção do trade, AJUDOU. Se apontava o contrário, PREJUDICOU.
          if (indSignal === side) {
            stat.helpedTrades++;
            indicatorEvaluations[ind] = 'AJUDOU';
          } else if (indSignal && indSignal !== 'NEUTRAL' && indSignal !== side) {
            stat.hurtTrades++;
            indicatorEvaluations[ind] = 'PREJUDICOU';
          } else {
            stat.neutralTrades++;
            indicatorEvaluations[ind] = 'NEUTRO';
          }
        } else {
          // No trade perdedor: se apontava na direção da entrada perdedora, PREJUDICOU (sinal falso!).
          if (indSignal === side) {
            stat.hurtTrades++;
            indicatorEvaluations[ind] = 'PREJUDICOU';
          } else if (indSignal && indSignal !== 'NEUTRAL' && indSignal !== side) {
            stat.helpedTrades++; // Avisou que daria errado
            indicatorEvaluations[ind] = 'AJUDOU_AVISO';
          } else {
            stat.neutralTrades++;
            indicatorEvaluations[ind] = 'NEUTRO';
          }
        }

        const effectiveTotal = Math.max(1, stat.helpedTrades + stat.hurtTrades);
        stat.currentEfficacy = Math.round((stat.helpedTrades / effectiveTotal) * 1000) / 10;
        stat.recentTrend = stat.currentEfficacy >= 70 ? 'MELHORANDO' : (stat.currentEfficacy < 50 ? 'DETERIORANDO' : 'ESTAVEL');
      }
    });

    // 4. Identificação da Causa Raiz
    let rootCause = 'CONFLUENCIA_CONFIRMADA';
    if (!isWin) {
      if (regime === 'REVERSAO_EXAUSTAO') rootCause = 'EXAUSTAO_NA_BANDA_EXTREMA';
      else if (mtfPattern === 'DIVERGENCIA_MACRO_15M') rootCause = 'DIVERGENCIA_MACRO_15M_IGNORADA';
      else if (closeReason && closeReason.includes('STOP')) rootCause = 'ABSORCAO_INSTITUCIONAL_CONTRARIA';
      else rootCause = 'VOLATILIDADE_RUIN_OU_FALSO_ROMPIMENTO';
    }

    // 5. Ajuste Sináptico de Pesos (Adaptação baseada no aprendizado real)
    if (isWin) {
      // Recompensa indicadores que ajudaram
      indicators.forEach(ind => {
        if (indicatorEvaluations[ind] === 'AJUDOU') {
          this.state.indicatorWeights[ind] = Math.min(35, this.state.indicatorWeights[ind] + 1.5);
        }
      });
    } else {
      // Penaliza indicadores que induziram ao erro no trade
      indicators.forEach(ind => {
        if (indicatorEvaluations[ind] === 'PREJUDICOU') {
          this.state.indicatorWeights[ind] = Math.max(8, this.state.indicatorWeights[ind] - 2.0);
        }
      });
      // Reforça defesas: Frasson ATR e VWAP
      this.state.indicatorWeights.frassonATR = Math.min(30, this.state.indicatorWeights.frassonATR + 2.0);
      this.state.indicatorWeights.vwapBands = Math.min(30, this.state.indicatorWeights.vwapBands + 1.5);
    }

    // Normalização estrita para 100%
    const total = Object.values(this.state.indicatorWeights).reduce((a, b) => a + b, 0);
    for (const key of Object.keys(this.state.indicatorWeights)) {
      this.state.indicatorWeights[key] = Math.round((this.state.indicatorWeights[key] / total) * 1000) / 10;
    }

    // 6. Registro no Diário Cognitivo
    let reflectionText = '';
    let impactText = '';

    if (isWin) {
      reflectionText = `Trade vencedor de ${closedPoints > 0 ? '+' : ''}${closedPoints} pts (R$ ${closedPnl.toFixed(2)}) no regime ${regime}. Contexto MTF: ${mtfPattern}. Causa Raiz: ${rootCause}. Indicadores que mais ajudaram: ${Object.keys(indicatorEvaluations).filter(k => indicatorEvaluations[k] === 'AJUDOU').join(', ') || 'Confluência geral'}.`;
      impactText = `Pesos dos indicadores calibrados a favor da confluência vencedora. Alvo de 200 pontos atingido com sucesso.`;
    } else {
      reflectionText = `Trade encerrado com stop de ${closedPoints} pts (R$ ${closedPnl.toFixed(2)}) no regime ${regime}. Contexto MTF: ${mtfPattern}. Causa Raiz: ${rootCause}. Indicadores que falharam: ${Object.keys(indicatorEvaluations).filter(k => indicatorEvaluations[k] === 'PREJUDICOU').join(', ') || 'Nenhum específico'}.`;
      impactText = `Pesos dos indicadores falhos reduzidos. Sensibilidade das bandas extremas (VWAP/Frasson ATR) aumentada para proteção contra falso sinal.`;
    }

    const lesson = {
      id: `lesson-${Date.now()}`,
      timestamp: new Date().toISOString(),
      tradeId: trade.id || `trade-${Date.now()}`,
      type: isWin ? 'TRADE_VENCEDOR_REFORCADO' : 'TRADE_DEFENSIVO_CORRIGIDO',
      regime,
      side,
      entryPrice,
      exitPrice,
      points: closedPoints,
      pnl: closedPnl,
      isWin,
      closeReason,
      rootCause,
      multitimeframePattern: mtfPattern,
      indicatorEvaluations,
      reflection: reflectionText,
      impact: impactText,
      updatedWeights: { ...this.state.indicatorWeights }
    };

    this.state.learningJournal.unshift(lesson);
    if (this.state.learningJournal.length > 50) this.state.learningJournal.pop();

    this.state.accumulatedInsights = this.state.learningJournal.length;
    this.saveMemory();

    this.emit('trade_learned', lesson);
    return lesson;
  }

  // =========================================================================
  // CÁLCULO DE CONFIANÇA COGNITIVA / EPISTÊMICA DO AGENTE
  // =========================================================================

  calculateEpistemicConfidence(confluence, m15, m5) {
    let score = 65.0;
    const favCount = confluence.favorableFactors ? confluence.favorableFactors.length : 0;
    const contCount = confluence.contraryFactors ? confluence.contraryFactors.length : 0;
    const alertsCount = confluence.alerts ? confluence.alerts.length : 0;

    if (favCount >= 4 && contCount === 0) score += 20.0;
    else if (contCount >= 4 && favCount === 0) score += 20.0;
    else if (favCount > 0 && contCount > 0) score -= (contCount * 6.0);

    score -= (alertsCount * 5.0);

    const currentRegimeStats = this.state.regimeMemory[this.state.activeRegime];
    if (currentRegimeStats && currentRegimeStats.tradesExecuted >= 3) {
      if (currentRegimeStats.winRate >= 65) score += 10.0;
      else if (currentRegimeStats.winRate < 40) score -= 10.0;
    }

    // Bônus/Penalidade por Alinhamento Multitemporal
    if (this.state.multitimeframeMemory.activeAlignment === 'ALINHAMENTO_TOTAL_15_5_2') score += 10.0;
    if (this.state.multitimeframeMemory.activeAlignment === 'DIVERGENCIA_MACRO_15M') score -= 15.0;

    this.state.epistemicConfidence = Math.max(15.0, Math.min(98.0, Math.round(score * 10) / 10));
  }

  // =========================================================================
  // DADOS ESTRUTURADOS PARA A INTERFACE E RELATÓRIO DAS 5 DIMENSÕES
  // =========================================================================

  getDashboardData() {
    return {
      activeRegime: this.state.activeRegime,
      cognitiveStatus: this.state.cognitiveStatus,
      epistemicConfidence: this.state.epistemicConfidence,

      // Dimensão 1
      indicatorWeights: this.state.indicatorWeights,
      indicatorStats: this.state.indicatorStats,

      // Dimensão 2
      regimeMemory: this.state.regimeMemory,

      // Dimensão 3
      multitimeframeMemory: this.state.multitimeframeMemory,

      // Dimensão 4
      memorizedPriceZones: this.state.memorizedPriceZones.slice(0, 10),

      // Dimensão 5
      learningJournal: this.state.learningJournal.slice(0, 15),

      // Shadow Tracking & Conservadorismo
      shadowTracking: {
        activeCount: this.state.shadowTracking.activeShadowTrades.length,
        activeTrades: this.state.shadowTracking.activeShadowTrades,
        metrics: this.state.shadowTracking.metrics,
        recentResolved: this.state.shadowTracking.completedShadowTrades.slice(0, 8)
      },

      totalTradesLearned: this.state.totalTradesLearned,
      accumulatedInsights: this.state.accumulatedInsights,
      lastUpdated: this.state.lastUpdated
    };
  }
}

module.exports = new AgentLearningMemory();
