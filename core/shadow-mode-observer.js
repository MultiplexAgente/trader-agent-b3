/**
 * shadow-mode-observer.js
 * Observador isolado V1 vs V2 em Shadow Mode.
 * Nunca envia ordens, nunca altera posições, stops, alvos ou estado financeiro.
 */

const fs = require('fs');
const path = require('path');
const decisionEngineV2 = require('./decision-engine-v2');

const LOG_FILE = path.join(__dirname, '..', 'data', 'shadow-mode-v1-v2.json');

class ShadowModeObserver {
  constructor(engineV2 = decisionEngineV2) {
    this.engineV2 = engineV2;
    this.lastPersistMs = 0;
    this.session = {
      startedAt: new Date().toISOString(),
      cyclesAnalyzed: 0,
      concordantDecisions: 0,
      divergentDecisions: 0,
      v2BlockedOnly: 0,
      v2SuggestedOnly: 0,
      dataFailures: 0,
      engineFailures: 0,
      blockReasonCounts: {},
      recentComparisons: []
    };
  }

  isShadowActive() {
    const mode = process.env.DECISION_ENGINE_MODE;
    if (mode === 'shadow') return true;
    if (mode === 'off' || mode === 'v1_only') return false;
    return Boolean(this.engineV2 && this.engineV2.config && this.engineV2.config.shadowMode);
  }

  normalizeV1Decision(hypothesis) {
    if (!hypothesis || hypothesis.status !== 'APROVADA') return 'NO_TRADE';
    if (hypothesis.direction === 'COMPRA' || hypothesis.side === 'BUY') return 'BUY';
    if (hypothesis.direction === 'VENDA' || hypothesis.side === 'SELL') return 'SELL';
    return 'NO_TRADE';
  }

  classifyDivergence(v1Dec, v2Dec) {
    if (v1Dec === 'BUY' && v2Dec === 'BUY') return 'V1_BUY_V2_BUY';
    if (v1Dec === 'SELL' && v2Dec === 'SELL') return 'V1_SELL_V2_SELL';
    if (v1Dec !== 'NO_TRADE' && v2Dec === 'NO_TRADE') return 'V1_TRADE_V2_BLOCK';
    if (v1Dec === 'NO_TRADE' && v2Dec !== 'NO_TRADE') return 'V1_BLOCK_V2_TRADE';
    if (v1Dec === 'BUY' && v2Dec === 'SELL') return 'V1_BUY_V2_SELL';
    if (v1Dec === 'SELL' && v2Dec === 'BUY') return 'V1_SELL_V2_BUY';
    return 'V1_BLOCK_V2_BLOCK';
  }

  observe(snapshot, v1Hypothesis) {
    if (!this.isShadowActive()) return null;
    try {
      const v2Result = this.engineV2.evaluate(snapshot);
      const v1Dec = this.normalizeV1Decision(v1Hypothesis);
      const v2Dec = v2Result.decision || 'NO_TRADE';
      const divergence = this.classifyDivergence(v1Dec, v2Dec);

      this.session.cyclesAnalyzed++;
      if (v1Dec === v2Dec) this.session.concordantDecisions++;
      else this.session.divergentDecisions++;

      if (divergence === 'V1_TRADE_V2_BLOCK') this.session.v2BlockedOnly++;
      if (divergence === 'V1_BLOCK_V2_TRADE') this.session.v2SuggestedOnly++;

      for (const reason of (v2Result.blockReasons || [])) {
        this.session.blockReasonCounts[reason] = (this.session.blockReasonCounts[reason] || 0) + 1;
        if (reason.startsWith('MISSING_') || reason.startsWith('INVALID_') || reason.startsWith('STOCH_RSI_SCALE')) {
          this.session.dataFailures++;
        }
      }

      const entry = {
        timestamp: v2Result.timestamp || new Date().toISOString(),
        price: snapshot.currentPrice,
        regimeV2: v2Result.regime,
        setupV2: v2Result.setup,
        buyScoreV2: v2Result.buyScore,
        sellScoreV2: v2Result.sellScore,
        v1Decision: v1Dec,
        v2Decision: v2Dec,
        v1Status: v1Hypothesis ? v1Hypothesis.status : 'UNKNOWN',
        v1Score: v1Hypothesis ? (v1Hypothesis.technicalConfluenceScore || 0) : 0,
        v2BlockReasons: v2Result.blockReasons || [],
        divergence
      };

      this.session.recentComparisons.unshift(entry);
      if (this.session.recentComparisons.length > 50) this.session.recentComparisons.pop();

      const now = Date.now();
      if (now - this.lastPersistMs >= 15000 || divergence !== 'V1_BLOCK_V2_BLOCK') {
        this.persist();
        this.lastPersistMs = now;
      }
      return entry;
    } catch (err) {
      this.session.engineFailures++;
      return null;
    }
  }

  persist() {
    try {
      const dir = path.dirname(LOG_FILE);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(LOG_FILE, JSON.stringify(this.session, null, 2), 'utf8');
    } catch (_) {
      // Falha de I/O nunca afeta o V1
    }
  }
}

module.exports = new ShadowModeObserver();
module.exports.ShadowModeObserver = ShadowModeObserver;
