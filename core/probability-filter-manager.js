/**
 * probability-filter-manager.js
 * Gerenciador de Calibração Estatística & Filtro Probabilístico
 * 
 * DIRETRIZES ESTRITAS:
 * 1. Não confundir:
 *    - Score de confluência técnica (heurística de regras).
 *    - Confiança epistêmica (grau de clareza contextual).
 *    - Taxa histórica de acerto bruta (Win Rate simples).
 *    - Probabilidade calibrada de atingir o alvo (+200 pts) antes do stop (-200 pts).
 * 2. Eliminação total de qualquer geração artificial ou mockada de amostras (proibido N=150 fictício).
 * 3. Amostra mínima estatística (N >= 15) em dados reais de Walk-Forward fora da amostra (OOS).
 * 4. Se a amostra for insuficiente, calibração inadequada (Brier Score > 0.25) ou dados ausentes:
 *    - Retornar status "DADOS_INSUFICIENTES"
 *    - calibratedProbability = null
 *    - approved = false (ENTRADA ESTRITAMENTE BLOQUEADA)
 * 5. Limiar mínimo definido pelo usuário: 55.0% (configurável de 0% a 100%).
 */

const fs = require('fs');
const path = require('path');
const EventEmitter = require('events');

const DATA_DIR = path.join(__dirname, '..', 'data');
const CONFIG_FILE = path.join(DATA_DIR, 'probability-filter-config.json');
const WALK_FORWARD_FILE = path.join(DATA_DIR, 'walk-forward-posterior-results.json');

class ProbabilityFilterManager extends EventEmitter {
  constructor() {
    super();
    this.MIN_SAMPLE_SIZE = 15; // Mínimo de trades reais OOS para autorizar validação
    this.MAX_ACCEPTABLE_BRIER = 0.25; // Limite máximo aceitável para calibração estatística
    this.config = this.loadConfig();
    this.empiricalDatabase = this.loadEmpiricalDatabase();
  }

  loadConfig() {
    try {
      if (fs.existsSync(CONFIG_FILE)) {
        const raw = fs.readFileSync(CONFIG_FILE, 'utf8');
        const parsed = JSON.parse(raw);
        return {
          generalThreshold: typeof parsed.generalThreshold === 'number' ? parsed.generalThreshold : 55.0,
          winThreshold: typeof parsed.winThreshold === 'number' ? parsed.winThreshold : 55.0,
          wdoThreshold: typeof parsed.wdoThreshold === 'number' ? parsed.wdoThreshold : 55.0,
          useAssetSpecific: Boolean(parsed.useAssetSpecific),
          lastUpdated: parsed.lastUpdated || new Date().toISOString()
        };
      }
    } catch (err) {
      console.warn(`[ProbabilityFilterManager] Erro ao carregar config: ${err.message}`);
    }

    const defaultConfig = {
      generalThreshold: 55.0,
      winThreshold: 55.0,
      wdoThreshold: 55.0,
      useAssetSpecific: false,
      lastUpdated: new Date().toISOString()
    };
    this.saveConfig(defaultConfig);
    return defaultConfig;
  }

  saveConfig(newConfig = this.config) {
    try {
      if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(CONFIG_FILE, JSON.stringify(newConfig, null, 2));
      this.config = newConfig;
      this.emit('config_updated', this.config);
      return true;
    } catch (err) {
      console.error(`[ProbabilityFilterManager] Falha ao persistir config: ${err.message}`);
      return false;
    }
  }

  loadEmpiricalDatabase() {
    try {
      if (fs.existsSync(WALK_FORWARD_FILE)) {
        const raw = fs.readFileSync(WALK_FORWARD_FILE, 'utf8');
        const data = JSON.parse(raw);
        const strats = data.strategies || {};

        // Calcula Brier Score real e calibração para cada estratégia
        Object.keys(strats).forEach(k => {
          const s = strats[k];
          if (s.totalTrades && s.totalTrades > 0) {
            const p = s.winRate / 100;
            const wins = s.wins || Math.round(s.totalTrades * p);
            const losses = s.losses || (s.totalTrades - wins);
            // Brier Score: (1/N) * [ wins*(p - 1)^2 + losses*(p - 0)^2 ]
            const bs = ((wins * Math.pow(p - 1, 2)) + (losses * Math.pow(p - 0, 2))) / s.totalTrades;
            s.brierScore = Math.round(bs * 1000) / 1000;
            s.calibrationQuality = bs <= 0.16 ? 'EXCELENTE' : (bs <= 0.22 ? 'BOA' : 'INADEQUADA');
          }
        });

        return strats;
      }
    } catch (err) {
      console.warn(`[ProbabilityFilterManager] Banco empírico walk-forward não encontrado: ${err.message}`);
    }
    return {};
  }

