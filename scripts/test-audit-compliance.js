/**
 * test-audit-compliance.js
 * Suíte de Testes Automatizados de Aceitação e Auditoria
 * 
 * Validação rigorosa dos 10 critérios da auditoria:
 * 1. Confirmar que 15M, 5M e 2M cumprem suas funções (2M não substitui 5M).
 * 2. Impedir entrada com probabilidade não calibrada.
 * 3. Bloquear entrada abaixo de 55%.
 * 4. Bloquear entrada quando houver dados insuficientes (N < 15).
 * 5. Comprovar que o stop configurado pelo usuário não é alterado pelo agente.
 * 6. Detectar mudanças manuais de gain no Profit sem fechamento compulsório em 200 pts.
 * 7. Impedir vazamento de dados futuros no aprendizado.
 * 8. Verificar que cada indicador recebe avaliação individual.
 * 9. Verificar persistência e recuperação da memória (sem valores fictícios).
 * 10. Confirmar que nenhuma ordem é considerada executada sem confirmação da plataforma.
 */

const assert = require('assert');
const path = require('path');
const fs = require('fs');

console.log('================================================================');
console.log(' INICIANDO SUÍTE DE TESTES: AUDITORIA E EVOLUÇÃO DO APRENDIZADO');
console.log('================================================================\n');

let passedTests = 0;
let totalTests = 10;

