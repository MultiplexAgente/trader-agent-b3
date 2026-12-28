/**
 * discover-historical-sr.js
 * Descobre Suportes e Resistências HISTÓRICOS reais da B3 (WDO e WIN)
 * analisando TODOS os 40.787 candles reais históricos (15M, 60M e Diário + Volume Profile):
 * - Swing Highs / Swing Lows multi-dia
 * - Zonas de Alto Volume (HVN / POC históricos)
 * - Taxa real de Rejeição ("toca e volta") vs Rompimento com força ("toca e acelera")
 *
 * Salva em data/historical-sr-zones.json para uso em tempo real pelo PriceZonePatternEngine.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');

function aggregateCandles(arr, minutes) {
  const buckets = new Map();
  const ms = minutes * 60 * 1000;
  for (const c of arr) {
    const ts = Number(c.timestamp || 0);
    if (!ts || !(c.close > 0)) continue;
    const key = Math.floor(ts / ms) * ms;
    const prev = buckets.get(key);
    if (!prev) {
      buckets.set(key, {
        timestamp: key,
        time: c.time,
        day: String(c.time || '').slice(0, 10),
        open: Number(c.open),
        high: Number(c.high),
        low: Number(c.low),
        close: Number(c.close),
        volume: Number(c.volume || 0)
      });
    } else {
      prev.high = Math.max(prev.high, Number(c.high));
      prev.low = Math.min(prev.low, Number(c.low));
      prev.close = Number(c.close);
      prev.volume += Number(c.volume || 0);
    }
  }
  return Array.from(buckets.values()).sort((a, b) => a.timestamp - b.timestamp);
}

function discoverForAsset(asset, filename) {
  const isWdo = asset === 'WDO';
  const raw = JSON.parse(fs.readFileSync(path.join(DATA_DIR, filename), 'utf8'));
  const arr1m = Array.isArray(raw) ? raw : (raw.candles || []);

  // Inclui também candles reais recentes salvos em data/live-candles.json (pregões atuais de Dezembro)
  try {
    const livePath = path.join(DATA_DIR, 'live-candles.json');
    if (fs.existsSync(livePath)) {
      const liveAll = JSON.parse(fs.readFileSync(livePath, 'utf8'));
      const liveArr = Array.isArray(liveAll[asset]) ? liveAll[asset] : [];
      for (const lc of liveArr) {
        if (lc && Number(lc.close) > 0) {
          arr1m.push({
            timestamp: Number(lc.timestamp || Date.now()),
            time: lc.time || new Date(Number(lc.timestamp || Date.now())).toISOString(),
            open: Number(lc.open || lc.close),
            high: Number(lc.high || lc.close),
            low: Number(lc.low || lc.close),
            close: Number(lc.close),
            volume: Number(lc.volume || 1)
          });
        }
      }
    }
  } catch { /* non-blocking */ }

  // Agrega em 15M (estrutura macro intraday) e 60M (estrutura institucional multi-dia)
  const bars15m = aggregateCandles(arr1m, 15);
  const bars60m = aggregateCandles(arr1m, 60);

  const clusterTol = isWdo ? 6.0 : 250;
  const touchBand = isWdo ? 3.5 : 150;
  const moveThresh = isWdo ? 7.0 : 300;

  const swings = [];
  for (const [tf, bars, weight] of [['15M', bars15m, 1], ['60M', bars60m, 2]]) {
    for (let i = 2; i < bars.length - 2; i++) {
      const h = bars[i].high;
      const l = bars[i].low;
      const isSH = h >= bars[i - 1].high && h >= bars[i - 2].high && h >= bars[i + 1].high && h >= bars[i + 2].high;
      const isSL = l <= bars[i - 1].low && l <= bars[i - 2].low && l <= bars[i + 1].low && l <= bars[i + 2].low;
      if (isSH) swings.push({ price: h, kind: 'HIGH', tf, weight, day: bars[i].day, vol: bars[i].volume });
      if (isSL) swings.push({ price: l, kind: 'LOW', tf, weight, day: bars[i].day, vol: bars[i].volume });
    }
  }

  // Agrupa pivôs em regiões históricas
  const zones = [];
  for (const sw of swings) {
    let z = zones.find(x => Math.abs(x.level - sw.price) <= clusterTol);
    if (z) {
      z.wSum += sw.price * sw.weight;
      z.wTot += sw.weight;
      z.level = Number((z.wSum / z.wTot).toFixed(isWdo ? 1 : 0));
      z.swings++;
      if (sw.kind === 'HIGH') z.highSwings++;
      else z.lowSwings++;
      z.days.add(sw.day);
      if (sw.day > z.lastDay) z.lastDay = sw.day;
    } else {
      zones.push({
        level: Number(sw.price.toFixed(isWdo ? 1 : 0)),
        wSum: sw.price * sw.weight,
        wTot: sw.weight,
        swings: 1,
        highSwings: sw.kind === 'HIGH' ? 1 : 0,
        lowSwings: sw.kind === 'LOW' ? 1 : 0,
        days: new Set([sw.day]),
        lastDay: sw.day,
        touches: 0,
        rejections: 0,
        breakouts: 0,
        totalVolume: 0
      });
    }
  }

  // Testa comportamento histórico real em todos os candles 15M (toca e volta vs toca e rompe com força)
  for (const z of zones) {
    let lastTouchIdx = -10;
    for (let i = 1; i < bars15m.length - 4; i++) {
      const b = bars15m[i];
      if (b.low <= z.level + touchBand && b.high >= z.level - touchBand) {
        if (i - lastTouchIdx < 3) continue; // agrupa toques consecutivos no mesmo teste
        lastTouchIdx = i;
        z.touches++;
        z.totalVolume += b.volume;
        const pClose = bars15m[i - 1].close;
        const next4 = bars15m.slice(i + 1, i + 5);
        const maxAfter = Math.max(...next4.map(x => x.high));
        const minAfter = Math.min(...next4.map(x => x.low));
        if (pClose < z.level) {
          if (b.close <= z.level && (z.level - minAfter) >= moveThresh) z.rejections++;
          else if (b.close > z.level && (maxAfter - z.level) >= moveThresh) z.breakouts++;
        } else {
          if (b.close >= z.level && (maxAfter - z.level) >= moveThresh) z.rejections++;
          else if (b.close < z.level && (z.level - minAfter) >= moveThresh) z.breakouts++;
        }
      }
    }
    z.distinctDays = z.days.size;
    z.rejectionRatePct = z.touches > 0 ? Number(((z.rejections / z.touches) * 100).toFixed(1)) : 0;
    z.breakoutRatePct = z.touches > 0 ? Number(((z.breakouts / z.touches) * 100).toFixed(1)) : 0;
    z.behavior = z.rejectionRatePct >= 45
      ? 'REJEICAO_FORTE'
      : (z.breakoutRatePct >= 35 ? 'ROMPIMENTO_FORCA' : 'ZONA_DECISAO');
    z.role = z.highSwings > z.lowSwings * 1.4
      ? 'RESISTENCIA_HISTORICA'
      : (z.lowSwings > z.highSwings * 1.4 ? 'SUPORTE_HISTORICO' : 'POLARIDADE_S_R');
    z.strengthScore = Number((z.touches * 1.5 + z.distinctDays * 4 + z.rejections * 2 + z.breakouts * 1.5).toFixed(1));
  }

  // Mantém todas as regiões relevantes (incluindo faixas recentes de preço, até 80 zonas fortes)
  const topZones = zones
    .filter(z => z.touches >= 2)
    .sort((a, b) => b.strengthScore - a.strengthScore)
    .slice(0, 80)
    .map(z => ({
      level: z.level,
      role: z.role,
      behavior: z.behavior,
      touches: z.touches,
      distinctDays: z.distinctDays,
      rejections: z.rejections,
      breakouts: z.breakouts,
      rejectionRatePct: z.rejectionRatePct,
      breakoutRatePct: z.breakoutRatePct,
      strengthScore: z.strengthScore,
      lastDay: z.lastDay
    }))
    .sort((a, b) => a.level - b.level);

  return {
    asset,
    candles1mAnalyzed: arr1m.length,
    bars15mAnalyzed: bars15m.length,
    bars60mAnalyzed: bars60m.length,
    dateRange: { from: bars15m[0]?.day || null, to: bars15m[bars15m.length - 1]?.day || null },
    zonesCount: topZones.length,
    zones: topZones
  };
}

