/**
 * experience-database.js
 * Banco Central de Experiências (trader_agent_learning) — SQLite Nativo (node:sqlite)
 * com 19 tabelas obrigatórias, migrations versionadas, integridade referencial,
 * registros originais imutáveis (triggers), busca de similaridade (Experience Memory) e backups.
 */

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const DEFAULT_DB_PATH = path.join(__dirname, '..', 'data', 'trader_agent_learning.db');
const BACKUP_DIR = path.join(__dirname, '..', 'data', 'backups');

const SCHEMA_VERSION = 1;

const MIGRATION_V1_SQL = `
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL,
  description TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS market_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  timestamp TEXT NOT NULL,
  ativo TEXT NOT NULL,
  contract TEXT,
  timeframe TEXT NOT NULL,
  open REAL, high REAL, low REAL, close REAL,
  volume REAL,
  source TEXT NOT NULL,
  quality_score REAL DEFAULT 1.0
);

CREATE TABLE IF NOT EXISTS indicator_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  market_snapshot_id INTEGER REFERENCES market_snapshots(id),
  timestamp TEXT NOT NULL,
  ativo TEXT NOT NULL,
  vwap_daily REAL, vwap_session REAL,
  ema9 REAL, ema21 REAL, ema200 REAL,
  atr REAL, atr_upper REAL, atr_lower REAL,
  rsi REAL, stoch_rsi REAL,
  adx REAL, di_plus REAL, di_minus REAL,
  poc REAL, vah REAL, val REAL,
  payload_json TEXT
);

CREATE TABLE IF NOT EXISTS orderflow_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  market_snapshot_id INTEGER REFERENCES market_snapshots(id),
  timestamp TEXT NOT NULL,
  ativo TEXT NOT NULL,
  cumulative_delta REAL,
  candle_delta REAL,
  aggression_buy_pct REAL,
  book_imbalance_pct REAL,
  bid_l1_l3 REAL, ask_l1_l3 REAL,
  absorption_side TEXT,
  financial_volume REAL,
  payload_json TEXT
);

CREATE TABLE IF NOT EXISTS market_regimes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  timestamp TEXT NOT NULL,
  ativo TEXT NOT NULL,
  regime TEXT NOT NULL,
  volatility_state TEXT,
  confidence REAL,
  features_json TEXT
);

CREATE TABLE IF NOT EXISTS trade_opportunities (
  opportunity_id TEXT PRIMARY KEY,
  timestamp TEXT NOT NULL,
  ativo TEXT NOT NULL,
  contract TEXT,
  timeframes_json TEXT,
  setup TEXT,
  regime TEXT,
  decision TEXT NOT NULL,
  prob_target_first REAL,
  prob_stop_first REAL,
  prob_timeout REAL,
  expected_value_net REAL,
  planned_entry REAL,
  planned_stop REAL,
  planned_target REAL,
  model_name TEXT,
  model_version TEXT,
  indicators_json TEXT,
  orderflow_json TEXT,
  book_json TEXT,
  market_conditions_json TEXT
);

CREATE TABLE IF NOT EXISTS trade_decisions (
  decision_id TEXT PRIMARY KEY,
  opportunity_id TEXT NOT NULL REFERENCES trade_opportunities(opportunity_id),
  timestamp TEXT NOT NULL,
  ativo TEXT NOT NULL,
  action TEXT NOT NULL,
  confidence REAL,
  risk_approved INTEGER NOT NULL,
  risk_veto_reason TEXT,
  agents_json TEXT,
  reasoning TEXT
);

CREATE TABLE IF NOT EXISTS trade_executions (
  execution_id TEXT PRIMARY KEY,
  opportunity_id TEXT NOT NULL REFERENCES trade_opportunities(opportunity_id),
  decision_id TEXT REFERENCES trade_decisions(decision_id),
  timestamp TEXT NOT NULL,
  ativo TEXT NOT NULL,
  environment TEXT NOT NULL CHECK (environment IN ('SIMULATION', 'REPLAY')),
  side TEXT NOT NULL,
  contracts INTEGER NOT NULL,
  entry_price REAL NOT NULL,
  slippage_pts REAL DEFAULT 0,
  cost_brl REAL DEFAULT 0,
  status TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS trade_outcomes (
  outcome_id TEXT PRIMARY KEY,
  opportunity_id TEXT NOT NULL REFERENCES trade_opportunities(opportunity_id),
  execution_id TEXT REFERENCES trade_executions(execution_id),
  closed_at TEXT NOT NULL,
  ativo TEXT NOT NULL,
  exit_price REAL,
  gross_points REAL,
  gross_pnl_brl REAL,
  costs_brl REAL,
  slippage_pts REAL,
  net_pnl_brl REAL,
  mae_pts REAL,
  mfe_pts REAL,
  giveback_pts REAL,
  duration_sec REAL,
  outcome_class TEXT,
  exit_reason TEXT
);

CREATE TABLE IF NOT EXISTS trade_evaluations (
  evaluation_id TEXT PRIMARY KEY,
  opportunity_id TEXT NOT NULL REFERENCES trade_opportunities(opportunity_id),
  evaluated_at TEXT NOT NULL,
  decision_quality TEXT NOT NULL,
  execution_quality TEXT NOT NULL,
  financial_result TEXT NOT NULL,
  error_tags_json TEXT,
  win_tags_json TEXT,
  summary TEXT
);

CREATE TABLE IF NOT EXISTS counterfactuals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  opportunity_id TEXT NOT NULL REFERENCES trade_opportunities(opportunity_id),
  evaluated_at TEXT NOT NULL,
  scenario TEXT NOT NULL,
  simulated_entry REAL,
  simulated_exit REAL,
  net_points REAL,
  net_brl REAL,
  better_than_actual INTEGER DEFAULT 0,
  details_json TEXT
);

CREATE TABLE IF NOT EXISTS experience_memory (
  memory_id TEXT PRIMARY KEY,
  opportunity_id TEXT REFERENCES trade_opportunities(opportunity_id),
  timestamp TEXT NOT NULL,
  ativo TEXT NOT NULL,
  setup TEXT,
  regime TEXT,
  hour_brt INTEGER,
  vwap_dist_pts REAL,
  ema_spread_pts REAL,
  atr REAL,
  rsi REAL,
  adx REAL,
  volume REAL,
  cum_delta REAL,
  aggression_buy_pct REAL,
  book_imbalance_pct REAL,
  absorption_side TEXT,
  sr_dist_pts REAL,
  outcome_net_pts REAL,
  outcome_class TEXT,
  lesson_summary TEXT
);

CREATE TABLE IF NOT EXISTS training_datasets (
  dataset_id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  ativo TEXT NOT NULL,
  row_count INTEGER NOT NULL,
  train_rows INTEGER,
  val_rows INTEGER,
  test_rows INTEGER,
  date_from TEXT,
  date_to TEXT,
  checksum TEXT,
  path TEXT
);

CREATE TABLE IF NOT EXISTS model_registry (
  model_id TEXT PRIMARY KEY,
  model_name TEXT NOT NULL,
  ativo TEXT NOT NULL,
  algorithm TEXT NOT NULL,
  version TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('CHAMPION', 'CHALLENGER', 'ARCHIVED', 'ROLLED_BACK')),
  dataset_id TEXT REFERENCES training_datasets(dataset_id),
  artifact_path TEXT,
  created_at TEXT NOT NULL,
  promoted_at TEXT,
  metadata_json TEXT
);

CREATE TABLE IF NOT EXISTS model_metrics (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  model_id TEXT NOT NULL REFERENCES model_registry(model_id),
  evaluated_at TEXT NOT NULL,
  split TEXT NOT NULL,
  accuracy REAL,
  auc REAL,
  brier_score REAL,
  profit_factor REAL,
  expectancy_pts REAL,
  max_drawdown_pts REAL,
  win_rate_pct REAL,
  metrics_json TEXT
);

CREATE TABLE IF NOT EXISTS daily_learning_runs (
  run_id TEXT PRIMARY KEY,
  run_date TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  status TEXT NOT NULL,
  experiences_closed INTEGER DEFAULT 0,
  models_trained INTEGER DEFAULT 0,
  challenger_promoted INTEGER DEFAULT 0,
  report_json TEXT
);

CREATE TABLE IF NOT EXISTS agent_reports (
  report_id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  report_type TEXT NOT NULL,
  ativo TEXT,
  summary TEXT,
  payload_json TEXT
);

CREATE TABLE IF NOT EXISTS model_predictions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  opportunity_id TEXT REFERENCES trade_opportunities(opportunity_id),
  model_id TEXT REFERENCES model_registry(model_id),
  role TEXT NOT NULL,
  timestamp TEXT NOT NULL,
  ativo TEXT NOT NULL,
  predicted_action TEXT NOT NULL,
  prob_target REAL,
  prob_stop REAL,
  expected_value REAL,
  payload_json TEXT
);

CREATE TABLE IF NOT EXISTS risk_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  timestamp TEXT NOT NULL,
  ativo TEXT,
  event_type TEXT NOT NULL,
  severity TEXT NOT NULL,
  blocked INTEGER DEFAULT 1,
  reason TEXT,
  payload_json TEXT
);

CREATE TABLE IF NOT EXISTS trailing_stop_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  timestamp TEXT NOT NULL,
  opportunity_id TEXT,
  ativo TEXT NOT NULL,
  side TEXT NOT NULL,
  phase TEXT NOT NULL,
  old_stop REAL,
  new_stop REAL,
  current_price REAL,
  r_multiple REAL,
  reason TEXT,
  payload_json TEXT
);

-- Índices para consultas rápidas
CREATE INDEX IF NOT EXISTS idx_opp_ativo_ts ON trade_opportunities(ativo, timestamp);
CREATE INDEX IF NOT EXISTS idx_mem_lookup ON experience_memory(ativo, setup, regime, hour_brt);
CREATE INDEX IF NOT EXISTS idx_pred_model ON model_predictions(model_id, timestamp);
CREATE INDEX IF NOT EXISTS idx_risk_ts ON risk_events(timestamp);
CREATE INDEX IF NOT EXISTS idx_ts_events ON trailing_stop_events(opportunity_id, timestamp);

-- Triggers de imutabilidade dos registros originais (resultados posteriores ficam em trade_outcomes/trade_evaluations)
CREATE TRIGGER IF NOT EXISTS trg_immutable_trade_opportunities_upd
BEFORE UPDATE ON trade_opportunities
BEGIN
  SELECT RAISE(ABORT, 'IMMUTABLE_RECORD: trade_opportunities não pode ser alterado após registro.');
END;

CREATE TRIGGER IF NOT EXISTS trg_immutable_trade_opportunities_del
BEFORE DELETE ON trade_opportunities
BEGIN
  SELECT RAISE(ABORT, 'IMMUTABLE_RECORD: trade_opportunities não pode ser excluído.');
END;
`;

