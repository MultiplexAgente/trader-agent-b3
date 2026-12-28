/**
 * price-zone-pattern-engine.js
 * Detector Dinâmico de Regiões Críticas de Preço (Suporte, Resistência, Rejeição vs Rompimento)
 * Analisa TODOS os candles disponíveis para trás (50 a 400 candles) para descobrir:
 * 1. Onde o preço toca e VOLTA (zonas de rejeição / defesa institucional)
 * 2. Onde o preço toca e TOMA FORÇA (zonas de rompimento / aceleração)
 * 3. Proximidade e reação atual do preço em relação às regiões descobertas
 *
 * Estritamente causal (usa apenas candles passados/atuais — zero vazamento futuro).
 */

const fs = require('fs');
const path = require('path');

const HIST_SR_PATH = path.join(__dirname, '..', 'data', 'historical-sr-zones.json');

class PriceZonePatternEngine {
  constructor() {
    this.historicalZones = this._loadHistoricalZones();
  }

  _loadHistoricalZones() {
    try {
      if (fs.existsSync(HIST_SR_PATH)) {
        return JSON.parse(fs.readFileSync(HIST_SR_PATH, 'utf8'));
      }
    } catch { /* fallback */ }
    return { WDO: { zones: [] }, WIN: { zones: [] } };
  }

