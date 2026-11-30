/**
 * capacity-scaler.js
 * Módulo de Avaliação de Capacidade Operacional e Escalabilidade (1 a 100 Contratos)
 * 
 * ARQUITETURA PARA ESCALA PROGRESSIVA:
 * - O agente inicia operando estritamente 1 contrato durante o treinamento e simulação.
 * - O aumento de contratos de 1 até 100 é condicionado a critérios estatísticos e operacionais objetivos.
 * - Avalia impacto de mercado (Market Impact), consumo do book de ofertas (Slippage não-linear),
 *   custos regulatórios B3 e degradação da relação risco/retorno antes de qualquer elevação de lote.
 */

class CapacityScaler {
  constructor() {
    this.currentContracts = 1; // Lote ativo inicial: estritamente 1 contrato
    this.maxTargetContracts = 100; // Teto arquitetural de longo prazo

    // Parâmetros de microestrutura e liquidez de mercado da B3
    this.marketMicrostructure = {
      WIN: {
        name: 'Mini-Índice B3 (WIN)',
        tickSize: 5,
        tickValue: 0.20, // R$ 0,20 por ponto por contrato
        avgBookDepthPerLevel: 350, // Contratos médios por nível no Book (1 a 3 níveis)
        feePerContractRoundTurn: 0.50, // R$ 0,50 B3 por contrato round-turn
        typicalBaseVolume1m: 12000 // Volume médio de contratos por minuto em horário de pico
      },
      WDO: {
        name: 'Mini-Dólar B3 (WDO)',
        tickSize: 0.5,
        tickValue: 10.0, // R$ 10,00 por ponto por contrato (R$ 5,00 por tick)
        avgBookDepthPerLevel: 120, // Contratos médios por nível no Book
        feePerContractRoundTurn: 2.30, // R$ 2,30 B3 por contrato round-turn
        typicalBaseVolume1m: 3500 // Volume médio de contratos por minuto
      }
    };

    // Critérios mínimos exigidos para autorizar escala de exposição
    this.scalingCriteria = {
      minSimulationTrades: 100, // Amostra mínima de 100 operações em simulação com dados reais
      minWinRatePct: 55.0,      // Taxa de acerto mínima observada
      minProfitFactor: 1.50,    // Fator de lucro mínimo
      maxDrawdownPct: 15.0,     // Rebaixamento máximo permitido
      maxBrierScore: 0.200,     // Calibração probabilística rigorosa
      minFillQualityPct: 90.0   // Qualidade mínima de preenchimento de ordens
    };
  }

  /**
   * Retorna a alocação atual de contratos e tier de validação
   */
  getAllocation(ativo = 'WIN') {
    return {
      ativo,
      contracts: this.currentContracts,
      tier: this.currentContracts === 1 ? 'TIER_1_SIMULACAO_EXPLORATORIA' : `TIER_${this.currentContracts}_CONTRATOS`,
      maxTarget: this.maxTargetContracts,
      status: 'CONTROLE_ESTRITO_CAPITAL'
    };
  }

  /**
   * Modela o impacto de mercado (Market Impact) estimado para um determinado tamanho de lote
   * Suporta chamada com (contracts, ativo) ou (ativo, contracts)
   */
  estimateMarketImpact(arg1, arg2) {
    let contracts = typeof arg1 === 'number' ? arg1 : (typeof arg2 === 'number' ? arg2 : 1);
    let rawAtivo = typeof arg1 === 'string' ? arg1 : (typeof arg2 === 'string' ? arg2 : 'WIN');
    const cleanAtivo = (rawAtivo || 'WIN').toUpperCase().replace('$', '').replace('D', 'DO').startsWith('WD') ? 'WDO' : 'WIN';
    
    const micro = this.marketMicrostructure[cleanAtivo] || this.marketMicrostructure.WIN;
    const qty = Math.max(1, Math.min(this.maxTargetContracts, contracts));

    // Impacto institucional: lei da raiz quadrada do volume relativo
    const relativeVolume = qty / micro.typicalBaseVolume1m;
    const squareRootImpactPts = Math.round(micro.tickSize * 2 * Math.sqrt(relativeVolume * 100) * 100) / 100;

    // Consumo de profundidade do Book de ofertas
    const depthLevelsConsumed = Math.max(0, (qty - 1) / micro.avgBookDepthPerLevel);
    // Para 1 contrato, slippage é nulo/mínimo; para lotes maiores cresce exponencialmente
    const baseSlippageTicks = qty === 1 ? 0.0 : Math.max(0.5, Math.pow(depthLevelsConsumed, 0.75) * 2);
    const expectedSlippagePts = Math.round(baseSlippageTicks * micro.tickSize * 10) / 10;
    const regulatoryFeesBRL = Math.round(qty * micro.feePerContractRoundTurn * 100) / 100;
    const slippageCostBRL = Math.round(expectedSlippagePts * micro.tickValue * qty * 100) / 100;

    return {
      ativo: cleanAtivo,
      contracts: qty,
      depthLevelsConsumed: Math.round(depthLevelsConsumed * 100) / 100,
      squareRootImpactPts,
      expectedSlippagePts,
      estimatedSlippagePts: expectedSlippagePts,
      slippageCostBRL,
      regulatoryFeesBRL,
      totalExecutionCostBRL: Math.round((slippageCostBRL + regulatoryFeesBRL) * 100) / 100
    };
  }

