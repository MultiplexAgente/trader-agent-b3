/**
 * trade-evaluator-ai.js
 * Trade Evaluator AI + Counterfactual Learning Engine
 *
 * Separa rigorosamente:
 * 1. Qualidade da Decisão (BOA_DECISAO / DECISAO_NEUTRA / DECISAO_RUIM)
 * 2. Qualidade da Execução (EXECUCAO_LIMPA / SLIPPAGE_ELEVADO / PROBLEMA_EXECUCAO)
 * 3. Resultado Financeiro (LUCRO / EMPATE / PREJUIZO)
 *
 * Nunca classifica automaticamente todo WIN como boa decisão nem todo LOSS como erro.
 * Calcula cenários contrafactuais realistas (com custos e slippage, sem presumir fill no topo/fundo).
 */

class TradeEvaluatorAI {
  evaluate({ opportunity, execution = null, outcome = null, futureBars = [] }) {
    const errorTags = [];
    const winTags = [];
    const ind = (opportunity && opportunity.indicators) || {};
    const flow = (opportunity && opportunity.orderflow) || {};
    const action = String((opportunity && opportunity.decision) || 'WAIT').toUpperCase();
    const regime = String((opportunity && opportunity.regime) || 'INDEFINIDO').toUpperCase();
    const setup = String((opportunity && opportunity.setup) || 'NONE').toUpperCase();
    const isWdo = (opportunity && opportunity.ativo) === 'WDO';

    // Avaliação de WAIT (evitou entrada desfavorável?)
    if (action === 'WAIT') {
      const cf = this.computeCounterfactuals({ opportunity, futureBars, actualNetPts: 0 });
      const bestAlt = cf.reduce((best, c) => (c.netPoints > (best ? best.netPoints : -Infinity) ? c : best), null);
      if (!bestAlt || bestAlt.netPoints <= 0) {
        winTags.push('WAIT_EVITOU_ENTRADA_DESFAVORAVEL');
      }
      return {
        evaluationId: `eval-${opportunity.opportunityId}`,
        opportunityId: opportunity.opportunityId,
        decisionQuality: winTags.length > 0 ? 'BOA_DECISAO' : 'DECISAO_NEUTRA',
        executionQuality: 'NAO_APLICAVEL',
        financialResult: 'NEUTRO',
        errorTags,
        winTags,
        counterfactuals: cf,
        summary: winTags.length > 0
          ? 'WAIT preservou capital evitando cenário de expectativa negativa.'
          : 'WAIT em cenário neutro ou com oportunidade moderada.'
      };
    }

    const netPts = outcome ? Number(outcome.grossPoints || 0) : 0;
    const netBRL = outcome ? Number(outcome.netPnlBRL || 0) : 0;
    const mfe = outcome ? Number(outcome.mfePts || 0) : 0;
    const mae = outcome ? Number(outcome.maePts || 0) : 0;
    const giveback = outcome ? Number(outcome.givebackPts || 0) : 0;
    const slippage = execution ? Number(execution.slippagePts || 0) : 0;

    // 1. Diagnóstico de erros estruturais e de fluxo (independente do PnL)
    if ((action === 'BUY' && regime === 'TENDENCIA_BAIXA') || (action === 'SELL' && regime === 'TENDENCIA_ALTA')) {
      errorTags.push('OPERACAO_CONTRA_REGIME');
    }
    if (regime === 'LATERAL' && setup.includes('ROMPIMENTO')) {
      errorTags.push('FALSO_ROMPIMENTO');
    }
    if ((action === 'BUY' && flow.absorptionSide === 'SELL') || (action === 'SELL' && flow.absorptionSide === 'BUY')) {
      errorTags.push('ABSORCAO_IGNORADA');
    }
    if ((action === 'BUY' && Number(flow.aggressionBuyPct || 50) <= 42) || (action === 'SELL' && Number(flow.aggressionBuyPct || 50) >= 58)) {
      errorTags.push('AGRESSAO_CONTRARIA_IGNORADA');
    }
    if (ind.distEma9Pts != null && Math.abs(ind.distEma9Pts) > (isWdo ? 5.5 : 200)) {
      errorTags.push('ENTRADA_ATRASADA');
    }
    if (mae > (isWdo ? 4.0 : 160) && mfe > (isWdo ? 5.0 : 200) && netPts < 0) {
      errorTags.push('ENTRADA_ANTECIPADA');
    }
    if (mfe >= (isWdo ? 6.0 : 220) && giveback >= mfe * 0.65) {
      errorTags.push('LUCRO_DEVOLVIDO_EXCESSIVAMENTE');
    }
    if (netPts > 0 && mfe > netPts * 2.2 && outcome && outcome.exitReason === 'MANUAL_EARLY') {
      errorTags.push('SAIDA_PREMATURA');
    }
    if (opportunity.hourBrt != null && (opportunity.hourBrt < 9 || opportunity.hourBrt >= 17)) {
      errorTags.push('HORARIO_DESFAVORAVEL');
    }

    // 2. Diagnóstico de acertos estruturais
    if (errorTags.length === 0) {
      if (setup.includes('PULLBACK')) winTags.push('PULLBACK_CORRETO');
      if (setup.includes('ROMPIMENTO')) winTags.push('ROMPIMENTO_CONFIRMADO');
      if ((action === 'BUY' && flow.absorptionSide === 'BUY') || (action === 'SELL' && flow.absorptionSide === 'SELL')) {
        winTags.push('ABSORCAO_IDENTIFICADA');
      }
      if (winTags.length === 0) winTags.push('ENTRADA_COM_CONFIRMACAO');
    }
    if (mfe >= (isWdo ? 5.0 : 180) && giveback <= mfe * 0.35 && netPts > 0) {
      winTags.push('PROTECAO_EFICIENTE_LUCRO');
    }

    // 3. Separação estrita: Qualidade da Decisão vs Execução vs Financeiro
    const decisionQuality = errorTags.length >= 2
      ? 'DECISAO_RUIM'
      : (errorTags.length === 0 ? 'BOA_DECISAO' : 'DECISAO_PARCIAL');
    const executionQuality = slippage > (isWdo ? 1.5 : 40)
      ? 'SLIPPAGE_ELEVADO'
      : (execution && execution.status === 'FAILED' ? 'PROBLEMA_EXECUCAO' : 'EXECUCAO_LIMPA');
    const financialResult = netBRL > 0 ? 'LUCRO' : (netBRL < 0 ? 'PREJUIZO' : 'EMPATE');

    const counterfactuals = this.computeCounterfactuals({ opportunity, futureBars, actualNetPts: netPts });

    return {
      evaluationId: `eval-${opportunity.opportunityId}`,
      opportunityId: opportunity.opportunityId,
      decisionQuality,
      executionQuality,
      financialResult,
      errorTags,
      winTags,
      counterfactuals,
      summary: `Decisão=${decisionQuality} | Execução=${executionQuality} | Financeiro=${financialResult} (${netPts} pts) | Erros=[${errorTags.join(',')}] | Acertos=[${winTags.join(',')}]`
    };
  }