class ExperienceDatabase {
  constructor(dbPath = DEFAULT_DB_PATH) {
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.migrate();
  }

  migrate() {
    this.db.exec(MIGRATION_V1_SQL);
    const row = this.db.prepare('SELECT version FROM schema_migrations WHERE version = ?').get(SCHEMA_VERSION);
    if (!row) {
      this.db.prepare('INSERT INTO schema_migrations (version, applied_at, description) VALUES (?, ?, ?)').run(
        SCHEMA_VERSION,
        new Date().toISOString(),
        'Initial trader_agent_learning schema (19 tables + immutability triggers)'
      );
    }
  }

  listTables() {
    return this.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(r => r.name);
  }

  recordOpportunity(opp) {
    const stmt = this.db.prepare(`
      INSERT INTO trade_opportunities (
        opportunity_id, timestamp, ativo, contract, timeframes_json, setup, regime, decision,
        prob_target_first, prob_stop_first, prob_timeout, expected_value_net,
        planned_entry, planned_stop, planned_target, model_name, model_version,
        indicators_json, orderflow_json, book_json, market_conditions_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      opp.opportunityId,
      opp.timestamp || new Date().toISOString(),
      opp.ativo,
      opp.contract || null,
      JSON.stringify(opp.timeframes || ['5M', '15M']),
      opp.setup || 'NONE',
      opp.regime || 'INDEFINIDO',
      opp.decision || 'WAIT',
      opp.probTargetFirst ?? null,
      opp.probStopFirst ?? null,
      opp.probTimeout ?? null,
      opp.expectedValueNet ?? null,
      opp.plannedEntry ?? null,
      opp.plannedStop ?? null,
      opp.plannedTarget ?? null,
      opp.modelName || 'HYBRID',
      opp.modelVersion || '1.0',
      JSON.stringify(opp.indicators || {}),
      JSON.stringify(opp.orderflow || {}),
      JSON.stringify(opp.book || {}),
      JSON.stringify(opp.marketConditions || {})
    );
    return opp.opportunityId;
  }

  recordDecision(dec) {
    this.db.prepare(`
      INSERT INTO trade_decisions (decision_id, opportunity_id, timestamp, ativo, action, confidence, risk_approved, risk_veto_reason, agents_json, reasoning)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      dec.decisionId, dec.opportunityId, dec.timestamp || new Date().toISOString(), dec.ativo,
      dec.action, dec.confidence ?? 0, dec.riskApproved ? 1 : 0, dec.riskVetoReason || null,
      JSON.stringify(dec.agents || {}), dec.reasoning || ''
    );
  }

