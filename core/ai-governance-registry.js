/**
 * ai-governance-registry.js
 * Governança Institucional de IA: Model Registry, ML Calibrado, Explicabilidade, Drift e Rollback
 *
 * CAPACIDADES:
 * 1. Model Registry versionado com histórico de treino/teste OOS e auditoria imutável.
 * 2. Classificador Supervisionado Logístico Regularizado (L2) com Calibração de Platt / Bins (ECE & Brier).
 * 3. Explicabilidade Aditiva por Feature (decomposição exata em log-odds e impacto percentual).
 * 4. Detecção de Model Drift (degradação estatística de Brier Score e taxa de acerto recente vs OOS).
 * 5. Detecção de Concept Drift (Population Stability Index - PSI + teste sequencial Page-Hinkley).
 * 6. Promoção controlada de versões (CANDIDATE -> VALIDATED -> ACTIVE) e Rollback determinístico.
 */

const path = require('path');
const EventEmitter = require('events');
const infra = require('./infrastructure-resilience');

const REGISTRY_FILE = path.join(__dirname, '..', 'data', 'ai-model-registry.json');

function sigmoid(z) {
  const clamped = Math.max(-30, Math.min(30, z));
  return 1 / (1 + Math.exp(-clamped));
}

class AiGovernanceRegistry extends EventEmitter {
  constructor(options = {}) {
    super();
    this.disablePersistence = !!options.disablePersistence;
    this.registryFile = options.registryFile || REGISTRY_FILE;

    // Critérios institucionais mínimos para promoção a ACTIVE
    this.promotionGates = {
      minOosSampleSize: options.minOosSampleSize || 20,
      maxBrierScore: options.maxBrierScore || 0.25,
      maxExpectedCalibrationError: options.maxExpectedCalibrationError || 0.15,
      minWinRatePct: options.minWinRatePct || 55.0
    };

    this.state = this.loadState();
  }

  defaultState() {
    return {
      schemaVersion: '1.0.0',
      activeVersions: {}, // modelFamily -> versionId
      previousActiveStack: {}, // modelFamily -> [versionIds] para rollback
      models: {}, // versionId -> metadata + weights + OOS metrics
      promotionLog: [],
      driftLog: [],
      livePredictions: {} // modelFamily -> [{ prob, outcome, at }]
    };
  }

  loadState() {
    if (this.disablePersistence) return this.defaultState();
    const res = infra.readVerifiedJson(this.registryFile, null);
    if (res.data && res.data.models) return res.data;
    return this.defaultState();
  }

  persist() {
    if (this.disablePersistence) return;
    infra.writeAtomicJson(this.registryFile, this.state, true);
  }

