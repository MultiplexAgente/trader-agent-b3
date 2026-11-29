/**
 * audit-real-data.js
 * Auditoria Forense da Base Histórica Real B3 (WIN e WDO)
 */

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const winData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'candles-1m-win-real.json'), 'utf8'));
const wdoData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'candles-1m-wdo-real.json'), 'utf8'));

function auditDataset(candles, assetName) {
  console.log(`\n======================================================`);
  console.log(` AUDITORIA FORENSE DA BASE REAL: ${assetName}`);
  console.log(`======================================================`);
  console.log(`Total de candles: ${candles.length}`);
  console.log(`Período: ${candles[0].time} até ${candles[candles.length - 1].time}`);

  let chronoErrors = 0;
  let duplicates = 0;
  let priceInconsistencies = 0;
  let volumeInconsistencies = 0;
  let intradayGapsCount = 0;
  let overnightGapsCount = 0;

  const tradingDays = new Set();
  const hoursDistribution = {};

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const d = new Date(c.time);
    const dayStr = c.time.split('T')[0];
    tradingDays.add(dayStr);

    const hour = d.getUTCHours() - 3; // Horário de Brasília (UTC-3)
    const hourLabel = `${String(hour).padStart(2, '0')}:00`;
    hoursDistribution[hourLabel] = (hoursDistribution[hourLabel] || 0) + 1;

    // 1. Consistência de preços
    if (c.high < c.low || c.high < c.open || c.high < c.close || c.low > c.open || c.low > c.close) {
      priceInconsistencies++;
    }

    // 2. Consistência de volumes (BuyerVol + SellerVol == TotalVol)
    const sumVol = Math.round((c.buyerVolume + c.sellerVolume) * 100) / 100;
    const diff = Math.abs(sumVol - Math.round(c.volume * 100) / 100);
    if (diff > 1.0) {
      volumeInconsistencies++;
    }

    // 3. Checagem sequencial
    if (i > 0) {
      const prev = candles[i - 1];
      if (c.timestamp <= prev.timestamp) {
        if (c.timestamp === prev.timestamp) duplicates++;
        else chronoErrors++;
      }

      const diffMin = (c.timestamp - prev.timestamp) / 60000;
      if (diffMin > 1) {
        const prevDay = prev.time.split('T')[0];
        if (dayStr !== prevDay) {
          overnightGapsCount++;
        } else {
          intradayGapsCount++;
        }
      }
    }
  }

  console.log(`Dias de pregão cobertos: ${tradingDays.size} dias úteis.`);
  console.log(`Erros cronológicos: ${chronoErrors}`);
  console.log(`Candles duplicados: ${duplicates}`);
  console.log(`Inconsistências de Preço (High < Low etc.): ${priceInconsistencies}`);
  console.log(`Inconsistências de Volume (Buyer + Seller != Total): ${volumeInconsistencies}`);
  console.log(`Gaps entre pregões (Overnight/Fins de semana): ${overnightGapsCount}`);
  console.log(`Gaps intradiários (Leilões / Falta de negociação no minuto): ${intradayGapsCount}`);

  console.log(`\nDistribuição por Horário (Horário de Brasília):`);
  console.table(hoursDistribution);

  return {
    totalCandles: candles.length,
    tradingDays: tradingDays.size,
    startDate: candles[0].time,
    endDate: candles[candles.length - 1].time,
    chronoErrors,
    duplicates,
    priceInconsistencies,
    volumeInconsistencies,
    overnightGapsCount,
    intradayGapsCount
  };
}

const winAudit = auditDataset(winData, 'WIN (Mini-Índice Futuro)');
const wdoAudit = auditDataset(wdoData, 'WDO (Mini-Dólar Futuro)');

fs.writeFileSync(path.join(DATA_DIR, 'audit-real-data.json'), JSON.stringify({ winAudit, wdoAudit }, null, 2));
console.log('\nRelatório de auditoria dos dados reais salvo em data/audit-real-data.json');