  /**
   * Analisa os candles passados + zonas históricas macro e descobre regiões críticas de preço com estatística real de comportamento.
   */
  analyzeZones({ ativo = 'WDO', candles = [], currentPrice = 0, atr = 4 }) {
    const isWdo = ativo === 'WDO';
    const safeAtr = Math.max(isWdo ? 2.0 : 60, Number(atr || (isWdo ? 4.0 : 120)));
    const clusterTol = isWdo ? Math.max(1.5, safeAtr * 0.45) : Math.max(60, safeAtr * 0.45);
    const px = Number(currentPrice || 0);

    if (!Array.isArray(candles) || candles.length < 12 || !(px > 0)) {
      return {
        available: false,
        zonesCount: 0,
        nearestSupport: null,
        nearestResistance: null,
        distSupportPts: null,
        distResistancePts: null,
        zoneSignal: 'NONE',
        zoneScoreBull: 0,
        zoneScoreBear: 0,
        reason: 'Histórico insuficiente (< 12 candles) para mapear regiões críticas.'
      };
    }

    const lookback = candles.slice(-300);
    const swings = [];

    // 1. Detecta pivôs (Swing Highs e Swing Lows com janela 2 barras à esquerda e 2 à direita — sem usar a barra atual como pivô futuro)
    for (let i = 2; i < lookback.length - 3; i++) {
      const h = Number(lookback[i].high || lookback[i].close || 0);
      const l = Number(lookback[i].low || lookback[i].close || 0);
      if (!(h > 0 && l > 0)) continue;

      const isSwingHigh =
        h >= Number(lookback[i - 1].high || 0) &&
        h >= Number(lookback[i - 2].high || 0) &&
        h >= Number(lookback[i + 1].high || 0) &&
        h >= Number(lookback[i + 2].high || 0);

      const isSwingLow =
        l <= Number(lookback[i - 1].low || Infinity) &&
        l <= Number(lookback[i - 2].low || Infinity) &&
        l <= Number(lookback[i + 1].low || Infinity) &&
        l <= Number(lookback[i + 2].low || Infinity);

      if (isSwingHigh) swings.push({ price: h, kind: 'HIGH', idx: i });
      if (isSwingLow) swings.push({ price: l, kind: 'LOW', idx: i });
    }

    // 2. Agrupa pivôs próximos em Regiões Críticas (Clusters)
    const zones = [];
    for (const sw of swings) {
      let matched = null;
      for (const z of zones) {
        if (Math.abs(z.level - sw.price) <= clusterTol) {
          matched = z;
          break;
        }
      }
      if (matched) {
        matched.sum += sw.price;
        matched.swings += 1;
        matched.level = Number((matched.sum / matched.swings).toFixed(2));
        if (sw.kind === 'HIGH') matched.highSwings++;
        else matched.lowSwings++;
      } else {
        zones.push({
          level: sw.price,
          sum: sw.price,
          swings: 1,
          highSwings: sw.kind === 'HIGH' ? 1 : 0,
          lowSwings: sw.kind === 'LOW' ? 1 : 0,
          touches: 0,
          rejections: 0,
          breakouts: 0
        });
      }
    }

    // 3. Mede o comportamento REAL do preço em cada toque histórico na região (toca e volta vs toca e rompe com força)
    const touchBand = isWdo ? Math.max(1.0, safeAtr * 0.30) : Math.max(40, safeAtr * 0.30);
    const moveThreshold = isWdo ? Math.max(2.0, safeAtr * 0.65) : Math.max(80, safeAtr * 0.65);

    for (const z of zones) {
      for (let i = 1; i < lookback.length - 3; i++) {
        const c = lookback[i];
        const prev = lookback[i - 1];
        const cHigh = Number(c.high || c.close || 0);
        const cLow = Number(c.low || c.close || 0);
        const cClose = Number(c.close || 0);
        const pClose = Number(prev.close || cClose);

        const touched = (cLow <= z.level + touchBand) && (cHigh >= z.level - touchBand);
        if (!touched) continue;

        z.touches++;
        const next3 = lookback.slice(i + 1, i + 4);
        const maxAfter = Math.max(...next3.map(x => Number(x.high || x.close || cClose)));
        const minAfter = Math.min(...next3.map(x => Number(x.low || x.close || cClose)));

        if (pClose < z.level) {
          // Veio de baixo testando resistência
          if (cClose < z.level && (z.level - minAfter) >= moveThreshold) z.rejections++;
          else if (cClose > z.level && (maxAfter - z.level) >= moveThreshold) z.breakouts++;
        } else {
          // Veio de cima testando suporte
          if (cClose > z.level && (maxAfter - z.level) >= moveThreshold) z.rejections++;
          else if (cClose < z.level && (z.level - minAfter) >= moveThreshold) z.breakouts++;
        }
      }
      z.rejectionRatePct = z.touches > 0 ? Number(((z.rejections / z.touches) * 100).toFixed(1)) : 0;
      z.breakoutRatePct = z.touches > 0 ? Number(((z.breakouts / z.touches) * 100).toFixed(1)) : 0;
      z.behavior = z.rejectionRatePct >= 55
        ? 'REJEICAO_FORTE'
        : (z.breakoutRatePct >= 45 ? 'ROMPIMENTO_FORCA' : 'MISTA');
    }

    const validZones = zones.filter(z => z.touches >= 2 || z.swings >= 2);
    // Funde com Suportes e Resistências HISTÓRICOS multi-dia descobertos nos 40 mil candles reais da B3
    const histList = (this.historicalZones && this.historicalZones[ativo] && Array.isArray(this.historicalZones[ativo].zones))
      ? this.historicalZones[ativo].zones
      : [];
    const macroBand = isWdo ? 120 : 4000;
    for (const hz of histList) {
      if (Math.abs(hz.level - px) > macroBand) continue;
      if (!validZones.some(vz => Math.abs(vz.level - hz.level) <= clusterTol)) {
        validZones.push({
          level: hz.level,
          swings: hz.distinctDays || 2,
          touches: hz.touches,
          rejections: hz.rejections,
          breakouts: hz.breakouts,
          rejectionRatePct: hz.rejectionRatePct,
          breakoutRatePct: hz.breakoutRatePct,
          behavior: hz.behavior,
          source: 'HISTORICO_MULTI_DIA'
        });
      }
    }
    const supports = validZones.filter(z => z.level <= px + touchBand * 0.5).sort((a, b) => b.level - a.level);
    const resistances = validZones.filter(z => z.level >= px - touchBand * 0.5).sort((a, b) => a.level - b.level);

    const nearestSupport = supports[0] || null;
    const nearestResistance = resistances[0] || null;
    const distSupportPts = nearestSupport ? Number((px - nearestSupport.level).toFixed(2)) : null;
    const distResistancePts = nearestResistance ? Number((nearestResistance.level - px).toFixed(2)) : null;

    // 4. Avalia a reação do candle ATUAL na região crítica mais próxima
    const curr = lookback[lookback.length - 1];
    const prev = lookback[lookback.length - 2];
    const cOpen = Number(curr.open || px);
    const cClose = Number(curr.close || px);
    const cHigh = Number(curr.high || Math.max(cOpen, cClose));
    const cLow = Number(curr.low || Math.min(cOpen, cClose));
    const pClose = Number(prev.close || cOpen);

    let zoneSignal = 'NONE';
    let zoneScoreBull = 0;
    let zoneScoreBear = 0;
    const notes = [];

    if (nearestSupport && Math.abs(distSupportPts) <= touchBand * 1.6) {
      if (cLow <= nearestSupport.level + touchBand && cClose > nearestSupport.level && cClose >= cOpen) {
        if (nearestSupport.behavior === 'REJEICAO_FORTE' || nearestSupport.touches >= 3) {
          zoneSignal = 'SUPORTE_TOCA_E_VOLTA_BUY';
          zoneScoreBull += 24;
          notes.push(`Suporte forte em ${nearestSupport.level} (${nearestSupport.touches} toques, ${nearestSupport.rejectionRatePct}% rejeição) — tocou e defendeu.`);
        }
      }
    }
    if (nearestResistance && Math.abs(distResistancePts) <= touchBand * 1.6) {
      if (cHigh >= nearestResistance.level - touchBand && cClose < nearestResistance.level && cClose <= cOpen) {
        if (nearestResistance.behavior === 'REJEICAO_FORTE' || nearestResistance.touches >= 3) {
          zoneSignal = 'RESISTENCIA_TOCA_E_VOLTA_SELL';
          zoneScoreBear += 24;
          notes.push(`Resistência forte em ${nearestResistance.level} (${nearestResistance.touches} toques, ${nearestResistance.rejectionRatePct}% rejeição) — tocou e rejeitou.`);
        }
      }
    }

    // Rompimento com força de zona testada (toca e toma força)
    if (nearestResistance && pClose <= nearestResistance.level && cClose > nearestResistance.level + (isWdo ? 0.5 : 20)) {
      zoneSignal = 'ROMPIMENTO_FORCA_RESISTENCIA_BUY';
      zoneScoreBull += 22;
      notes.push(`Rompimento com força acima da zona ${nearestResistance.level} (${nearestResistance.touches} toques).`);
    }
    if (nearestSupport && pClose >= nearestSupport.level && cClose < nearestSupport.level - (isWdo ? 0.5 : 20)) {
      zoneSignal = 'ROMPIMENTO_FORCA_SUPORTE_SELL';
      zoneScoreBear += 22;
      notes.push(`Rompimento com força abaixo da zona ${nearestSupport.level} (${nearestSupport.touches} toques).`);
    }

    // Penaliza comprar colado em resistência de alta rejeição ou vender colado em suporte de alta rejeição
    const nearWallDist = isWdo ? 2.0 : 80;
    if (nearestResistance && distResistancePts !== null && distResistancePts >= 0 && distResistancePts < nearWallDist && nearestResistance.rejectionRatePct >= 50) {
      zoneScoreBear += 12;
      notes.push(`Atenção: resistência histórica forte em ${nearestResistance.level} a apenas ${distResistancePts} pts.`);
    }
    if (nearestSupport && distSupportPts !== null && distSupportPts >= 0 && distSupportPts < nearWallDist && nearestSupport.rejectionRatePct >= 50) {
      zoneScoreBull += 12;
      notes.push(`Atenção: suporte histórico forte em ${nearestSupport.level} a apenas ${distSupportPts} pts.`);
    }

    return {
      available: validZones.length > 0,
      zonesCount: validZones.length,
      nearestSupport,
      nearestResistance,
      distSupportPts,
      distResistancePts,
      zoneSignal,
      zoneScoreBull,
      zoneScoreBear,
      reason: notes.length > 0 ? notes.join(' | ') : `Mapeadas ${validZones.length} regiões críticas (Sup=${nearestSupport ? nearestSupport.level : '--'} | Res=${nearestResistance ? nearestResistance.level : '--'}).`
    };
  }
}

module.exports = { PriceZonePatternEngine };