  /**
   * Treina um classificador logístico regularizado L2 estritamente com divisão temporal In-Sample -> Out-of-Sample
   * Features esperadas por amostra: { features: { f1: number, ... }, label: 0|1, timestamp }
   */
  trainCalibratedLogisticModel({ modelFamily = 'B3_5M_DIRECTIONAL', versionTag, dataset = [], featureNames = null, l2Lambda = 0.05, learningRate = 0.08, epochs = 250, trainRatio = 0.70 }) {
    if (!Array.isArray(dataset) || dataset.length < 30) {
      return { success: false, status: 'AMOSTRA_INSUFICIENTE', reason: `Dataset possui ${dataset ? dataset.length : 0} amostras (< 30).` };
    }

    // Ordenação estritamente cronológica para impedir vazamento futuro
    const sorted = dataset.slice().sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
    const splitIdx = Math.max(15, Math.min(sorted.length - 15, Math.floor(sorted.length * trainRatio)));
    const trainSet = sorted.slice(0, splitIdx);
    const oosSet = sorted.slice(splitIdx);

    const keys = featureNames || Object.keys(trainSet[0].features || {});
    if (keys.length === 0) {
      return { success: false, status: 'SEM_FEATURES', reason: 'Nenhuma feature numérica fornecida.' };
    }

    // Padronização Z-score calculada EXCLUSIVAMENTE no conjunto de treino (zero data leakage)
    const scaler = {};
    for (const k of keys) {
      const vals = trainSet.map(s => Number(s.features[k]) || 0);
      const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
      const variance = vals.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / Math.max(1, vals.length);
      scaler[k] = { mean, std: Math.max(1e-6, Math.sqrt(variance)) };
    }

    const weights = {};
    keys.forEach(k => { weights[k] = 0; });
    let bias = 0;

    // Descida de gradiente com regularização L2 no conjunto de treino
    for (let ep = 0; ep < epochs; ep++) {
      let gradB = 0;
      const gradW = {};
      keys.forEach(k => { gradW[k] = 0; });

      for (const row of trainSet) {
        let z = bias;
        for (const k of keys) {
          const xNorm = ((Number(row.features[k]) || 0) - scaler[k].mean) / scaler[k].std;
          z += weights[k] * xNorm;
        }
        const err = sigmoid(z) - (row.label ? 1 : 0);
        gradB += err;
        for (const k of keys) {
          const xNorm = ((Number(row.features[k]) || 0) - scaler[k].mean) / scaler[k].std;
          gradW[k] += err * xNorm;
        }
      }

      bias -= learningRate * (gradB / trainSet.length);
      for (const k of keys) {
        weights[k] -= learningRate * ((gradW[k] / trainSet.length) + l2Lambda * weights[k]);
      }
    }

    // Calibração de Platt (A, B) ajustada na segunda metade do treino para não viciar OOS
    const plattSub = trainSet.slice(Math.floor(trainSet.length * 0.5));
    let plattA = 1.0;
    let plattB = 0.0;
    for (let ep = 0; ep < 120; ep++) {
      let gA = 0;
      let gB = 0;
      for (const row of plattSub) {
        let rawLogit = bias;
        for (const k of keys) {
          rawLogit += weights[k] * (((Number(row.features[k]) || 0) - scaler[k].mean) / scaler[k].std);
        }
        const p = sigmoid(plattA * rawLogit + plattB);
        const diff = p - (row.label ? 1 : 0);
        gA += diff * rawLogit;
        gB += diff;
      }
      plattA -= 0.05 * (gA / Math.max(1, plattSub.length));
      plattB -= 0.05 * (gB / Math.max(1, plattSub.length));
    }

    // Avaliação estritamente Fora da Amostra (OOS)
    const oosPreds = oosSet.map(row => {
      let rawLogit = bias;
      for (const k of keys) {
        rawLogit += weights[k] * (((Number(row.features[k]) || 0) - scaler[k].mean) / scaler[k].std);
      }
      const prob = sigmoid(plattA * rawLogit + plattB);
      return { prob, label: row.label ? 1 : 0 };
    });

    const oosMetrics = this.computeCalibrationMetrics(oosPreds);
    const trainBaselineFeatures = trainSet.map(r => keys.reduce((acc, k) => acc + (Number(r.features[k]) || 0), 0) / keys.length);

    const versionId = versionTag || `${modelFamily}-v${Object.keys(this.state.models).length + 1}.0.0`;
    const record = {
      versionId,
      modelFamily,
      createdAt: new Date().toISOString(),
      status: 'CANDIDATE',
      hyperparameters: { l2Lambda, learningRate, epochs, trainRatio },
      featureNames: keys,
      scaler,
      weights,
      bias,
      plattCalibration: { a: plattA, b: plattB },
      trainingWindow: {
        samplesTrain: trainSet.length,
        samplesOOS: oosSet.length,
        startTimestamp: sorted[0].timestamp || null,
        splitTimestamp: oosSet[0].timestamp || null,
        endTimestamp: sorted[sorted.length - 1].timestamp || null
      },
      oosMetrics,
      referenceFeatureDistribution: this.buildQuantileHistogram(trainBaselineFeatures)
    };

    const gatesOk =
      oosMetrics.sampleSize >= this.promotionGates.minOosSampleSize &&
      oosMetrics.brierScore <= this.promotionGates.maxBrierScore &&
      oosMetrics.ece <= this.promotionGates.maxExpectedCalibrationError;

    if (gatesOk) {
      record.status = 'VALIDATED';
    }

    this.state.models[versionId] = record;
    this.persist();
    return { success: true, versionId, status: record.status, oosMetrics, model: record };
  }