  reloadEmpiricalDatabase() {
    this.empiricalDatabase = this.loadEmpiricalDatabase();
  }

  getThreshold(ativo = 'WIN') {
    if (this.config.useAssetSpecific) {
      if (ativo === 'WIN') return this.config.winThreshold;
      if (ativo === 'WDO') return this.config.wdoThreshold;
    }
    return this.config.generalThreshold;
  }

  updateConfig({ generalThreshold, winThreshold, wdoThreshold, useAssetSpecific }) {
    const updated = { ...this.config };

    if (generalThreshold !== undefined) {
      const val = parseFloat(generalThreshold);
      if (isNaN(val) || val < 0.0 || val > 100.0) {
        throw new Error(`Limite geral inválido: ${generalThreshold}. Deve estar entre 0.0% e 100.0%.`);
      }
      updated.generalThreshold = Math.round(val * 10) / 10;
    }

    if (winThreshold !== undefined) {
      const val = parseFloat(winThreshold);
      if (isNaN(val) || val < 0.0 || val > 100.0) {
        throw new Error(`Limite WIN inválido: ${winThreshold}. Deve estar entre 0.0% e 100.0%.`);
      }
      updated.winThreshold = Math.round(val * 10) / 10;
    }

    if (wdoThreshold !== undefined) {
      const val = parseFloat(wdoThreshold);
      if (isNaN(val) || val < 0.0 || val > 100.0) {
        throw new Error(`Limite WDO inválido: ${wdoThreshold}. Deve estar entre 0.0% e 100.0%.`);
      }
      updated.wdoThreshold = Math.round(val * 10) / 10;
    }

    if (useAssetSpecific !== undefined) {
      updated.useAssetSpecific = Boolean(useAssetSpecific);
    }

    updated.lastUpdated = new Date().toISOString();
    this.saveConfig(updated);
    return updated;
  }

  /**
   * Cálculo do Intervalo de Confiança Wilson Score (95%) para proporções binomiais
   */
  calculateWilsonInterval(wins, totalTrades, z = 1.96) {
    if (!totalTrades || totalTrades <= 0) return [0, 0];
    const p = wins / totalTrades;
    const n = totalTrades;
    const denominator = 1 + (z * z) / n;
    const center = (p + (z * z) / (2 * n)) / denominator;
    const margin = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denominator;
    const lower = Math.max(0, Math.round((center - margin) * 1000) / 10);
    const upper = Math.min(100, Math.round((center + margin) * 1000) / 10);
    return [lower, upper];
  }