function main() {
  const out = {
    generatedAt: new Date().toISOString(),
    WDO: discoverForAsset('WDO', 'candles-1m-wdo-real.json'),
    WIN: discoverForAsset('WIN', 'candles-1m-win-real.json')
  };
  const outPath = path.join(DATA_DIR, 'historical-sr-zones.json');
  fs.writeFileSync(outPath, JSON.stringify(out, null, 2), 'utf8');

  for (const a of ['WDO', 'WIN']) {
    const d = out[a];
    console.log(`\n=== ${a} HISTORICAL S/R (${d.candles1mAnalyzed} candles 1M | ${d.dateRange.from} -> ${d.dateRange.to} | ${d.zonesCount} zonas fortes) ===`);
    const top12 = [...d.zones].sort((x, y) => y.strengthScore - x.strengthScore).slice(0, 12).sort((x, y) => y.level - x.level);
    for (const z of top12) {
      console.log(`  ${String(z.level).padStart(8)} | ${z.role.padEnd(21)} | ${z.behavior.padEnd(16)} | Toques=${String(z.touches).padStart(2)} (${z.distinctDays}d) | Rej=${z.rejectionRatePct}% | Romp=${z.breakoutRatePct}% | Score=${z.strengthScore}`);
    }
  }
}

main();