  /**
   * Calcula Brier Score, Expected Calibration Error (ECE) em 5 bins, e Win Rate condicional >= 55%
   */
  computeCalibrationMetrics(predictions = []) {
    if (!predictions || predictions.length === 0) {
      return { sampleSize: 0, brierScore: null, ece: null, overallBaseRatePct: 0, highConfSampleSize: 0, highConfWinRatePct: null, reliabilityBins: [] };
    }
    const n = predictions.length;
    const brier = predictions.reduce((s, p) => s + Math.pow(p.prob - p.label, 2), 0) / n;
    const wins = predictions.filter(p => p.label === 1).length;

    const bins = Array.from({ length: 5 }, (_, i) => ({
      range: [i * 0.2, (i + 1) * 0.2],
      count: 0,
      sumProb: 0,
      sumLabel: 0
    }));

    for (const p of predictions) {
      const idx = Math.min(4, Math.max(0, Math.floor(p.prob * 5)));
      bins[idx].count++;
      bins[idx].sumProb += p.prob;
      bins[idx].sumLabel += p.label;
    }

    let ece = 0;
    const reliabilityBins = bins.map(b => {
      if (b.count === 0) return { range: b.range, count: 0, avgPredicted: null, observedFreq: null, gap: 0 };
      const avgPred = b.sumProb / b.count;
      const obsFreq = b.sumLabel / b.count;
      const gap = Math.abs(avgPred - obsFreq);
      ece += (b.count / n) * gap;
      return {
        range: b.range,
        count: b.count,
        avgPredicted: Math.round(avgPred * 1000) / 1000,
        observedFreq: Math.round(obsFreq * 1000) / 1000,
        gap: Math.round(gap * 1000) / 1000
      };
    });

    const highConf = predictions.filter(p => p.prob >= 0.55);
    const highConfWins = highConf.filter(p => p.label === 1).length;

    return {
      sampleSize: n,
      brierScore: Math.round(brier * 10000) / 10000,
      ece: Math.round(ece * 10000) / 10000,
      overallBaseRatePct: Math.round((wins / n) * 1000) / 10,
      highConfSampleSize: highConf.length,
      highConfWinRatePct: highConf.length > 0 ? Math.round((highConfWins / highConf.length) * 1000) / 10 : null,
      reliabilityBins
    };
  }

  /**
   * Promoção controlada de versão com auditoria e preservação de pilha de rollback
   */
  promoteModel(versionId, approvedBy = 'GOVERNANCE_GATE') {
    const model = this.state.models[versionId];
    if (!model) return { success: false, reason: `Versão ${versionId} não encontrada no Registry.` };

    const m = model.oosMetrics || {};
    if (
      !m.sampleSize ||
      m.sampleSize < this.promotionGates.minOosSampleSize ||
      m.brierScore > this.promotionGates.maxBrierScore ||
      m.ece > this.promotionGates.maxExpectedCalibrationError
    ) {
      return {
        success: false,
        reason: `Promoção bloqueada pelos gates de governança: N=${m.sampleSize} (mín ${this.promotionGates.minOosSampleSize}), Brier=${m.brierScore} (máx ${this.promotionGates.maxBrierScore}), ECE=${m.ece} (máx ${this.promotionGates.maxExpectedCalibrationError}).`
      };
    }

    const family = model.modelFamily;
    const prevActive = this.state.activeVersions[family] || null;
    if (prevActive && prevActive !== versionId) {
      this.state.previousActiveStack[family] = this.state.previousActiveStack[family] || [];
      this.state.previousActiveStack[family].push(prevActive);
      if (this.state.models[prevActive]) {
        this.state.models[prevActive].status = 'ARCHIVED_READY_FOR_ROLLBACK';
      }
    }

    model.status = 'ACTIVE';
    model.promotedAt = new Date().toISOString();
    this.state.activeVersions[family] = versionId;

    const evt = {
      action: 'PROMOTE',
      modelFamily: family,
      fromVersion: prevActive,
      toVersion: versionId,
      approvedBy,
      at: model.promotedAt
    };
    this.state.promotionLog.push(evt);
    this.persist();
    this.emit('model_promoted', evt);
    return { success: true, activeVersion: versionId, previousVersion: prevActive };
  }

  /**
   * Rollback determinístico imediato para a versão estável anterior
   */
  rollbackModel(modelFamily, reason = 'Degradação detectada / Model Drift') {
    const current = this.state.activeVersions[modelFamily];
    const stack = this.state.previousActiveStack[modelFamily] || [];
    if (stack.length === 0) {
      return { success: false, reason: `Nenhuma versão anterior disponível na pilha de rollback para ${modelFamily}.` };
    }

    const targetVersion = stack.pop();
    if (current && this.state.models[current]) {
      this.state.models[current].status = 'ROLLED_BACK_QUARANTINED';
      this.state.models[current].quarantinedReason = reason;
    }
    if (this.state.models[targetVersion]) {
      this.state.models[targetVersion].status = 'ACTIVE';
    }
    this.state.activeVersions[modelFamily] = targetVersion;

    const evt = {
      action: 'ROLLBACK',
      modelFamily,
      quarantinedVersion: current,
      restoredVersion: targetVersion,
      reason,
      at: new Date().toISOString()
    };
    this.state.promotionLog.push(evt);
    this.persist();
    this.emit('model_rolled_back', evt);
    return { success: true, quarantinedVersion: current, activeVersion: targetVersion };
  }