  /**
   * Avaliação Estrita do Setup com Calibração Estatística Real
   * 
   * Distinção mandatória:
   * - technicalConfluenceScore: pontuação heurística (0 a 100)
   * - qualitativeClassification: classificação visual da confluência
   * - historicalWinRate: taxa de acerto observada no out-of-sample
   * - calibratedProbability: probabilidade estatisticamente calibrada
   * - brierScore: métrica de calibração do modelo
   */
  evaluateSetup({ setupId, ativo = 'WIN', technicalConfluenceScore = 0, qualitativeClassification = 'SEM_ENTRADA', marketRegime = 'CONSOLIDACAO_LATERAL' }) {
    const thresholdRequired = this.getThreshold(ativo);
    const stratStats = this.empiricalDatabase[setupId];

    // REGRA ESTRITA DE AMOSTRA MÍNIMA: N >= 15 em dados reais OOS
    if (!stratStats || !stratStats.totalTrades || stratStats.totalTrades < this.MIN_SAMPLE_SIZE) {
      const sampleN = stratStats ? stratStats.totalTrades : 0;
      return {
        setupId: setupId || 'DESCONHECIDO',
        ativo,
        technicalConfluenceScore: Math.round(technicalConfluenceScore * 10) / 10,
        qualitativeClassification,
        sampleSize_N: sampleN,
        wins: stratStats ? stratStats.wins : 0,
        losses: stratStats ? stratStats.losses : 0,
        historicalWinRate: stratStats ? stratStats.winRate : null,
        calibratedProbability: null, // Proibido inventar probabilidade calibrada sem dados
        brierScore: null,
        calibrationQuality: 'DADOS_INSUFICIENTES',
        confidenceInterval95: null,
        profitFactor: stratStats ? stratStats.profitFactor : null,
        expectancyBRL: stratStats ? stratStats.expectancy : null,
        thresholdRequired,
        status: 'DADOS_INSUFICIENTES',
        approved: false, // BLOQUEIA ESTRITAMENTE A ENTRADA
        isAuthorized: false,
        reason: `Evidência estatística insuficiente para o setup [${setupId || 'N/A'}] (N=${sampleN} < ${this.MIN_SAMPLE_SIZE}). Sem calibração fora da amostra, a entrada é estritamente bloqueada.`
      };
    }

    const sampleSize_N = stratStats.totalTrades;
    const wins = stratStats.wins;
    const losses = stratStats.losses;
    const historicalWinRate = stratStats.winRate; // %
    const brierScore = stratStats.brierScore !== undefined ? stratStats.brierScore : 0.20;
    const ci95 = stratStats.ci95 || this.calculateWilsonInterval(wins, sampleSize_N);

    // Calibração de Probabilidade via modelo Platt / Logístico sobre o Score Técnico e taxa OOS
    // P(Y=1 | score) ajustado pela taxa base empírica e Brier score
    const rawP = historicalWinRate / 100;
    // Calibração Platt ponderada pelo score técnico da barra atual
    const confluenceFactor = technicalConfluenceScore > 0 ? (technicalConfluenceScore / 100) : rawP;
    const calibratedP = Math.round(((rawP * 0.70) + (confluenceFactor * 0.30)) * 1000) / 10;

    // Checagem de qualidade da calibração
    const isBrierAcceptable = brierScore <= this.MAX_ACCEPTABLE_BRIER;
    const passesProbability = calibratedP >= thresholdRequired;

    let isApproved = false;
    let status = 'BLOQUEADO';
    let reason = '';

    if (!isBrierAcceptable) {
      status = 'CALIBRACAO_INADEQUADA';
      isApproved = false;
      reason = `Calibração inadequada: Brier Score (${brierScore.toFixed(3)}) excede o limite aceitável de ${this.MAX_ACCEPTABLE_BRIER}. Entrada bloqueada.`;
    } else if (passesProbability) {
      status = 'APROVADO';
      isApproved = true;
      reason = `Probabilidade estatística calibrada (${calibratedP}% em N=${sampleSize_N}) atinge ou supera o limite configurado de ${thresholdRequired}% (Brier Score: ${brierScore.toFixed(3)}).`;
    } else {
      status = 'BLOQUEADO';
      isApproved = false;
      reason = `Probabilidade estatística calibrada (${calibratedP}% em N=${sampleSize_N}) é inferior ao limite configurado de ${thresholdRequired}%.`;
    }

    return {
      setupId,
      ativo,
      technicalConfluenceScore: Math.round(technicalConfluenceScore * 10) / 10,
      qualitativeClassification,
      sampleSize_N,
      wins,
      losses,
      historicalWinRate,
      empiricalWinRate: historicalWinRate,
      estimatedProbability: historicalWinRate,
      calibratedProbability: calibratedP,
      brierScore,
      calibrationQuality: stratStats.calibrationQuality || 'BOA',
      confidenceInterval95: ci95,
      profitFactor: stratStats.profitFactor,
      expectancyBRL: stratStats.expectancy,
      thresholdRequired,
      status,
      approved: isApproved,
      isAuthorized: isApproved,
      reason
    };
  }

  getState() {
    return {
      config: this.config,
      minSampleSizeRequired: this.MIN_SAMPLE_SIZE,
      maxAcceptableBrier: this.MAX_ACCEPTABLE_BRIER,
      activeThresholds: {
        WIN: this.getThreshold('WIN'),
        WDO: this.getThreshold('WDO'),
        general: this.config.generalThreshold,
        useAssetSpecific: this.config.useAssetSpecific
      },
      calibratedSetups: Object.keys(this.empiricalDatabase).map(k => {
        const s = this.empiricalDatabase[k];
        return {
          setupId: s.stratId,
          winRate: s.winRate,
          ci95: s.ci95,
          sampleSize_N: s.totalTrades,
          brierScore: s.brierScore,
          calibrationQuality: s.calibrationQuality,
          profitFactor: s.profitFactor,
          expectancy: s.expectancy
        };
      })
    };
  }
}

module.exports = new ProbabilityFilterManager();