  /**
   * Counterfactual Learning: simula 6 cenários realistas (sem fill em máximo/mínimo do candle)
   */
  computeCounterfactuals({ opportunity, futureBars = [], actualNetPts = 0 }) {
    const isWdo = (opportunity && opportunity.ativo) === 'WDO';
    const pointVal = isWdo ? 10 : 0.2;
    const slip = isWdo ? 0.5 : 15;
    const costBRL = isWdo ? 3.0 : 1.0;
    const stopPts = isWdo ? 6.0 : 250;
    const targetPts = isWdo ? 10.0 : 400;
    const side = opportunity.decision === 'SELL' ? 'SELL' : 'BUY';

    const simFromBar = (barIdx, label) => {
      if (!futureBars || barIdx >= futureBars.length) {
        return { opportunityId: opportunity.opportunityId, scenario: label, simulatedEntry: null, simulatedExit: null, netPoints: 0, netBRL: 0, betterThanActual: false };
      }
      // Fill realista no fechamento/abertura da barra seguinte + slippage (NUNCA no high/low extremo)
      const entryRaw = Number(futureBars[barIdx].open || futureBars[barIdx].close || opportunity.plannedEntry || 0);
      const entry = side === 'BUY' ? entryRaw + slip : entryRaw - slip;
      let exit = Number(futureBars[futureBars.length - 1].close || entry);
      for (let j = barIdx + 1; j < futureBars.length; j++) {
        const b = futureBars[j];
        if (side === 'BUY') {
          if (b.low <= entry - stopPts) { exit = entry - stopPts - slip; break; }
          if (b.high >= entry + targetPts) { exit = entry + targetPts - slip; break; }
        } else {
          if (b.high >= entry + stopPts) { exit = entry + stopPts + slip; break; }
          if (b.low <= entry - targetPts) { exit = entry - targetPts + slip; break; }
        }
      }
      const pts = Number((side === 'BUY' ? (exit - entry) : (entry - exit)).toFixed(2));
      const brl = Number((pts * pointVal - costBRL).toFixed(2));
      return {
        opportunityId: opportunity.opportunityId,
        scenario: label,
        simulatedEntry: Number(entry.toFixed(2)),
        simulatedExit: Number(exit.toFixed(2)),
        netPoints: pts,
        netBRL: brl,
        betterThanActual: pts > actualNetPts
      };
    };

    const scenarios = [
      simFromBar(0, 'ENTRADA_IMEDIATA'),
      simFromBar(1, 'ENTRADA_POS_CONFIRMACAO'),
      simFromBar(2, 'ENTRADA_ROMPIMENTO'),
      simFromBar(3, 'ENTRADA_POS_PULLBACK'),
      { opportunityId: opportunity.opportunityId, scenario: 'ESPERAR', simulatedEntry: null, simulatedExit: null, netPoints: 0, netBRL: 0, betterThanActual: 0 > actualNetPts },
      { opportunityId: opportunity.opportunityId, scenario: 'NAO_OPERAR', simulatedEntry: null, simulatedExit: null, netPoints: 0, netBRL: 0, betterThanActual: 0 > actualNetPts }
    ];
    return scenarios;
  }
}

module.exports = { TradeEvaluatorAI };