  /**
   * Inferência calibrada com Explicabilidade Aditiva por Feature (SHAP-like linear logit attribution)
   */
  predictWithExplanation(modelFamily, featureValues = {}) {
    const activeId = this.state.activeVersions[modelFamily];
    if (!activeId || !this.state.models[activeId]) {
      return { available: false, calibratedProbabilityPct: null, explanation: null };
    }

    const model = this.state.models[activeId];
    const { a, b } = model.plattCalibration || { a: 1, b: 0 };
    const baseProb = sigmoid(a * model.bias + b);

    let rawLogit = model.bias;
    const rawContribs = [];
    for (const k of model.featureNames) {
      const sc = model.scaler[k] || { mean: 0, std: 1 };
      const xNorm = ((Number(featureValues[k]) || 0) - sc.mean) / sc.std;
      const logitDelta = (model.weights[k] || 0) * xNorm;
      rawLogit += logitDelta;
      rawContribs.push({ feature: k, rawValue: featureValues[k], normalizedValue: Math.round(xNorm * 100) / 100, logitContribution: Math.round(logitDelta * 1000) / 1000 });
    }

    const finalProb = sigmoid(a * rawLogit + b);
    const totalProbShift = (finalProb - baseProb) * 100;
    const totalLogitShift = rawLogit - model.bias;

    // Decomposição aditiva proporcional exata: soma das contribuições + baseProb = finalProb
    const attributions = rawContribs.map(c => {
      const pctPts = Math.abs(totalLogitShift) > 1e-9
        ? (c.logitContribution / totalLogitShift) * totalProbShift
        : 0;
      return {
        feature: c.feature,
        value: c.rawValue,
        probabilityImpactPctPts: Math.round(pctPts * 100) / 100,
        direction: pctPts > 0.05 ? 'FAVORAVEL' : (pctPts < -0.05 ? 'CONTRARIA' : 'NEUTRA')
      };
    }).sort((x, y) => Math.abs(y.probabilityImpactPctPts) - Math.abs(x.probabilityImpactPctPts));

    return {
      available: true,
      versionId: activeId,
      baseRateProbabilityPct: Math.round(baseProb * 1000) / 10,
      calibratedProbabilityPct: Math.round(finalProb * 1000) / 10,
      oosBrierScore: model.oosMetrics.brierScore,
      oosSampleSize: model.oosMetrics.sampleSize,
      explanation: {
        topDrivers: attributions.slice(0, 4),
        allFeatureAttributions: attributions
      }
    };
  }

  /**
   * Registra resultado observado pós-trade e verifica Model Drift (degradação de calibração)
   */
  recordPredictionOutcome(modelFamily, predictedProbPct, actualWinBoolean) {
    const prob = Math.max(0, Math.min(1, Number(predictedProbPct) / 100));
    const outcome = actualWinBoolean ? 1 : 0;
    this.state.livePredictions[modelFamily] = this.state.livePredictions[modelFamily] || [];
    this.state.livePredictions[modelFamily].push({ prob, label: outcome, at: new Date().toISOString() });
    if (this.state.livePredictions[modelFamily].length > 200) {
      this.state.livePredictions[modelFamily].shift();
    }

    const drift = this.evaluateModelDrift(modelFamily);
    this.persist();
    return drift;
  }

  evaluateModelDrift(modelFamily) {
    const activeId = this.state.activeVersions[modelFamily];
    const recent = (this.state.livePredictions[modelFamily] || []).slice(-30);
    if (!activeId || !this.state.models[activeId] || recent.length < 15) {
      return { driftDetected: false, status: 'AMOSTRA_RECENTE_INSUFICIENTE', sampleSize: recent.length };
    }

    const baselineBrier = this.state.models[activeId].oosMetrics.brierScore || 0.22;
    const recentBrier = recent.reduce((s, r) => s + Math.pow(r.prob - r.label, 2), 0) / recent.length;
    const brierInflation = recentBrier - baselineBrier;
    const driftDetected = recentBrier > 0.28 || brierInflation > 0.08;

    const result = {
      driftDetected,
      modelFamily,
      versionId: activeId,
      sampleSize: recent.length,
      baselineBrier: Math.round(baselineBrier * 10000) / 10000,
      recentBrier: Math.round(recentBrier * 10000) / 10000,
      brierDegradation: Math.round(brierInflation * 10000) / 10000,
      status: driftDetected ? 'MODEL_DRIFT_DETECTADO' : 'MODELO_ESTAVEL'
    };

    if (driftDetected) {
      this.state.driftLog.push({ type: 'MODEL_DRIFT', ...result, at: new Date().toISOString() });
      this.emit('model_drift_detected', result);
    }
    return result;
  }

