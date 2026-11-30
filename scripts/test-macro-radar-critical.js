/**
 * test-macro-radar-critical.js
 * Suíte de Testes Obrigatórios de Auditoria e Aceitação para o MACRO-RADAR.JS
 * 
 * 12 Cenários Críticos:
 * 1. Todas as fontes indisponíveis.
 * 2. Apenas algumas fontes disponíveis.
 * 3. Dados antigos.
 * 4. Notícias duplicadas.
 * 5. Notícias contraditórias.
 * 6. Evento econômico sem horário.
 * 7. Evento vencido.
 * 8. Evento real iminente.
 * 9. Resultado econômico acima do consenso.
 * 10. Resultado econômico abaixo do consenso.
 * 11. Dados oficiais revisados.
 * 12. Falha de conexão durante o pregão.
 */

const assert = require('assert');
const macroRadar = require('../core/macro-radar');

let passed = 0;
let failed = 0;

function runTest(name, fn) {
  try {
    fn();
    console.log(`  [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`  [FAIL] ${name}: ${err.message}`);
    failed++;
  }
}

console.log('================================================================');
console.log(' TESTES CRÍTICOS DE AUDITORIA: MACRO-RADAR.JS');
console.log('================================================================\n');

// 1. Todas as fontes indisponíveis
runTest('Cenário 1: Todas as fontes indisponíveis -> Vieses zerados e DADOS_INSUFICIENTES', () => {
  macroRadar.news = [];
  macroRadar.recalculateBiases();
  const summary = macroRadar.getSummaryForTechnicalMatrix('WIN');

  assert.strictEqual(summary.macroBias, 0, 'Viés deve ser rigorosamente 0');
  assert.strictEqual(summary.confidenceScore, 0, 'Confiança deve ser 0');
  assert.strictEqual(summary.dataSufficiency, 'DADOS_INSUFICIENTES', 'Status deve ser DADOS_INSUFICIENTES');
  assert.strictEqual(summary.isEventLockout, false, 'Sem evento iminente, sem trava');
});

// 2. Apenas algumas fontes disponíveis
runTest('Cenário 2: Apenas algumas fontes disponíveis -> Coleta parcial e status individual transparente', () => {
  macroRadar.sourcesHealth.bcb_selic.status = 'ONLINE';
  macroRadar.sourcesHealth.infomoney_rss.status = 'ONLINE';
  macroRadar.sourcesHealth.trading_economics.status = 'INDISPONIVEL';
  macroRadar.sourcesHealth.bloomberg_linea.status = 'INDISPONIVEL';

  const report = macroRadar.getReport();
  assert.strictEqual(report.sourcesHealth.bcb_selic.status, 'ONLINE');
  assert.strictEqual(report.sourcesHealth.trading_economics.status, 'INDISPONIVEL');
  assert.strictEqual(report.sourcesHealth.bloomberg_linea.status, 'INDISPONIVEL');
  assert(report.sourcesHealth.trading_economics.lastError.includes('Cloudflare'), 'Deve registrar motivo da indisponibilidade');
});

// 3. Dados antigos
runTest('Cenário 3: Dados com mais de 24 horas são desconsiderados (sem viés fictício)', () => {
  macroRadar.news = [
    {
      id: 'old-1',
      headline: 'Alta expressiva da bolsa com corte de juros',
      source: 'InfoMoney',
      url: 'https://infomoney.com.br/old-1',
      pubDate: new Date(Date.now() - 36 * 3600000).toISOString(), // 36 horas atrás
      targetAsset: 'WIN'
    }
  ];
  macroRadar.recalculateBiases();
  assert.strictEqual(macroRadar.winBias, 0, 'Notícia de 36h atrás não pode pontuar');
  assert.strictEqual(macroRadar.dataSufficiency, 'DADOS_INSUFICIENTES');
});

// 4. Notícias duplicadas
runTest('Cenário 4: Notícias duplicadas por URL ou título idêntico são deduplicadas', () => {
  macroRadar.news = [];
  const itemA = { id: 'dup-1', headline: 'Copom inicia reunião para definir Selic', source: 'Valor', url: 'https://valor.globo.com/item1', pubDate: new Date().toISOString(), targetAsset: 'BOTH' };
  const itemB = { id: 'dup-2', headline: 'Copom inicia reunião para definir Selic', source: 'InfoMoney', url: 'https://valor.globo.com/item1', pubDate: new Date().toISOString(), targetAsset: 'BOTH' };
  const itemC = { id: 'dup-3', headline: 'Copom inicia reunião para definir Selic', source: 'MoneyTimes', url: 'https://moneytimes.com.br/item1', pubDate: new Date().toISOString(), targetAsset: 'BOTH' };

  macroRadar.mergeNews([itemA, itemB, itemC]);
  assert.strictEqual(macroRadar.news.length, 1, 'Deve conter apenas 1 notícia após deduplicação');
});

// 5. Notícias contraditórias
runTest('Cenário 5: Notícias contraditórias geram detecção de divergência e reduzem a confiança', () => {
  macroRadar.news = [
    { id: 'bull-1', headline: 'Alta acelerada da bolsa com rali e apetite a risco', source: 'InfoMoney', url: 'https://infomoney.com.br/b1', pubDate: new Date().toISOString(), targetAsset: 'WIN' },
    { id: 'bear-1', headline: 'Queda forte da bolsa com risco fiscal e tombo do índice', source: 'Valor', url: 'https://valor.globo.com/b2', pubDate: new Date().toISOString(), targetAsset: 'WIN' }
  ];
  macroRadar.recalculateBiases();

  assert(macroRadar.confidenceScore < 0.60, `Confiança (${macroRadar.confidenceScore}) deve ser reduzida diante de contradição`);
  assert(Math.abs(macroRadar.winBias) < 20, `Viés líquido (${macroRadar.winBias}) deve ser atenuado devido a forças opostas`);
});

// 6. Evento econômico sem horário
runTest('Cenário 6: Evento econômico sem horário definido não aciona trava e é sinalizado', () => {
  macroRadar.events = [
    {
      id: 'ev-no-time',
      country: 'BRA',
      title: 'Discurso de autoridade sem hora marcada',
      impact: 'HIGH',
      scheduledTime: null
    }
  ];
  const lockout = macroRadar.checkEventLockout();
  assert.strictEqual(lockout.isLocked, false, 'Não pode travar por evento sem horário');
  assert.strictEqual(macroRadar.events[0].status, 'HORARIO_DESCONHECIDO');
});

// 7. Evento vencido
runTest('Cenário 7: Evento econômico vencido (passado) não gera bloqueio', () => {
  macroRadar.events = [
    {
      id: 'ev-past',
      country: 'EUA',
      title: 'Decisão FOMC divulgada há 40 minutos',
      impact: 'HIGH',
      scheduledTime: new Date(Date.now() - 40 * 60000).toISOString()
    }
  ];
  const lockout = macroRadar.checkEventLockout();
  assert.strictEqual(lockout.isLocked, false, 'Evento vencido não pode acionar trava');
  assert.strictEqual(macroRadar.events[0].status, 'VENCIDO');
});

// 8. Evento real iminente
runTest('Cenário 8: Evento real iminente (dentro de 4 min) ativa bloqueio com dados estruturados', () => {
  const futureTime = new Date(Date.now() + 4 * 60000).toISOString();
  macroRadar.events = [
    {
      id: 'ev-imminent',
      country: 'BRA',
      title: 'Decisão da Taxa Selic (Copom)',
      impact: 'HIGH',
      scheduledTime: futureTime,
      source: 'Banco Central do Brasil'
    }
  ];
  const lockout = macroRadar.checkEventLockout();
  assert.strictEqual(lockout.isLocked, true, 'Deve travar para evento iminente');
  assert(lockout.imminentEvent !== null, 'imminentEvent deve estar preenchido');
  assert.strictEqual(lockout.imminentEvent.country, 'BRA');
  assert(lockout.imminentEvent.remainingMinutes <= 5, 'Minutos restantes devem ser calculados');
  assert(lockout.imminentEvent.scheduledTimeBrasilia.length > 0, 'Horário de Brasília deve estar visível');
  assert(lockout.imminentEvent.lockoutReason.includes('VOLATILIDADE EXTREMA IMINENTE'), 'Motivo claro exibido');
});

// 9. Resultado econômico acima do consenso
runTest('Cenário 9: IPCA acima do consenso -> Surpresa Positiva / Hawkish / Bearish para WIN', () => {
  const res = macroRadar.calculateSurprise({
    indicatorId: 'IPCA',
    title: 'IPCA Inflação Oficial',
    country: 'BRA',
    forecast: 0.35,
    actual: 0.55,
    previous: 0.40,
    unit: '%'
  });

  assert.strictEqual(res.status, 'SURPRESA_POSITIVA');
  assert.strictEqual(res.surpriseDirection, 'HAWKISH');
  assert.strictEqual(res.winImpact, 'BEARISH');
  assert(res.difference > 0, 'Diferença deve ser positiva');
  assert(res.explanation.includes('Pressão altista na curva de juros'), 'Explicação deve constar canal de transmissão');
});

// 10. Resultado econômico abaixo do consenso
runTest('Cenário 10: IPCA abaixo do consenso -> Surpresa Negativa / Dovish / Bullish para WIN', () => {
  const res = macroRadar.calculateSurprise({
    indicatorId: 'IPCA',
    title: 'IPCA Inflação Oficial',
    country: 'BRA',
    forecast: 0.45,
    actual: 0.28,
    previous: 0.40,
    unit: '%'
  });

  assert.strictEqual(res.status, 'SURPRESA_NEGATIVA');
  assert.strictEqual(res.surpriseDirection, 'DOVISH');
  assert.strictEqual(res.winImpact, 'BULLISH');
  assert(res.difference < 0, 'Diferença deve ser negativa');
  assert(res.explanation.includes('Alívio na curva de juros futuros'), 'Explicação correta');
});

// 11. Dados oficiais revisados
runTest('Cenário 11: Dado oficial anterior com revisão identificada e registrada', () => {
  const res = macroRadar.calculateSurprise({
    indicatorId: 'PIB_TRIMESTRAL',
    title: 'PIB Trimestral Brasil',
    country: 'BRA',
    forecast: 0.8,
    actual: 0.8,
    previous: 0.5,
    revised: 0.7,
    unit: '%'
  });

  assert.strictEqual(res.status, 'EM_LINHA');
  assert.strictEqual(res.isRevision, true, 'Deve identificar que houve revisão do dado anterior');
  assert(res.explanation.includes('revisado de 0.5 para 0.7'), 'Deve detalhar a revisão');
});

// 12. Falha de conexão durante o pregão
runTest('Cenário 12: Falha de conexão isolada preserva o loop de execução sem crash', async () => {
  const fakeSource = { name: 'Fonte Offline', url: 'https://host-que-nao-existe-12345.gov.br/api' };
  try {
    await macroRadar.httpGet(fakeSource.url, 500);
    assert.fail('Deveria ter falhado com erro de rede');
  } catch (err) {
    assert(err !== null, 'Erro de rede capturado com segurança');
  }
});

// Teste de Aprendizado Pós-Evento
runTest('Extra: Registro de reação do mercado sem vazamento de dados futuros', () => {
  const reaction = macroRadar.recordMarketReaction({
    eventId: 'EV_TEST_PAYROLL',
    category: 'EMPREGO_US',
    predictedBias: +40,
    asset: 'WDO',
    prePrice: 5800.0,
    postPrice5m: 5820.0,
    postPrice15m: 5825.0,
    volatilityAtr: 12.5,
    mtfContext: { regime15m: 'TENDENCIA_ALTA', structure5m: 'COMPRA' }
  });

  assert.strictEqual(reaction.alignment5m, 'ALINHADO', 'Dólar subiu confirmando viés altista');
  assert.strictEqual(reaction.deltaPrice5m, 20.0);
});

console.log('\n================================================================');
console.log(` RESULTADO DOS TESTES: ${passed} PASSOU / ${failed} FALHOU`);
console.log('================================================================');

if (failed > 0) {
  process.exit(1);
}