  /**
   * Avalia a degradação da expectativa matemática de uma estratégia ao escalar de 1 para N contratos
   * Suporta (grossGain, grossLoss, winRatePct, contracts, ativo) OU (ativo, contracts, grossGain, grossLoss, winRatePct)
   */
  evaluateEdgeDegradation(arg1, arg2, arg3, arg4, arg5) {
    let ativo = 'WIN';
    let contracts = 1;
    let grossGain = 200;
    let grossLoss = 200;
    let winRatePct = 55;

    if (typeof arg1 === 'string') {
      ativo = arg1;
      contracts = typeof arg2 === 'number' ? arg2 : 1;
      grossGain = typeof arg3 === 'number' ? arg3 : 200;
      grossLoss = typeof arg4 === 'number' ? arg4 : 200;
      winRatePct = typeof arg5 === 'number' ? arg5 : 55;
    } else {
      grossGain = typeof arg1 === 'number' ? arg1 : 200;
      grossLoss = typeof arg2 === 'number' ? arg2 : 200;
      winRatePct = typeof arg3 === 'number' ? arg3 : 55;
      contracts = typeof arg4 === 'number' ? arg4 : 1;
      ativo = typeof arg5 === 'string' ? arg5 : 'WIN';
    }

    const cleanAtivo = (ativo || 'WIN').toUpperCase().replace('$', '').replace('D', 'DO').startsWith('WD') ? 'WDO' : 'WIN';
    const micro = this.marketMicrostructure[cleanAtivo] || this.marketMicrostructure.WIN;
    const impact = this.estimateMarketImpact(contracts, cleanAtivo);

    // Slippage degrada entrada e saída
    const effectiveGainPts = Math.max(0, grossGain - (impact.expectedSlippagePts * 2));
    const effectiveLossPts = grossLoss + (impact.expectedSlippagePts * 2);

    const winRate = winRatePct / 100;
    const grossExpectancyPts = (winRate * grossGain) - ((1 - winRate) * grossLoss);
    const netExpectancyPts = (winRate * effectiveGainPts) - ((1 - winRate) * effectiveLossPts) - (impact.regulatoryFeesBRL / (contracts * micro.tickValue));

    const grossExpectancyBRL = grossExpectancyPts * micro.tickValue * contracts;
    const netExpectancyBRL = netExpectancyPts * micro.tickValue * contracts;

    const slippageErosionPct = grossExpectancyPts > 0 
      ? Math.max(0, Math.round(((grossExpectancyPts - netExpectancyPts) / grossExpectancyPts) * 1000) / 10)
      : 100;

    return {
      ativo: cleanAtivo,
      contracts,
      grossExpectancyPts: Math.round(grossExpectancyPts * 10) / 10,
      netExpectancyPts: Math.round(netExpectancyPts * 10) / 10,
      grossExpectancyBRL: Math.round(grossExpectancyBRL * 100) / 100,
      netExpectancyBRL: Math.round(netExpectancyBRL * 100) / 100,
      slippageErosionPct,
      isViable: netExpectancyBRL > 0
    };
  }