  buildQuantileHistogram(values = []) {
    if (!values || values.length < 10) return null;
    const s = values.slice().sort((a, b) => a - b);
    const q = p => s[Math.min(s.length - 1, Math.floor(p * s.length))];
    return { cuts: [q(0.2), q(0.4), q(0.6), q(0.8)], bucketShare: [0.2, 0.2, 0.2, 0.2, 0.2] };
  }

  /**
   * Detecção de Concept Drift via Population Stability Index (PSI) + Page-Hinkley sobre série de mercado
   */
  detectConceptDrift(referenceSeries = [], currentSeries = []) {
    if (!referenceSeries || !currentSeries || referenceSeries.length < 25 || currentSeries.length < 25) {
      return { driftDetected: false, status: 'AMOSTRA_INSUFICIENTE', psi: 0 };
    }

    const refHist = this.buildQuantileHistogram(referenceSeries);
    const counts = [0, 0, 0, 0, 0];
    for (const v of currentSeries) {
      if (v <= refHist.cuts[0]) counts[0]++;
      else if (v <= refHist.cuts[1]) counts[1]++;
      else if (v <= refHist.cuts[2]) counts[2]++;
      else if (v <= refHist.cuts[3]) counts[3]++;
      else counts[4]++;
    }

    let psi = 0;
    for (let i = 0; i < 5; i++) {
      const actualPct = Math.max(0.001, counts[i] / currentSeries.length);
      const expectedPct = refHist.bucketShare[i];
      psi += (actualPct - expectedPct) * Math.log(actualPct / expectedPct);
    }

    // Page-Hinkley test para mudança abrupta de média
    const refMean = referenceSeries.reduce((a, b) => a + b, 0) / referenceSeries.length;
    const refStd = Math.max(1e-6, Math.sqrt(referenceSeries.reduce((a, b) => a + Math.pow(b - refMean, 2), 0) / referenceSeries.length));
    let cumSum = 0;
    let minCum = 0;
    let maxPh = 0;
    for (const x of currentSeries) {
      const z = (x - refMean) / refStd;
      cumSum += z - 0.15;
      minCum = Math.min(minCum, cumSum);
      maxPh = Math.max(maxPh, cumSum - minCum);
    }

    const psiRounded = Math.round(psi * 10000) / 10000;
    const phRounded = Math.round(maxPh * 100) / 100;
    // PSI >= 0.25 é o padrão bancário/institucional para mudança significativa de distribuição
    const driftDetected = psiRounded >= 0.25 || phRounded >= 12.0;

    const res = {
      driftDetected,
      psi: psiRounded,
      pageHinkleyStat: phRounded,
      severity: psiRounded >= 0.25 ? 'ALTA' : (psiRounded >= 0.10 ? 'MODERADA' : 'BAIXA'),
      status: driftDetected ? 'CONCEPT_DRIFT_ESTRUTURAL' : 'DISTRIBUICAO_ESTACIONARIA'
    };

    if (driftDetected) {
      this.state.driftLog.push({ type: 'CONCEPT_DRIFT', ...res, at: new Date().toISOString() });
      if (this.state.driftLog.length > 100) this.state.driftLog.shift();
      this.emit('concept_drift_detected', res);
    }
    return res;
  }

  getGovernanceSummary() {
    return {
      activeVersions: this.state.activeVersions,
      rollbackReadyFamilies: Object.keys(this.state.previousActiveStack).filter(k => (this.state.previousActiveStack[k] || []).length > 0),
      totalRegisteredModels: Object.keys(this.state.models).length,
      recentPromotions: this.state.promotionLog.slice(-5),
      recentDriftEvents: this.state.driftLog.slice(-5)
    };
  }
}

module.exports = new AiGovernanceRegistry();
module.exports.AiGovernanceRegistry = AiGovernanceRegistry;
