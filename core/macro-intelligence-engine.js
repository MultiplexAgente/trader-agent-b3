/**
 * macro-intelligence-engine.js
 * Macro Intelligence Engine (inspirado nos princípios públicos do Método Macro — 4 Pilares + 3 Sinais Globais)
 *
 * Arquitetura em 5 Camadas:
 * - Camada 1: Coleta Macroeconômica (DXY, S&P 500, Nasdaq, Brent, US 10Y, USD/BRL, IBOV, Selic, PTAX, Eventos)
 * - Camada 2: Macro Factor Intelligence (variação, direção, conflitos/divergências entre grupos)
 * - Camada 3: Dominant Driver Detection (descobre qual fator está comandando o mercado no momento)
 * - Camada 4: Macro Regime Classifier (RISK_ON, RISK_OFF, MISTO_CONFLITO, TRANSICAO, EVENTO_RISCO)
 * - Camada 5: WIN Macro AI & WDO Macro AI (lado preferencial, confiança, fatores favoráveis/contrários, invalidação)
 *
 * REGRA INVIOLÁVEL:
 * - O Macro AI define o lado preferencial (Pilar 1: Diagnóstico de Direção), mas NUNCA obriga entrada sozinho.
 * - Em Replay histórico de data passada, permanece neutro para não contaminar o passado com cotações de hoje.
 */

const fs = require('fs');
const path = require('path');

const MACRO_MEMORY_PATH = path.join(__dirname, '..', 'data', 'macro-memory.json');

class MacroIntelligenceEngine {
  constructor() {
    this.memory = this._loadMemory();
    this.lastDiagnosis = { WIN: null, WDO: null };
  }

  _loadMemory() {
    try {
      if (fs.existsSync(MACRO_MEMORY_PATH)) {
        return JSON.parse(fs.readFileSync(MACRO_MEMORY_PATH, 'utf8'));
      }
    } catch { /* fallback */ }
    return { updatedAt: new Date().toISOString(), byRegimeAsset: {} };
  }

  _saveMemory() {
    try {
      this.memory.updatedAt = new Date().toISOString();
      fs.writeFileSync(MACRO_MEMORY_PATH, JSON.stringify(this.memory, null, 2), 'utf8');
    } catch { /* non-blocking */ }
  }

