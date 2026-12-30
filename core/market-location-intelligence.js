/**
 * market-location-intelligence.js
 * Módulo MarketLocationIntelligence — Avaliação Institucional de Localização da Entrada
 *
 * Avalia os 7 pilares de localização antes de qualquer entrada:
 *  1. Distância da entrada até VWAP (em pontos e múltiplos de ATR).
 *  2. Distância até POC, VAH e VAL (Volume Profile quando disponível).
 *  3. Distância até Máxima, Mínima e Ajuste do pregão anterior (TR - Pontos de Decisão).
 *  4. Distância até Suporte e Resistência (zonas históricas + intraday).
 *  5. Espaço disponível até o próximo obstáculo (incluindo paredes do SuperDOM L1-L10).
 *  6. Comportamento do preço na região: ROMPENDO, REJEITANDO ou ACEITANDO.
 *  7. Confirmação de fluxo (Order Flow + SuperDOM L1-L10).
 *
 * Classificação final:
 *  - EXCELENTE
 *  - FAVORAVEL
 *  - NEUTRA
 *  - DESFAVORAVEL
 *  - BLOQUEADA
 */

class MarketLocationIntelligence {
  evaluate({
    ativo = 'WDO',
    side = 'WAIT',
    price = 0,
    atr = 0,
    vwap = 0,
    poc = 0,
    vah = 0,
    val = 0,
    decisionPoints = null,
    zoneReport = null,
    domStructure = null,
    flowRes = null,
    candles = []
  }) {
    if ((side !== 'BUY' && side !== 'SELL') || !(price > 0)) {
      return {
        available: false,
        classification: 'NEUTRA',
        score: 50,
        blocked: false,
        roomToObstaclePts: null,
        nearestObstacle: null,
        regionBehavior: 'NONE',
        flowConfirms: false,
        reasons: []
      };
    }

    const isWdo = ativo === 'WDO';
    const isBuy = side === 'BUY';
    const effAtr = Number(atr) > 0 ? Number(atr) : (isWdo ? 4.0 : 120);
    const minBlockRoom = isWdo ? 2.0 : 80;
    const goodRoom = isWdo ? 4.5 : 180;
    const nearZone = isWdo ? 2.5 : 100;

    let score = 55;
    let blocked = false;
    let blockReason = null;
    const reasons = [];

    // 1. Distância até VWAP
    let distVwapPts = null;
    let distVwapAtr = null;
    if (Number(vwap) > 0) {
      distVwapPts = Number((price - Number(vwap)).toFixed(2));
      distVwapAtr = Number((distVwapPts / effAtr).toFixed(2));
      const favorableDist = isBuy ? distVwapAtr : -distVwapAtr;
      if (favorableDist >= -0.35 && favorableDist <= 0.9) {
        score += 12;
        reasons.push(`VWAP ideal (${distVwapPts >= 0 ? '+' : ''}${distVwapPts} pts | ${distVwapAtr} ATR)`);
      } else if (favorableDist > 4.5) {
        score = Math.min(score, 20);
        blocked = true;
        blockReason = `Localização BLOQUEADA: preço ultra-esticado da VWAP (${distVwapAtr} ATR > máx 4.5 ATR) — proibido comprar topo/vender fundo extremo!`;
        reasons.push(blockReason);
      } else if (favorableDist > 2.3) {
        score -= 18;
        reasons.push(`Esticado da VWAP (${distVwapAtr} ATR)`);
      } else if (favorableDist < -1.5) {
        score -= 12;
        reasons.push(`Contra lado da VWAP (${distVwapPts} pts)`);
      }
    }

    // 2. Coleta TODOS os obstáculos à frente (VAH/VAL, TR Pontos de Decisão, S/R, SuperDOM Wall)
    const obstaclesAhead = [];
    const supportsBehind = [];
    const addLevel = (label, lvl) => {
      const lv = Number(lvl || 0);
      if (!(lv > 0)) return;
      const diff = isBuy ? (lv - price) : (price - lv);
      if (diff > 0.1) obstaclesAhead.push({ label, level: lv, distPts: Number(diff.toFixed(2)) });
      else if (diff < -0.1) supportsBehind.push({ label, level: lv, distPts: Number(Math.abs(diff).toFixed(2)) });
    };

    if (Number(poc) > 0) addLevel('POC', poc);
    if (Number(vah) > 0) addLevel('VAH', vah);
    if (Number(val) > 0) addLevel('VAL', val);

    if (decisionPoints && decisionPoints.available) {
      addLevel('Max_Anterior', decisionPoints.priorHigh);
      addLevel('Min_Anterior', decisionPoints.priorLow);
      addLevel('Ajuste_Anterior', decisionPoints.priorSettlement);
    }

    if (zoneReport && zoneReport.available) {
      if (zoneReport.nearestResistance) addLevel('Resistencia', zoneReport.nearestResistance.level);
      if (zoneReport.nearestSupport) addLevel('Suporte', zoneReport.nearestSupport.level);
    }

    if (domStructure) {
      const wallMin = isWdo ? 1200 : 3000;
      if (isBuy && domStructure.strongestAskLevel && Number(domStructure.strongestAskLevel.qty) >= wallMin) {
        addLevel(`Parede_Ask(${domStructure.strongestAskLevel.qty})`, domStructure.strongestAskLevel.price);
      }
      if (!isBuy && domStructure.strongestBidLevel && Number(domStructure.strongestBidLevel.qty) >= wallMin) {
        addLevel(`Parede_Bid(${domStructure.strongestBidLevel.qty})`, domStructure.strongestBidLevel.price);
      }
    }

    obstaclesAhead.sort((a, b) => a.distPts - b.distPts);
    supportsBehind.sort((a, b) => a.distPts - b.distPts);
    const nearestObstacle = obstaclesAhead[0] || null;
    const nearestSupportBehind = supportsBehind[0] || null;
    const roomToObstaclePts = nearestObstacle ? nearestObstacle.distPts : null;

    // 6. Comportamento na região: ROMPENDO, REJEITANDO ou ACEITANDO
    const recent = Array.isArray(candles) ? candles.slice(-3) : [];
    const lastC = recent[recent.length - 1] || null;
    let regionBehavior = 'ACEITANDO';
    const zoneSig = (zoneReport && zoneReport.signal) || 'NONE';
    const dpBeh = (decisionPoints && decisionPoints.behavior) || 'NEUTRO';

    if (zoneSig === 'ROMPIMENTO_FORCA_BUY' || zoneSig === 'ROMPIMENTO_FORCA_SELL' || dpBeh.startsWith('ROMPIMENTO_')) {
      regionBehavior = 'ROMPENDO';
      score += 12;
      reasons.push(`Região: ROMPENDO com força`);
    } else if (
      (isBuy && (dpBeh === 'FALSA_RUPTURA_MINIMA_ANTERIOR' || zoneSig === 'SUPORTE_TOCA_E_VOLTA_BUY')) ||
      (!isBuy && (dpBeh === 'FALSA_RUPTURA_MAXIMA_ANTERIOR' || zoneSig === 'RESISTENCIA_TOCA_E_VOLTA_SELL'))
    ) {
      regionBehavior = 'REJEITANDO';
      score += 15;
      reasons.push(`Região: REJEITANDO apoio a favor (${nearestSupportBehind ? nearestSupportBehind.label : 'zona'})`);
    } else if (
      (isBuy && dpBeh === 'FALSA_RUPTURA_MAXIMA_ANTERIOR') ||
      (!isBuy && dpBeh === 'FALSA_RUPTURA_MINIMA_ANTERIOR')
    ) {
      regionBehavior = 'REJEITANDO_CONTRA';
      score -= 30;
      blocked = true;
      blockReason = `Localização BLOQUEADA: falsa ruptura contrária (${dpBeh}).`;
    } else if (lastC && Number(lastC.high) > 0 && Number(lastC.low) > 0) {
      const range = Math.max(0.01, Number(lastC.high) - Number(lastC.low));
      const upperWick = (Number(lastC.high) - Math.max(Number(lastC.open || price), Number(lastC.close || price))) / range;
      const lowerWick = (Math.min(Number(lastC.open || price), Number(lastC.close || price)) - Number(lastC.low)) / range;
      if (isBuy && lowerWick >= 0.45) {
        regionBehavior = 'REJEITANDO';
        score += 8;
      } else if (!isBuy && upperWick >= 0.45) {
        regionBehavior = 'REJEITANDO';
        score += 8;
      }
    }

    // 7. Confirmação de Fluxo (Order Flow + SuperDOM L1-L10)
    const flowVerdict = (flowRes && flowRes.flowVerdict) || 'NEUTRAL';
    const domImb = Number((domStructure && domStructure.weightedImbalancePct) || 50);
    const flowAligned = (isBuy && flowVerdict === 'BULLISH_INSTITUTIONAL') || (!isBuy && flowVerdict === 'BEARISH_INSTITUTIONAL');
    const domAligned = (isBuy && domImb >= 54) || (!isBuy && domImb <= 46);
    const flowConfirms = flowAligned || domAligned;
    if (flowAligned && domAligned) {
      score += 14;
      reasons.push(`Fluxo + SuperDOM (${domImb}%) confirmam localização`);
    } else if (flowConfirms) {
      score += 7;
      reasons.push(`Fluxo confirma localização`);
    } else {
      score -= 10;
      reasons.push(`Fluxo não confirma localização`);
    }

    // 5. Avaliação do Espaço Livre até o próximo obstáculo:
    // Bloqueia APENAS diante de obstáculo MAIOR (Máxima/Mínima/Ajuste anterior ou Parede SuperDOM >= 600) a < 1.5 pts;
    // micro-zonas intraday apenas reduzem pontuação sem congelar o agente!
    const isMajorObstacle = nearestObstacle && /^(Max_Anterior|Min_Anterior|Ajuste_Anterior|Parede_)/.test(nearestObstacle.label);
    const majorBlockDist = isWdo ? 1.5 : 60;
    if (nearestObstacle) {
      if (isMajorObstacle && nearestObstacle.distPts < majorBlockDist && regionBehavior !== 'ROMPENDO') {
        blocked = true;
        score = Math.min(score, 20);
        blockReason = `Localização BLOQUEADA: obstáculo maior ${nearestObstacle.label} (${nearestObstacle.level}) a apenas ${nearestObstacle.distPts} pts (mínimo ${majorBlockDist} pts).`;
        reasons.push(blockReason);
      } else if (nearestObstacle.distPts < minBlockRoom && regionBehavior !== 'ROMPENDO') {
        score -= 10;
        reasons.push(`Micro-obstáculo próximo: ${nearestObstacle.label} (${nearestObstacle.level}) a ${nearestObstacle.distPts} pts`);
      } else if (nearestObstacle.distPts >= goodRoom) {
        score += 12;
        reasons.push(`Espaço livre excelente: ${nearestObstacle.distPts} pts até ${nearestObstacle.label} (${nearestObstacle.level})`);
      } else {
        reasons.push(`Espaço moderado: ${nearestObstacle.distPts} pts até ${nearestObstacle.label}`);
      }
    } else {
      score += 8;
      reasons.push(`Caminho livre sem obstáculo imediato`);
    }

    // Apoio próximo atrás protege a entrada (pullback em suporte/VWAP/POC)
    if (nearestSupportBehind && nearestSupportBehind.distPts <= nearZone) {
      score += 8;
      reasons.push(`Protegido por ${nearestSupportBehind.label} (${nearestSupportBehind.level}) a ${nearestSupportBehind.distPts} pts atrás`);
    }

    score = Math.max(0, Math.min(100, Math.round(score)));
    let classification = 'NEUTRA';
    if (blocked) classification = 'BLOQUEADA';
    else if (score >= 78) classification = 'EXCELENTE';
    else if (score >= 60) classification = 'FAVORAVEL';
    else if (score >= 45) classification = 'NEUTRA';
    else classification = 'DESFAVORAVEL';

    return {
      available: true,
      classification,
      score,
      blocked,
      blockReason,
      distVwapPts,
      distVwapAtr,
      roomToObstaclePts,
      nearestObstacle,
      nearestSupportBehind,
      regionBehavior,
      flowConfirms,
      reasons
    };
  }
}

module.exports = { MarketLocationIntelligence };