  /**
   * Avalia objetivamente se o agente cumpre todos os requisitos para avançar para o próximo lote
   */
  evaluateScaleOpportunity(ativoOrStats, statsOrNull) {
    const stats = (typeof ativoOrStats === 'object' && ativoOrStats !== null) ? ativoOrStats : (statsOrNull || {});
    return this.evaluateScaleEligibility(stats);
  }

  evaluateScaleEligibility(stats = {}) {
    const totalTrades = stats.totalSimulationTrades || stats.sampleSize || 0;
    const winRate = stats.observedWinRate !== undefined ? stats.observedWinRate : (stats.winRate ? stats.winRate * 100 : 0);
    const pf = stats.observedProfitFactor || stats.profitFactor || 0;
    const dd = stats.observedMaxDrawdownPct !== undefined ? stats.observedMaxDrawdownPct : (stats.maxDrawdownPct ? stats.maxDrawdownPct * 100 : 0);
    const brier = stats.observedBrierScore !== undefined ? stats.observedBrierScore : (stats.brierScore !== undefined ? stats.brierScore : 1.0);
    const fillQ = stats.observedFillQuality !== undefined ? stats.observedFillQuality : (stats.fillQualityPct || 0);

    const checks = [
      {
        criterion: 'Amostra Mínima em Simulação',
        target: `>= ${this.scalingCriteria.minSimulationTrades} trades`,
        current: `${totalTrades} trades`,
        met: totalTrades >= this.scalingCriteria.minSimulationTrades
      },
      {
        criterion: 'Taxa de Acerto Observada',
        target: `>= ${this.scalingCriteria.minWinRatePct}%`,
        current: `${winRate.toFixed(1)}%`,
        met: winRate >= this.scalingCriteria.minWinRatePct
      },
      {
        criterion: 'Fator de Lucro (Profit Factor)',
        target: `>= ${this.scalingCriteria.minProfitFactor}`,
        current: pf.toFixed(2),
        met: pf >= this.scalingCriteria.minProfitFactor
      },
      {
        criterion: 'Rebaixamento Máximo (Drawdown)',
        target: `<= ${this.scalingCriteria.maxDrawdownPct}%`,
        current: `${dd.toFixed(1)}%`,
        met: dd <= this.scalingCriteria.maxDrawdownPct
      },
      {
        criterion: 'Calibração Probabilística (Brier Score)',
        target: `<= ${this.scalingCriteria.maxBrierScore}`,
        current: brier !== null ? brier.toFixed(3) : 'Sem calibração',
        met: brier !== null && brier <= this.scalingCriteria.maxBrierScore
      },
      {
        criterion: 'Qualidade de Execução dos Fills',
        target: `>= ${this.scalingCriteria.minFillQualityPct}%`,
        current: `${fillQ.toFixed(1)}%`,
        met: fillQ >= this.scalingCriteria.minFillQualityPct
      }
    ];

    const allMet = checks.every(c => c.met);
    const rejectionReasons = checks.filter(c => !c.met).map(c => `${c.criterion}: atual ${c.current} vs exigido ${c.target}`);

    let nextTierContracts = this.currentContracts;
    if (allMet) {
      if (this.currentContracts === 1) nextTierContracts = 2;
      else if (this.currentContracts === 2) nextTierContracts = 5;
      else if (this.currentContracts === 5) nextTierContracts = 10;
      else if (this.currentContracts === 10) nextTierContracts = 25;
      else if (this.currentContracts === 25) nextTierContracts = 50;
      else if (this.currentContracts === 50) nextTierContracts = 100;
    }

    return {
      canScale: allMet,
      eligibleForScaleUp: allMet,
      currentActiveContracts: this.currentContracts,
      recommendedNextContracts: nextTierContracts,
      scalingProgressPct: Math.round((this.currentContracts / this.maxTargetContracts) * 100),
      criteriaChecks: checks,
      rejectionReasons,
      status: allMet ? 'ELEGIVEL_PARA_EXPANSAO_PROGRESSIVA' : 'MANTIDO_EM_LOTE_MINIMO_1_CONTRATO',
      recommendation: allMet
        ? `Critérios cumpridos com sucesso. Autorizada expansão gradual para ${nextTierContracts} contratos em ambiente de simulação.`
        : 'Manter estritamente 1 contrato. É necessário consolidar evidências estatísticas comprovadas antes de expandir a exposição.'
    };
  }
}

module.exports = new CapacityScaler();