  recordExecution(ex) {
    this.db.prepare(`
      INSERT INTO trade_executions (execution_id, opportunity_id, decision_id, timestamp, ativo, environment, side, contracts, entry_price, slippage_pts, cost_brl, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      ex.executionId, ex.opportunityId, ex.decisionId || null, ex.timestamp || new Date().toISOString(),
      ex.ativo, ex.environment || 'SIMULATION', ex.side, ex.contracts || 1, ex.entryPrice,
      ex.slippagePts || 0, ex.costBRL || 0, ex.status || 'FILLED_SIMULATED'
    );
  }

  recordOutcome(out) {
    this.db.prepare(`
      INSERT INTO trade_outcomes (outcome_id, opportunity_id, execution_id, closed_at, ativo, exit_price, gross_points, gross_pnl_brl, costs_brl, slippage_pts, net_pnl_brl, mae_pts, mfe_pts, giveback_pts, duration_sec, outcome_class, exit_reason)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      out.outcomeId, out.opportunityId, out.executionId || null, out.closedAt || new Date().toISOString(),
      out.ativo, out.exitPrice ?? null, out.grossPoints ?? 0, out.grossPnlBRL ?? 0, out.costsBRL ?? 0,
      out.slippagePts ?? 0, out.netPnlBRL ?? 0, out.maePts ?? 0, out.mfePts ?? 0, out.givebackPts ?? 0,
      out.durationSec ?? 0, out.outcomeClass || 'NEUTRO', out.exitReason || ''
    );
  }

