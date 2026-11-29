const radar = require('../core/macro-radar');

async function test() {
  console.log('--- TESTANDO RADAR MACROECONÔMICO (WIN & WDO) ---');
  const report = await radar.fetchLiveExternalFeeds();

  console.log('\n[1] Dados Oficiais:');
  console.log('  Selic BCB:', report.officialData.bcbSelic);
  console.log('  PTAX BCB:', report.officialData.bcbPtax);
  console.log('  DXY Global:', report.officialData.dxyIndex);
  console.log('  US 10Y Yield:', report.officialData.us10yYield);

  console.log('\n[2] Vieses Dedicados por Ativo:');
  console.log(`  WIN Bias: ${report.winBias} (${report.winSummary.biasLabel})`);
  console.log(`  WDO Bias: ${report.wdoBias} (${report.wdoSummary.biasLabel})`);

  console.log('\n[3] Amostra de Notícias Portais Especializados:');
  report.latestNews.slice(0, 4).forEach(n => {
    console.log(`  [${n.source}] [${n.targetAsset}] ${n.headline}`);
  });

  console.log('\n[4] Calendário Econômico e Surpresas (Expectativa vs Realizado):');
  report.upcomingEvents.forEach(e => {
    console.log(`  ${e.country} | ${e.title} -> Prev: ${e.forecast || '--'} | Real: ${e.actual || '--'} | Surpresa: ${e.surprise}`);
  });

  console.log('\n[5] Rotina Pré-Operacional:');
  report.preMarketChecklist.forEach(c => {
    console.log(`  [${c.done ? 'X' : ' '}] ${c.text}`);
  });
}

test().catch(console.error);
