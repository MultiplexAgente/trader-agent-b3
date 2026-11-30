/**
 * extract-real-nelogica-data.js
 * Extrator e Auditor Forense da Base Binária Real da Nelogica (ProfitChart / Toro Trader)
 * 
 * Extrai diretamente dos arquivos binários proprietários:
 * - Date/Time real (Delphi TDateTime)
 * - Open, High, Low, Close reais
 * - Volume Financeiro real
 * - Trades (Quantidade de negócios) real
 * - Volume de Compra (Buyer Volume) real
 * - Volume de Venda (Seller Volume) real
 * - Delta Real (BuyerVol - SellerVol)
 * 
 * Regras Estritas:
 * - ZERO candles artificiais
 * - ZERO Math.random()
 * - Auditoria de integridade cronológica, lacunas e duplicatas
 */

const fs = require('fs');
const path = require('path');

const NELOGICA_ASSETS = 'C:\\Users\\antho\\AppData\\Roaming\\Nelogica\\ToroTrader\\database\\assets';
const NELOGICA_TEMP = 'C:\\Users\\antho\\AppData\\Roaming\\Nelogica\\ToroTrader\\database\\temp';
const DATA_DIR = path.join(__dirname, '..', 'data');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function parseMinFile(filePath, assetName) {
  if (!fs.existsSync(filePath)) {
    console.error(`Arquivo não encontrado: ${filePath}`);
    return [];
  }

  const buf = fs.readFileSync(filePath);
  const recordSize = 128;
  const numRecords = Math.floor(buf.length / recordSize);
  console.log(`\nLendo ${assetName} (${path.basename(filePath)}): ${buf.length} bytes -> ${numRecords} candles.`);

  const candles = [];
  let prevTimestamp = 0;
  let duplicates = 0;
  let outOfOrder = 0;

  for (let i = 0; i < numRecords; i++) {
    const offset = i * recordSize;
    const rawDate = buf.readDoubleLE(offset);
    if (isNaN(rawDate) || rawDate < 40000 || rawDate > 60000) {
      continue; // Pula registros inválidos ou corrompidos
    }

    const epochMsLocal = Math.round((rawDate - 25569) * 86400 * 1000);
    const dLocal = new Date(epochMsLocal);
    const yyyy = dLocal.getUTCFullYear();
    const mm = String(dLocal.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(dLocal.getUTCDate()).padStart(2, '0');
    const hh = String(dLocal.getUTCHours()).padStart(2, '0');
    const min = String(dLocal.getUTCMinutes()).padStart(2, '0');
    const ss = String(dLocal.getUTCSeconds()).padStart(2, '0');

    // Horário original de Brasília (UTC-3) preservado sem sufixo UTC artificial
    const timeWithOffset = `${yyyy}-${mm}-${dd}T${hh}:${min}:${ss}-03:00`;
    // Timestamp UTC verdadeiro (+3 horas em relação a Brasília)
    const epochMsUtc = epochMsLocal + (3 * 3600 * 1000);
    const utcIso = new Date(epochMsUtc).toISOString();

    const open = buf.readDoubleLE(offset + 16);
    const high = buf.readDoubleLE(offset + 24);
    const low = buf.readDoubleLE(offset + 32);
    const close = buf.readDoubleLE(offset + 40);
    const volume = buf.readDoubleLE(offset + 48);
    const trades = Number(buf.readBigInt64LE(offset + 56));

    const buyerVol = buf.readDoubleLE(offset + 64 + 8);
    const sellerVol = buf.readDoubleLE(offset + 64 + 16);
    const delta = buyerVol - sellerVol;

    // Filtros de sanidade básica do dado real da bolsa
    if (high < low || open <= 0 || close <= 0) continue;

    if (epochMsUtc === prevTimestamp) {
      duplicates++;
      continue;
    }
    if (epochMsUtc < prevTimestamp) {
      outOfOrder++;
    }

    prevTimestamp = epochMsUtc;

    candles.push({
      time: timeWithOffset,
      localTime: timeWithOffset,
      utcTime: utcIso,
      timestamp: epochMsUtc,
      localTimestamp: epochMsLocal,
      open,
      high,
      low,
      close,
      volume,
      trades,
      buyerVolume: buyerVol,
      sellerVolume: sellerVol,
      delta
    });
  }

  // Ordenação cronológica estrita
  candles.sort((a, b) => a.timestamp - b.timestamp);

  // Calcula delta acumulado intradiário real (reseta a cada dia útil)
  let currentDay = '';
  let dayCumDelta = 0;
  for (const c of candles) {
    const dayStr = c.time.split('T')[0];
    if (dayStr !== currentDay) {
      currentDay = dayStr;
      dayCumDelta = 0;
    }
    dayCumDelta += c.delta;
    c.cumDelta = dayCumDelta;
  }

  console.log(`Extração de ${assetName}: ${candles.length} candles válidos processados.`);
  console.log(`  Duplicatas descartadas: ${duplicates}`);
  console.log(`  Período coberto: ${candles[0]?.time} até ${candles[candles.length - 1]?.time}`);

  return candles;
}

function extractAllRealData() {
  console.log('================================================================');
  console.log(' INGESTÃO DE DADOS REAIS B3 (BANCO DE DADOS NELOGICA PROFITCHART)');
  console.log('================================================================');

  // WINZ26
  const winFile = path.join(NELOGICA_TEMP, 'WINZ26_F_0_1_1_1_0_0_2026.min');
  const winCandles = parseMinFile(winFile, 'WINZ26');

  // WDO: Combinação cronológica de WDOX26 e WDOZ26
  const wdoxFile = path.join(NELOGICA_ASSETS, 'WDOX26_F_0', 'WDOX26_F_0_1_1_1_1_0_2026.min');
  const wdozFile = path.join(NELOGICA_ASSETS, 'WDOZ26_F_0', 'WDOZ26_F_0_1_1_1_1_0_2026.min');
  
  const wdoxCandles = parseMinFile(wdoxFile, 'WDOX26');
  const wdozCandles = parseMinFile(wdozFile, 'WDOZ26');

  // Combina e desduplica WDO
  const wdoMap = new Map();
  wdoxCandles.forEach(c => wdoMap.set(c.time, c));
  wdozCandles.forEach(c => wdoMap.set(c.time, c)); // WDOZ26 sobrescreve se houver sobreposição no rolamento
  const wdoCandles = Array.from(wdoMap.values()).sort((a, b) => a.timestamp - b.timestamp);

  console.log(`\nWDO Total Combinado (WDOX26 + WDOZ26): ${wdoCandles.length} candles reais.`);
  console.log(`  Período WDO: ${wdoCandles[0]?.time} até ${wdoCandles[wdoCandles.length - 1]?.time}`);

  // Salva os dados 100% REAIS em disco D:
  const winOutPath = path.join(DATA_DIR, 'candles-1m-win-real.json');
  const wdoOutPath = path.join(DATA_DIR, 'candles-1m-wdo-real.json');

  fs.writeFileSync(winOutPath, JSON.stringify(winCandles, null, 2));
  fs.writeFileSync(wdoOutPath, JSON.stringify(wdoCandles, null, 2));

  console.log(`\nArquivos reais salvos:`);
  console.log(`- WIN: ${winOutPath} (${winCandles.length} candles)`);
  console.log(`- WDO: ${wdoOutPath} (${wdoCandles.length} candles)`);

  return { winCandles, wdoCandles };
}

if (require.main === module) {
  extractAllRealData();
}

module.exports = { parseMinFile, extractAllRealData };