  recordEvaluation(ev) {
    this.db.prepare(`
      INSERT INTO trade_evaluations (evaluation_id, opportunity_id, evaluated_at, decision_quality, execution_quality, financial_result, error_tags_json, win_tags_json, summary)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      ev.evaluationId, ev.opportunityId, ev.evaluatedAt || new Date().toISOString(),
      ev.decisionQuality, ev.executionQuality, ev.financialResult,
      JSON.stringify(ev.errorTags || []), JSON.stringify(ev.winTags || []), ev.summary || ''
    );
  }

  recordCounterfactual(cf) {
    this.db.prepare(`
      INSERT INTO counterfactuals (opportunity_id, evaluated_at, scenario, simulated_entry, simulated_exit, net_points, net_brl, better_than_actual, details_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      cf.opportunityId, cf.evaluatedAt || new Date().toISOString(), cf.scenario,
      cf.simulatedEntry ?? null, cf.simulatedExit ?? null, cf.netPoints ?? 0, cf.netBRL ?? 0,
      cf.betterThanActual ? 1 : 0, JSON.stringify(cf.details || {})
    );
  }

  storeExperienceMemory(mem) {
    this.db.prepare(`
      INSERT OR REPLACE INTO experience_memory (
        memory_id, opportunity_id, timestamp, ativo, setup, regime, hour_brt,
        vwap_dist_pts, ema_spread_pts, atr, rsi, adx, volume, cum_delta,
        aggression_buy_pct, book_imbalance_pct, absorption_side, sr_dist_pts,
        outcome_net_pts, outcome_class, lesson_summary
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      mem.memoryId, mem.opportunityId || null, mem.timestamp || new Date().toISOString(),
      mem.ativo, mem.setup || 'NONE', mem.regime || 'INDEFINIDO', mem.hourBrt ?? 10,
      mem.vwapDistPts ?? 0, mem.emaSpreadPts ?? 0, mem.atr ?? 0, mem.rsi ?? 50, mem.adx ?? 20,
      mem.volume ?? 0, mem.cumDelta ?? 0, mem.aggressionBuyPct ?? 50, mem.bookImbalancePct ?? 50,
      mem.absorptionSide || 'NONE', mem.srDistPts ?? 0, mem.outcomeNetPts ?? 0,
      mem.outcomeClass || 'NEUTRO', mem.lessonSummary || ''
    );
  }

  /**
   * Recupera experiências semelhantes (Experience Memory) por distância ponderada de contexto
   */
  querySimilarExperiences(query, limit = 10) {
    const rows = this.db.prepare(`
      SELECT * FROM experience_memory
      WHERE ativo = ?
      ORDER BY timestamp DESC
      LIMIT 300
    `).all(query.ativo || 'WDO');

    const scored = rows.map(r => {
      let dist = 0;
      if (query.setup && r.setup !== query.setup) dist += 2.0;
      if (query.regime && r.regime !== query.regime) dist += 1.5;
      if (query.hourBrt != null) dist += Math.min(2, Math.abs((r.hour_brt || 10) - query.hourBrt) / 3);
      if (query.vwapDistPts != null) dist += Math.min(2, Math.abs((r.vwap_dist_pts || 0) - query.vwapDistPts) / (query.ativo === 'WIN' ? 150 : 5));
      if (query.rsi != null) dist += Math.min(1.5, Math.abs((r.rsi || 50) - query.rsi) / 25);
      if (query.adx != null) dist += Math.min(1.5, Math.abs((r.adx || 20) - query.adx) / 15);
      if (query.aggressionBuyPct != null) dist += Math.min(1.5, Math.abs((r.aggression_buy_pct || 50) - query.aggressionBuyPct) / 20);
      if (query.bookImbalancePct != null) dist += Math.min(1.5, Math.abs((r.book_imbalance_pct || 50) - query.bookImbalancePct) / 20);
      const similarity = Number((1 / (1 + dist)).toFixed(3));
      return { ...r, similarity };
    });

    scored.sort((a, b) => b.similarity - a.similarity);
    const top = scored.slice(0, limit);
    const wins = top.filter(x => Number(x.outcome_net_pts) > 0).length;
    const avgPts = top.length ? Number((top.reduce((s, x) => s + Number(x.outcome_net_pts || 0), 0) / top.length).toFixed(2)) : 0;
    return {
      matches: top,
      sampleSize: top.length,
      historicalWinRatePct: top.length ? Number(((wins / top.length) * 100).toFixed(1)) : 0,
      avgNetPts: avgPts
    };
  }

  recordRiskEvent(ev) {
    this.db.prepare(`
      INSERT INTO risk_events (timestamp, ativo, event_type, severity, blocked, reason, payload_json)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      ev.timestamp || new Date().toISOString(), ev.ativo || null, ev.eventType,
      ev.severity || 'WARNING', ev.blocked ? 1 : 0, ev.reason || '', JSON.stringify(ev.payload || {})
    );
  }

  recordTrailingStopEvent(ev) {
    this.db.prepare(`
      INSERT INTO trailing_stop_events (timestamp, opportunity_id, ativo, side, phase, old_stop, new_stop, current_price, r_multiple, reason, payload_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      ev.timestamp || new Date().toISOString(), ev.opportunityId || null, ev.ativo, ev.side,
      ev.phase, ev.oldStop, ev.newStop, ev.currentPrice, ev.rMultiple ?? 0, ev.reason || '',
      JSON.stringify(ev.payload || {})
    );
  }

  backupDatabase() {
    if (this.dbPath === ':memory:' || !fs.existsSync(this.dbPath)) {
      return { ok: false, reason: 'In-memory DB não requer backup em disco.' };
    }
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dst = path.join(BACKUP_DIR, `trader_agent_learning_${stamp}.db`);
    fs.copyFileSync(this.dbPath, dst);
    return { ok: true, backupPath: dst };
  }

  getSummary() {
    const count = (tbl) => this.db.prepare(`SELECT COUNT(*) AS c FROM ${tbl}`).get().c;
    return {
      dbPath: this.dbPath,
      schemaVersion: SCHEMA_VERSION,
      tablesCount: this.listTables().length,
      counts: {
        opportunities: count('trade_opportunities'),
        decisions: count('trade_decisions'),
        executions: count('trade_executions'),
        outcomes: count('trade_outcomes'),
        evaluations: count('trade_evaluations'),
        counterfactuals: count('counterfactuals'),
        experienceMemory: count('experience_memory'),
        models: count('model_registry'),
        riskEvents: count('risk_events'),
        trailingStopEvents: count('trailing_stop_events')
      }
    };
  }

  close() {
    try { this.db.close(); } catch (_) {}
  }
}

module.exports = { ExperienceDatabase, DEFAULT_DB_PATH };