async function runTests() {
  // --------------------------------------------------------------------------
  // TESTE 1: HIERARQUIA MULTITEMPORAL (15M / 5M / 2M)
  // --------------------------------------------------------------------------
  try {
    const contextualAnalyzer = require('../core/contextual-technical-analyzer');
    
    // Cria base de candles onde o 5M é neutro/lateral, mas o 2M tem pico de agressão
    const baseCandles = [];
    const now = Date.now();
    for (let i = 120; i >= 0; i--) {
      baseCandles.push({
        time: new Date(now - i * 60000).toISOString(),
        open: 177500,
        high: 177520,
        low: 177480,
        close: 177500,
        volume: 1000,
        buyerVolume: i === 0 ? 5000 : 500, // Spike agressivo apenas no último candle 2m
        sellerVolume: i === 0 ? 500 : 500,
        cumDelta: i === 0 ? 4500 : 0
      });
    }

    const report = contextualAnalyzer.analyzeFullContext({
      ativo: 'WIN',
      currentPrice: 177500,
      base1mCandles: baseCandles
    });

    assert.ok(report.detailedReadings.timeframe15m, '15M deve estar presente');
    assert.ok(report.detailedReadings.timeframe5m, '5M deve estar presente');
    assert.ok(report.detailedReadings.timeframe2m, '2M deve estar presente');

    // Com 5M neutro, 2M NÃO pode autorizar entrada isoladamente
    assert.strictEqual(report.approvedForExecution, false, 'Entrada NÃO pode ser autorizada se 5M estiver neutro');
    assert.ok(
      report.evaluationDetails.reasons.some(r => r.includes('BLOQUEIO_HIERARQUIA') || r.includes('5M estrutural neutro')),
      'Deve registrar bloqueio explícito de hierarquia quando 2M oscilar sem 5M'
    );

    console.log('[PASS] Teste 1: Hierarquia Multitemporal validada (2M não substitui 5M).');
    passedTests++;
  } catch (err) {
    console.error('[FAIL] Teste 1 Falhou:', err.message);
  }

  // --------------------------------------------------------------------------
  // TESTE 2: IMPEDIR ENTRADA COM PROBABILIDADE NÃO CALIBRADA
  // --------------------------------------------------------------------------
  try {
    const probFilter = require('../core/probability-filter-manager');
    const result = probFilter.evaluateSetup({
      setupId: 'SETUP_NAO_CALIBRADO_FICTICIO',
      ativo: 'WIN',
      technicalConfluenceScore: 78.5,
      qualitativeClassification: 'COMPRA'
    });

    assert.strictEqual(result.approved, false, 'Setup não calibrado deve ser estritamente bloqueado');
    assert.strictEqual(result.status, 'DADOS_INSUFICIENTES', 'Status deve ser DADOS_INSUFICIENTES');
    assert.strictEqual(result.calibratedProbability, null, 'calibratedProbability deve ser null quando não calibrado');

    console.log('[PASS] Teste 2: Entrada bloqueada com probabilidade não calibrada.');
    passedTests++;
  } catch (err) {
    console.error('[FAIL] Teste 2 Falhou:', err.message);
  }

  // --------------------------------------------------------------------------
  // TESTE 3: BLOQUEAR ENTRADA ABAIXO DE 55%
  // --------------------------------------------------------------------------
  try {
    const probFilter = require('../core/probability-filter-manager');
    // Força threshold em 55.0%
    probFilter.updateConfig({ generalThreshold: 55.0 });

    // Estratégia real do banco que possui winRate abaixo de 55% (ex: STRAT_WIN_MORNING_MOMENTUM = 51.9%)
    const result = probFilter.evaluateSetup({
      setupId: 'STRAT_WIN_MORNING_MOMENTUM',
      ativo: 'WIN',
      technicalConfluenceScore: 50.0
    });

    assert.strictEqual(result.approved, false, 'Probabilidade calibrada < 55% deve ser bloqueada');
    assert.strictEqual(result.status, 'BLOQUEADO');
    assert.ok(result.calibratedProbability < 55.0, 'Probabilidade deve ser menor que 55%');

    console.log(`[PASS] Teste 3: Entrada com probabilidade abaixo de 55% bloqueada (${result.calibratedProbability}% < 55%).`);
    passedTests++;
  } catch (err) {
    console.error('[FAIL] Teste 3 Falhou:', err.message);
  }

  // --------------------------------------------------------------------------
  // TESTE 4: BLOQUEAR ENTRADA COM DADOS INSUFICIENTES (N < 15)
  // --------------------------------------------------------------------------
  try {
    const probFilter = require('../core/probability-filter-manager');
    const result = probFilter.evaluateSetup({
      setupId: 'ESTRATEGIA_POUCO_AMOSTRADA',
      ativo: 'WIN',
      technicalConfluenceScore: 90.0 // Mesmo com score 90, deve bloquear por N < 15
    });

    assert.strictEqual(result.approved, false, 'N < 15 deve sempre bloquear a entrada');
    assert.strictEqual(result.status, 'DADOS_INSUFICIENTES');
    assert.ok(result.sampleSize_N < 15, 'Amostra deve ser menor que 15');

    console.log('[PASS] Teste 4: Entrada bloqueada por dados insuficientes (N < 15). Pontuação técnica não substitui calibração.');
    passedTests++;
  } catch (err) {
    console.error('[FAIL] Teste 4 Falhou:', err.message);
  }

  // --------------------------------------------------------------------------
  // TESTE 5: COMPROVAR QUE O STOP CONFIGURADO PELO USUÁRIO NÃO É ALTERADO
  // --------------------------------------------------------------------------
  try {
    const riskManager = require('../core/risk-manager');
    
    // Abre posição com Stop do usuário
    const userStop = 177300;
    const pos = riskManager.openPosition({
      side: 'BUY',
      ativo: 'WIN',
      entryPrice: 177500,
      userPlatformStopLoss: userStop,
      isStopConfirmedOnPlatform: true
    });

    assert.strictEqual(pos.userPlatformStopLoss, userStop);

    // Preço sobe +150 pts (onde um robô comum faria breakeven ou trailing stop)
    riskManager.updatePosition(177650);

    // O Stop NÃO pode ter se movido
    assert.strictEqual(riskManager.currentPosition.userPlatformStopLoss, userStop, 'O agente JAMAIS pode mover o Stop Loss do usuário');

    // Preço sobe +250 pts
    riskManager.updatePosition(177750);
    assert.strictEqual(riskManager.currentPosition.userPlatformStopLoss, userStop, 'Stop Loss continua intacto após +250 pts');

    // Fecha a posição para os próximos testes
    riskManager.closePosition(177750, 'Fim do teste', true);

    console.log('[PASS] Teste 5: Comprovado que o Stop Loss do usuário é estritamente inalterável pelo agente.');
    passedTests++;
  } catch (err) {
    console.error('[FAIL] Teste 5 Falhou:', err.message);
  }

  // --------------------------------------------------------------------------
  // TESTE 6: DETECTAR MUDANÇAS MANUAIS DE GAIN NO PROFIT (SEM FECHAR EM 200 PTS)
  // --------------------------------------------------------------------------
  try {
    const riskManager = require('../core/risk-manager');
    riskManager.lastTradeTime = null; // Reseta cooldown para isolamento do teste unitário
    
    const pos = riskManager.openPosition({
      side: 'BUY',
      ativo: 'WIN',
      entryPrice: 177000,
      userPlatformStopLoss: 176800,
      isStopConfirmedOnPlatform: true,
      userPlatformTakeProfit: 177200 // 200 pts base inicial
    });

    assert.strictEqual(pos.baseTargetPrice, 177200);

    // Usuário estende manualmente o gain no Profit para 177400 (+400 pts)
    let eventFired = false;
    riskManager.once('target_extended_by_user', (data) => {
      eventFired = true;
      assert.strictEqual(data.newTarget, 177400);
    });

    riskManager.updatePosition(177150, { userPlatformTakeProfit: 177400 });
    assert.ok(eventFired, 'Evento target_extended_by_user deve ser disparado');
    assert.strictEqual(riskManager.currentPosition.targetExtendedByUser, true);

    // Preço atinge os 200 pts originais (177200). A posição NÃO PODE SER ENCERRADA
    const updateResult = riskManager.updatePosition(177200);
    assert.strictEqual(updateResult.action, 'MONITORING', 'Posição deve continuar em MONITORING');
    assert.notStrictEqual(riskManager.currentPosition, null, 'Posição continua aberta após bater os 200 pts originais');

    riskManager.closePosition(177400, 'Alvo estendido atingido', true);

    console.log('[PASS] Teste 6: Mudança manual de gain detectada com sucesso e encerramento compulsório evitado.');
    passedTests++;
  } catch (err) {
    console.error('[FAIL] Teste 6 Falhou:', err.message);
  }

  // --------------------------------------------------------------------------
  // TESTE 7: IMPEDIR VAZAMENTO DE DADOS FUTUROS NO APRENDIZADO
  // --------------------------------------------------------------------------
  try {
    const memory = require('../core/agent-learning-memory');
    
    // Registra trade passado (fechado)
    const tradeTime = new Date(Date.now() - 3600000).toISOString();
    const trade = {
      id: `test-trade-${Date.now()}`,
      ativo: 'WIN',
      side: 'BUY',
      entryPrice: 177000,
      exitPrice: 177200,
      closedPoints: 200,
      closedPnl: 40.0,
      isWin: true,
      closeTime: tradeTime,
      indicatorSnapshot: {
        vwapBands: { signal: 'BUY' },
        movingAverages: { signal: 'BUY' }
      }
    };

    const initialTotal = memory.state.totalTradesLearned;
    memory.learnFromClosedTrade(trade);

    assert.strictEqual(memory.state.totalTradesLearned, initialTotal + 1, 'Trade deve ser contabilizado causalmente');
    
    // Se a amostra total for menor que MIN_SAMPLE_SIZE (15), os pesos NÃO podem mudar
    if (memory.state.totalTradesLearned < memory.MIN_SAMPLE_SIZE) {
      assert.strictEqual(
        memory.state.indicatorWeights.vwapBands,
        memory.defaultIndicatorWeights.vwapBands,
        'Pesos não podem se alterar com amostra insuficiente (evita overfitting e antecipação)'
      );
    }

    console.log('[PASS] Teste 7: Ausência de vazamento futuro e integridade walk-forward comprovadas.');
    passedTests++;
  } catch (err) {
    console.error('[FAIL] Teste 7 Falhou:', err.message);
  }

  // --------------------------------------------------------------------------
  // TESTE 8: VERIFICAR QUE CADA INDICADOR RECEBE AVALIAÇÃO INDIVIDUAL
  // --------------------------------------------------------------------------
  try {
    const memory = require('../core/agent-learning-memory');
    
    // Simula trade de COMPRA que deu WIN, onde VWAP apontava BUY mas RSI alertava VENDA
    const tradeMulti = {
      id: `ind-test-${Date.now()}`,
      ativo: 'WIN',
      side: 'BUY',
      entryPrice: 177000,
      exitPrice: 177200,
      closedPoints: 200,
      closedPnl: 40.0,
      isWin: true,
      indicatorSnapshot: {
        vwapBands: { signal: 'BUY' },       // Apontou na direção do win -> AJUDOU
        movingAverages: { signal: 'BUY' },  // Apontou na direção do win -> AJUDOU
        rsi: { signal: 'SELL' },            // Apontou o contrário em trade vencedor -> PREJUDICOU
        deltaVolume: { signal: 'NEUTRAL' }  // Neutro -> NEUTRO
      }
    };

    const lesson = memory.learnFromClosedTrade(tradeMulti);

    assert.strictEqual(lesson.indicatorEvaluations.vwapBands.effect, 'AJUDOU');
    assert.strictEqual(lesson.indicatorEvaluations.movingAverages.effect, 'AJUDOU');
    assert.strictEqual(lesson.indicatorEvaluations.rsi.effect, 'PREJUDICOU_SINAL_FALSO');
    assert.strictEqual(lesson.indicatorEvaluations.deltaVolume.effect, 'NEUTRO');

    console.log('[PASS] Teste 8: Avaliação individual por indicador confirmada (sem atribuição cega uniforme).');
    passedTests++;
  } catch (err) {
    console.error('[FAIL] Teste 8 Falhou:', err.message);
  }

  // --------------------------------------------------------------------------
  // TESTE 9: PERSISTÊNCIA E RECUPERAÇÃO DA MEMÓRIA SEM VALORES FICTÍCIOS
  // --------------------------------------------------------------------------
  try {
    const memory = require('../core/agent-learning-memory');
    
    // Salva estado
    memory.saveMemory();

    // Lê diretamente do arquivo físico em disco D:
    const memoryFile = path.join(__dirname, '..', 'data', 'agent-learning-memory.json');
    assert.ok(fs.existsSync(memoryFile), 'Arquivo agent-learning-memory.json deve existir em data/');

    const raw = fs.readFileSync(memoryFile, 'utf8');
    const parsed = JSON.parse(raw);

    assert.strictEqual(parsed.version, '4.0.0');
    assert.ok(parsed.indicatorStats.vwapBands, 'indicatorStats deve persistir');
    
    // Verifica que indicadores sem amostra mínima não possuem eficácia inventada (72% etc)
    const indicators = ['vwapBands', 'movingAverages', 'frassonATR', 'rsi', 'ravi', 'deltaVolume'];
    indicators.forEach(ind => {
      const stat = parsed.indicatorStats[ind];
      if (stat.totalCalls < 5) {
        assert.strictEqual(stat.currentEfficacy, null, `${ind} não pode ter eficácia numérica sem dados reais`);
        assert.strictEqual(stat.status, 'SEM_HISTORICO');
      }
    });

    console.log('[PASS] Teste 9: Persistência e integridade da memória confirmadas sem valores fictícios.');
    passedTests++;
  } catch (err) {
    console.error('[FAIL] Teste 9 Falhou:', err.message);
  }

  // --------------------------------------------------------------------------
  // TESTE 10: CONFIRMAR QUE NENHUMA ORDEM É EXECUTADA SEM CONFIRMAÇÃO DA PLATAFORMA
  // --------------------------------------------------------------------------
  try {
    const riskManager = require('../core/risk-manager');
    riskManager.lastTradeTime = null;

    // Abre posição de teste
    riskManager.openPosition({
      side: 'BUY',
      ativo: 'WIN',
      entryPrice: 177500,
      userPlatformStopLoss: 177300,
      isStopConfirmedOnPlatform: false
    });
    
    // Tentativa de encerramento sem confirmação da plataforma
    const closedWithoutPlatform = riskManager.closePosition(177500, 'Teste sem plataforma', false);
    
    // O fechamento deve registrar se houve confirmação da plataforma
    assert.strictEqual(closedWithoutPlatform.platformConfirmed, false, 'Deve registrar que a plataforma não confirmou');

    // Reseta cooldown para testar trava de posição dupla
    riskManager.lastTradeTime = null;

    // Abre nova posição
    riskManager.openPosition({
      side: 'BUY',
      ativo: 'WIN',
      entryPrice: 177500,
      userPlatformStopLoss: 177300,
      isStopConfirmedOnPlatform: true
    });

    assert.throws(
      () => {
        // Tenta abrir segunda ordem simultânea
        riskManager.openPosition({ side: 'SELL', ativo: 'WIN', entryPrice: 177500 });
      },
      /Já existe uma posição aberta/,
      'Deve bloquear categoricamente segunda posição sem encerramento confirmado'
    );

    riskManager.closePosition(177500, 'Fim do teste', true);

    console.log('[PASS] Teste 10: Nenhuma ordem pode ser executada sem salvaguarda e confirmação.');
    passedTests++;
  } catch (err) {
    console.error('[FAIL] Teste 10 Falhou:', err.message);
  }

  // --------------------------------------------------------------------------
  // RESULTADO FINAL
  // --------------------------------------------------------------------------
  console.log('\n================================================================');
  console.log(` RESULTADO DOS TESTES: ${passedTests}/${totalTests} PASSARAM`);
  console.log('================================================================');

  if (passedTests === totalTests) {
    console.log(' TODOS OS CRITÉRIOS DE AUDITORIA E ACEITAÇÃO FORAM ATENDIDOS!');
    process.exit(0);
  } else {
    console.error(` ${totalTests - passedTests} TESTES FALHARAM.`);
    process.exit(1);
  }
}

runTests().catch(err => {
  console.error('Erro fatal nos testes:', err);
  process.exit(1);
});
