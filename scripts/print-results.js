const fs = require('fs');
const path = require('path');

const res = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'quant-setups-ranked.json')));

console.log('========================================================================================');
console.log(' OS 10 MELHORES SETUPS PARA WIN (MINI-ÍNDICE) — TESTE FORA DA AMOSTRA (OUT-OF-SAMPLE)');
console.log('========================================================================================');
res.top10WIN.forEach((s, i) => {
  console.log(`\n#${i+1}: ${s.setupName} [${s.riskReward}]`);
  console.log(`   Condições: ${s.setupDescription}`);
  console.log(`   Trades OOS: ${s.outOfSample.totalTrades} | Win Rate: ${s.outOfSample.winRate}% (IC95: [${s.outOfSample.ci95[0]}%, ${s.outOfSample.ci95[1]}%])`);
  console.log(`   Ganho Médio Líquido: R$ ${s.outOfSample.avgWin} | Perda Média Líquida: R$ ${s.outOfSample.avgLoss}`);
  console.log(`   Expectativa Matemática: R$ ${s.outOfSample.expectancy} por trade | Profit Factor: ${s.outOfSample.profitFactor}`);
  console.log(`   Resultado Líquido OOS: R$ ${s.outOfSample.netPnl} | Drawdown Máximo: R$ ${s.outOfSample.maxDrawdown}`);
  console.log(`   Desempenho In-Sample: ${s.inSample.totalTrades} trades | Win Rate: ${s.inSample.winRate}% | Expectativa: R$ ${s.inSample.expectancy} | PF: ${s.inSample.profitFactor}`);
});

console.log('\n\n========================================================================================');
console.log(' OS 10 MELHORES SETUPS PARA WDO (MINI-DÓLAR) — TESTE FORA DA AMOSTRA (OUT-OF-SAMPLE)');
console.log('========================================================================================');
res.top10WDO.forEach((s, i) => {
  console.log(`\n#${i+1}: ${s.setupName} [${s.riskReward}]`);
  console.log(`   Condições: ${s.setupDescription}`);
  console.log(`   Trades OOS: ${s.outOfSample.totalTrades} | Win Rate: ${s.outOfSample.winRate}% (IC95: [${s.outOfSample.ci95[0]}%, ${s.outOfSample.ci95[1]}%])`);
  console.log(`   Ganho Médio Líquido: R$ ${s.outOfSample.avgWin} | Perda Média Líquida: R$ ${s.outOfSample.avgLoss}`);
  console.log(`   Expectativa Matemática: R$ ${s.outOfSample.expectancy} por trade | Profit Factor: ${s.outOfSample.profitFactor}`);
  console.log(`   Resultado Líquido OOS: R$ ${s.outOfSample.netPnl} | Drawdown Máximo: R$ ${s.outOfSample.maxDrawdown}`);
  console.log(`   Desempenho In-Sample: ${s.inSample.totalTrades} trades | Win Rate: ${s.inSample.winRate}% | Expectativa: R$ ${s.inSample.expectancy} | PF: ${s.inSample.profitFactor}`);
});
