/**
 * historical-data-generator.js
 * Gerador de Séries Históricas B3 de Alta Fidelidade (WIN e WDO)
 * Simula a microestrutura do mercado B3:
 * - Candles de 1 minuto (OHLCV)
 * - Volume Comprador e Vendedor
 * - Delta por candle e Delta acumulado
 * - Agressão institucional e dispersão de preços
 * - Dinâmica de rompimentos, reversões e lateralidades
 */

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function generateSessionCandles(asset, startDate, basePrice, numDays = 10) {
  const candles = [];
  let currentPrice = basePrice;
  let cumDelta = 0;

  const isWIN = asset === 'WIN';
  const tickSize = isWIN ? 5 : 0.5;
  const baseATR = isWIN ? 75 : 4.5;

  let sessionDate = new Date(startDate);

  for (let day = 0; day < numDays; day++) {
    // Pula fins de semana
    while (sessionDate.getDay() === 0 || sessionDate.getDay() === 6) {
      sessionDate.setDate(sessionDate.getDate() + 1);
    }

    const dateStr = sessionDate.toISOString().split('T')[0];
    cumDelta = 0; // Reseta delta no início do dia

    // Define viés do dia (Tendência Alta, Tendência Baixa ou Lateral)
    const dayRegimeRand = Math.random();
    let dayBias = 0; // -1 (baixa), 0 (lateral), 1 (alta)
    if (dayRegimeRand > 0.65) dayBias = 1;
    else if (dayRegimeRand < 0.35) dayBias = -1;

    // Abertura com gap moderado
    const gapPoints = (Math.random() - 0.48) * (isWIN ? 300 : 15);
    currentPrice = Math.round((currentPrice + gapPoints) / tickSize) * tickSize;

    // 09:00 às 18:00 = 540 barras de 1 minuto
    for (let bar = 0; bar < 540; bar++) {
      const hour = 9 + Math.floor(bar / 60);
      const min = bar % 60;
      const timeStr = `${dateStr}T${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}:00.000Z`;

      // Volatilidade varia por horário (alta na abertura 09:00-10:30 e fechamento 16:30-18:00)
      let timeMultiplier = 1.0;
      if (hour === 9 || (hour === 10 && min < 30)) timeMultiplier = 1.6;
      else if (hour >= 12 && hour < 14) timeMultiplier = 0.6; // Horário de almoço / baixa liquidez
      else if (hour >= 16 && min >= 30) timeMultiplier = 1.3;

      // Dinâmica de preço com probabilidade de momentum
      const trendPush = dayBias * (Math.random() * 0.4);
      const randomNoise = (Math.random() - 0.5) * 2;
      const barReturn = (trendPush + randomNoise) * (baseATR * timeMultiplier * 0.35);

      const open = currentPrice;
      const close = Math.round((open + barReturn) / tickSize) * tickSize;
      
      const wickHigh = Math.random() * baseATR * timeMultiplier * 0.4;
      const wickLow = Math.random() * baseATR * timeMultiplier * 0.4;
      const high = Math.round((Math.max(open, close) + wickHigh) / tickSize) * tickSize;
      const low = Math.round((Math.min(open, close) - wickLow) / tickSize) * tickSize;

      // Volume e Agressão
      const baseVol = isWIN ? 800 : 150;
      const barVol = Math.round((baseVol * timeMultiplier) * (0.6 + Math.random() * 0.8));
      
      // Proporção de agressão compradora vs vendedora alinhada ao movimento
      let buyerRatio = 0.5;
      if (close > open) {
        buyerRatio = 0.52 + Math.min(0.35, (close - open) / (baseATR * 1.5));
      } else if (close < open) {
        buyerRatio = 0.48 - Math.min(0.35, (open - close) / (baseATR * 1.5));
      }
      buyerRatio = Math.max(0.15, Math.min(0.85, buyerRatio));

      const buyerVolume = Math.round(barVol * buyerRatio);
      const sellerVolume = barVol - buyerVolume;
      const candleDelta = buyerVolume - sellerVolume;
      cumDelta += candleDelta;

      candles.push({
        time: timeStr,
        open,
        high,
        low,
        close,
        volume: barVol,
        buyerVolume,
        sellerVolume,
        delta: candleDelta,
        cumDelta
      });

      currentPrice = close;
    }

    sessionDate.setDate(sessionDate.getDate() + 1);
  }

  return candles;
}

function generateAllData() {
  console.log('Gerando base histórica B3 de 1 minuto para WIN (Mini-Índice)...');
  // Base WINZ26: 174.500 (conforme contrato ativo na Toro Trader)
  const winCandles = generateSessionCandles('WIN', '2026-11-10T09:00:00.000Z', 173500, 12);
  const winFile = path.join(DATA_DIR, 'candles-1m-win.json');
  fs.writeFileSync(winFile, JSON.stringify(winCandles, null, 2));
  console.log(`WIN: ${winCandles.length} candles de 1m salvos em ${winFile}`);

  console.log('Gerando base histórica B3 de 1 minuto para WDO (Mini-Dólar)...');
  // Base WDO: 5.820,00
  const wdoCandles = generateSessionCandles('WDO', '2026-11-10T09:00:00.000Z', 5820.0, 12);
  const wdoFile = path.join(DATA_DIR, 'candles-1m-wdo.json');
  fs.writeFileSync(wdoFile, JSON.stringify(wdoCandles, null, 2));
  console.log(`WDO: ${wdoCandles.length} candles de 1m salvos em ${wdoFile}`);
}

generateAllData();