  /**
   * Analisa o cenário global ao vivo e produz diagnóstico direcional específico para WIN ou WDO.
   */
  analyze({ ativo = 'WDO', macroReport = null, isReplay = false }) {
    if (isReplay || !macroReport || !macroReport.globalQuotes) {
      return {
        available: false,
        ativo,
        isReplay: Boolean(isReplay),
        macroRegime: 'NEUTRO_REPLAY',
        dominantDriver: 'NENHUM',
        preferredSide: 'NEUTRAL',
        confidence: 0,
        score: 0,
        supportingFactors: [],
        opposingFactors: [],
        invalidationCondition: isReplay ? 'Replay histórico: macro atual desativado.' : 'Sem cotações globais disponíveis.',
        pillarSummary: 'Macro inativo (Replay ou sem feed global).'
      };
    }

    const q = macroReport.globalQuotes || {};
    const dxyChg = Number((q.dxy && q.dxy.changePct) || 0);
    const spChg = Number((q.sp500 && q.sp500.changePct) || 0);
    const nqChg = Number((q.nasdaq && q.nasdaq.changePct) || 0);
    const eqAvg = Number(((spChg + nqChg) / 2).toFixed(2));
    const brentChg = Number((q.brent && q.brent.changePct) || 0);
    const us10yChg = Number((q.us10y && q.us10y.changePct) || 0);
    const usdBrlChg = Number((q.usdBrl && q.usdBrl.changePct) || 0);
    const ibovChg = Number((q.ibov && q.ibov.changePct) || 0);
    const hasEventLockout = Boolean(macroReport.calendarLockout && macroReport.calendarLockout.active);

    // CAMADA 2 & 3 — Detecção do Fator Dominante (magnitude normalizada por volatilidade típica de cada fator)
    const drivers = [
      { id: 'DOLAR_GLOBAL_DXY', label: `DXY ${dxyChg >= 0 ? '+' : ''}${dxyChg}%`, mag: Math.abs(dxyChg) / 0.25 },
      { id: 'APETITE_RISCO_BOLSAS', label: `S&P/Nasdaq ${eqAvg >= 0 ? '+' : ''}${eqAvg}%`, mag: Math.abs(eqAvg) / 0.45 },
      { id: 'COMMODITIES_PETROLEO', label: `Brent ${brentChg >= 0 ? '+' : ''}${brentChg}%`, mag: Math.abs(brentChg) / 1.20 },
      { id: 'JUROS_EUA_US10Y', label: `US10Y ${us10yChg >= 0 ? '+' : ''}${us10yChg}%`, mag: Math.abs(us10yChg) / 0.80 },
      { id: 'RISCO_BRASIL_CAMBIO', label: `USD/BRL ${usdBrlChg >= 0 ? '+' : ''}${usdBrlChg}%`, mag: Math.abs(usdBrlChg) / 0.40 },
      { id: 'FLUXO_LOCAL_IBOV', label: `IBOV ${ibovChg >= 0 ? '+' : ''}${ibovChg}%`, mag: Math.abs(ibovChg) / 0.60 }
    ].sort((a, b) => b.mag - a.mag);

    const dominant = drivers[0];

    // CAMADA 4 — Macro Regime Classifier (trata cenários mistos honestamente, sem forçar Risk-On/Risk-Off!)
    const dxyUp = dxyChg >= 0.15;
    const dxyDown = dxyChg <= -0.15;
    const eqUp = eqAvg >= 0.20;
    const eqDown = eqAvg <= -0.20;

    let macroRegime = 'TRANSICAO';
    if (hasEventLockout) {
      macroRegime = 'EVENTO_RISCO';
    } else if (dxyDown && eqUp) {
      macroRegime = 'RISK_ON';
    } else if (dxyUp && eqDown) {
      macroRegime = 'RISK_OFF';
    } else if ((dxyUp && eqUp) || (dxyDown && eqDown)) {
      macroRegime = 'MISTO_CONFLITO';
    } else if (usdBrlChg >= 0.45 && ibovChg <= -0.35) {
      macroRegime = 'RISK_OFF';
    } else if (usdBrlChg <= -0.45 && ibovChg >= 0.35) {
      macroRegime = 'RISK_ON';
    }

    // CAMADA 5 — WIN Macro AI vs WDO Macro AI (transmissão específica para cada ativo na B3)
    let score = 0; // positivo = BUY, negativo = SELL
    const supporting = [];
    const opposing = [];

    if (ativo === 'WDO') {
      // DXY (Sinal 1)
      if (dxyChg >= 0.12) { score += Math.min(28, dxyChg * 55); supporting.push(`DXY em alta (${dxyChg}%) fortalece dólar global.`); }
      else if (dxyChg <= -0.12) { score += Math.max(-28, dxyChg * 55); opposing.push(`DXY em queda (${dxyChg}%) enfraquece dólar global.`); }

      // Bolsas EUA (Sinal 2 — inverso para WDO)
      if (eqAvg <= -0.15) { score += Math.min(22, Math.abs(eqAvg) * 35); supporting.push(`Bolsas EUA negativas (${eqAvg}%) favorecem proteção em dólar.`); }
      else if (eqAvg >= 0.15) { score -= Math.min(22, eqAvg * 35); opposing.push(`Bolsas EUA positivas (+${eqAvg}%) reduzem prêmio no dólar.`); }

      // Petróleo Brent (Sinal 3 — queda forte do petróleo tende a pressionar moedas emergentes / ajudar WDO)
      if (brentChg <= -1.0) { score += Math.min(16, Math.abs(brentChg) * 6); supporting.push(`Brent em queda forte (${brentChg}%) pressiona emergentes/BRL.`); }
      else if (brentChg >= 1.0) { score -= Math.min(14, brentChg * 5); opposing.push(`Brent em alta (+${brentChg}%) traz fluxo de commodities para BRL.`); }

      // US 10Y Treasury (alta de juros EUA atrai dólar)
      if (us10yChg >= 0.40) { score += Math.min(16, us10yChg * 15); supporting.push(`US10Y subindo (+${us10yChg}%) fortalece dólar.`); }
      else if (us10yChg <= -0.40) { score -= Math.min(16, Math.abs(us10yChg) * 15); opposing.push(`US10Y caindo (${us10yChg}%) alivia dólar.`); }

      // USD/BRL Spot (transmissão direta Brasil)
      if (usdBrlChg >= 0.25) { score += Math.min(24, usdBrlChg * 30); supporting.push(`USD/BRL Spot em alta (+${usdBrlChg}%) confirma pressão compradora.`); }
      else if (usdBrlChg <= -0.25) { score -= Math.min(24, Math.abs(usdBrlChg) * 30); opposing.push(`USD/BRL Spot em queda (${usdBrlChg}%) confirma alívio cambial.`); }
    } else {
      // WIN (Mini-Índice Ibovespa)
      if (eqAvg >= 0.15) { score += Math.min(28, eqAvg * 40); supporting.push(`S&P/Nasdaq em alta (+${eqAvg}%) sustentam apetite a risco.`); }
      else if (eqAvg <= -0.15) { score += Math.max(-28, eqAvg * 40); opposing.push(`S&P/Nasdaq em queda (${eqAvg}%) pesam sobre o WIN.`); }

      if (dxyChg <= -0.12) { score += Math.min(20, Math.abs(dxyChg) * 45); supporting.push(`DXY recuando (${dxyChg}%) favorece emergentes.`); }
      else if (dxyChg >= 0.12) { score -= Math.min(20, dxyChg * 45); opposing.push(`DXY subindo (+${dxyChg}%) drena liquidez de emergentes.`); }

      if (brentChg >= 0.80) { score += Math.min(16, brentChg * 7); supporting.push(`Brent em alta (+${brentChg}%) ajuda PETR4/IBOV.`); }
      else if (brentChg <= -0.80) { score -= Math.min(16, Math.abs(brentChg) * 7); opposing.push(`Brent em queda (${brentChg}%) pesa sobre PETR4/IBOV.`); }

      if (us10yChg <= -0.40) { score += Math.min(15, Math.abs(us10yChg) * 14); supporting.push(`US10Y em queda (${us10yChg}%) alivia juros futuros.`); }
      else if (us10yChg >= 0.40) { score -= Math.min(15, us10yChg * 14); opposing.push(`US10Y em alta (+${us10yChg}%) pressiona curva DI.`); }

      if (ibovChg >= 0.25) { score += Math.min(22, ibovChg * 25); supporting.push(`Ibovespa à vista positivo (+${ibovChg}%).`); }
      else if (ibovChg <= -0.25) { score -= Math.min(22, Math.abs(ibovChg) * 25); opposing.push(`Ibovespa à vista negativo (${ibovChg}%).`); }
    }

    score = Number(Math.max(-100, Math.min(100, score)).toFixed(1));
    const conflictPenalty = (macroRegime === 'MISTO_CONFLITO' || (supporting.length > 0 && opposing.length > 0 && Math.abs(score) < 25)) ? 15 : 0;
    const rawConf = Math.min(95, Math.max(20, Math.round(40 + Math.abs(score) * 0.65 - conflictPenalty)));
    const preferredSide = hasEventLockout
      ? 'NEUTRAL'
      : (score >= 16 ? 'BUY' : (score <= -16 ? 'SELL' : 'NEUTRAL'));

    const invalidationCondition = preferredSide === 'BUY'
      ? (ativo === 'WDO' ? 'Invalidado se DXY virar negativo forte e S&P/Nasdaq acelerarem alta.' : 'Invalidado se S&P/Nasdaq virarem negativos e DXY/US10Y dispararem.')
      : (preferredSide === 'SELL'
          ? (ativo === 'WDO' ? 'Invalidado se DXY e US10Y dispararem com bolsas caindo.' : 'Invalidado se S&P/Nasdaq virarem para alta forte com alívio no DXY.')
          : 'Cenário misto/transição — aguardar definição de driver dominante.');

    const diag = {
      available: true,
      ativo,
      isReplay: false,
      macroRegime,
      dominantDriver: dominant.id,
      dominantDriverLabel: dominant.label,
      preferredSide,
      confidence: rawConf,
      score,
      supportingFactors: preferredSide === 'SELL' ? opposing : supporting,
      opposingFactors: preferredSide === 'SELL' ? supporting : opposing,
      invalidationCondition,
      snapshot: { dxyChg, spChg, nqChg, brentChg, us10yChg, usdBrlChg, ibovChg },
      updatedAt: new Date().toISOString()
    };

    this.lastDiagnosis[ativo] = diag;
    return diag;
  }

  /**
   * Macro Memory: registra resultado real de um trade por (ativo, macroRegime, alinhado ou contra macro)
   * para validação estatística contínua.
   */
  recordOutcome({ ativo = 'WDO', macroRegime = 'TRANSICAO', alignedWithMacro = true, pnlPoints = 0 }) {
    const key = `${ativo}::${macroRegime}::${alignedWithMacro ? 'ALIGNED' : 'COUNTER'}`;
    if (!this.memory.byRegimeAsset[key]) {
      this.memory.byRegimeAsset[key] = { trades: 0, wins: 0, netPts: 0, winRatePct: 0 };
    }
    const s = this.memory.byRegimeAsset[key];
    s.trades++;
    if (Number(pnlPoints) > 0) s.wins++;
    s.netPts = Number((s.netPts + Number(pnlPoints || 0)).toFixed(2));
    s.winRatePct = Number(((s.wins / s.trades) * 100).toFixed(1));
    this._saveMemory();
    return s;
  }

  getStatus() {
    return {
      lastDiagnosis: this.lastDiagnosis,
      macroMemory: this.memory.byRegimeAsset
    };
  }
}

module.exports = { MacroIntelligenceEngine };
