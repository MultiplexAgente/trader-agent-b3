-- Migration 001: trader_agent_learning (PostgreSQL + TimescaleDB + pgvector)
-- Executar quando PostgreSQL/TimescaleDB estiver provisionado no ambiente.

CREATE EXTENSION IF NOT EXISTS timescaledb;
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  description TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS market_snapshots (
  id BIGSERIAL,
  timestamp TIMESTAMPTZ NOT NULL,
  ativo VARCHAR(10) NOT NULL,
  contract VARCHAR(16),
  timeframe VARCHAR(10) NOT NULL,
  open DOUBLE PRECISION, high DOUBLE PRECISION, low DOUBLE PRECISION, close DOUBLE PRECISION,
  volume DOUBLE PRECISION,
  source VARCHAR(32) NOT NULL,
  quality_score DOUBLE PRECISION DEFAULT 1.0,
  PRIMARY KEY (id, timestamp)
);
SELECT create_hypertable('market_snapshots', 'timestamp', if_not_exists => TRUE);

CREATE TABLE IF NOT EXISTS indicator_snapshots (
  id BIGSERIAL PRIMARY KEY,
  timestamp TIMESTAMPTZ NOT NULL,
  ativo VARCHAR(10) NOT NULL,
  vwap_daily DOUBLE PRECISION, vwap_session DOUBLE PRECISION,
  ema9 DOUBLE PRECISION, ema21 DOUBLE PRECISION, ema200 DOUBLE PRECISION,
  atr DOUBLE PRECISION, atr_upper DOUBLE PRECISION, atr_lower DOUBLE PRECISION,
  rsi DOUBLE PRECISION, stoch_rsi DOUBLE PRECISION,
  adx DOUBLE PRECISION, di_plus DOUBLE PRECISION, di_minus DOUBLE PRECISION,
  poc DOUBLE PRECISION, vah DOUBLE PRECISION, val DOUBLE PRECISION,
  payload_json JSONB
);

CREATE TABLE IF NOT EXISTS orderflow_snapshots (
  id BIGSERIAL PRIMARY KEY,
  timestamp TIMESTAMPTZ NOT NULL,
  ativo VARCHAR(10) NOT NULL,
  cumulative_delta DOUBLE PRECISION,
  candle_delta DOUBLE PRECISION,
  aggression_buy_pct DOUBLE PRECISION,
  book_imbalance_pct DOUBLE PRECISION,
  bid_l1_l3 DOUBLE PRECISION, ask_l1_l3 DOUBLE PRECISION,
  absorption_side VARCHAR(12),
  financial_volume DOUBLE PRECISION,
  payload_json JSONB
);

CREATE TABLE IF NOT EXISTS market_regimes (
  id BIGSERIAL PRIMARY KEY,
  timestamp TIMESTAMPTZ NOT NULL,
  ativo VARCHAR(10) NOT NULL,
  regime VARCHAR(32) NOT NULL,
  volatility_state VARCHAR(24),
  confidence DOUBLE PRECISION,
  features_json JSONB
);

CREATE TABLE IF NOT EXISTS trade_opportunities (
  opportunity_id VARCHAR(80) PRIMARY KEY,
  timestamp TIMESTAMPTZ NOT NULL,
  ativo VARCHAR(10) NOT NULL,
  contract VARCHAR(16),
  timeframes_json JSONB,
  setup VARCHAR(48),
  regime VARCHAR(32),
  decision VARCHAR(16) NOT NULL,
  prob_target_first DOUBLE PRECISION,
  prob_stop_first DOUBLE PRECISION,
  prob_timeout DOUBLE PRECISION,
  expected_value_net DOUBLE PRECISION,
  planned_entry DOUBLE PRECISION,
  planned_stop DOUBLE PRECISION,
  planned_target DOUBLE PRECISION,
  model_name VARCHAR(64),
  model_version VARCHAR(32),
  indicators_json JSONB,
  orderflow_json JSONB,
  book_json JSONB,
  market_conditions_json JSONB
);

CREATE TABLE IF NOT EXISTS trade_decisions (
  decision_id VARCHAR(80) PRIMARY KEY,
  opportunity_id VARCHAR(80) NOT NULL REFERENCES trade_opportunities(opportunity_id),
  timestamp TIMESTAMPTZ NOT NULL,
  ativo VARCHAR(10) NOT NULL,
  action VARCHAR(16) NOT NULL,
  confidence DOUBLE PRECISION,
  risk_approved BOOLEAN NOT NULL,
  risk_veto_reason TEXT,
  agents_json JSONB,
  reasoning TEXT
);

CREATE TABLE IF NOT EXISTS trade_executions (
  execution_id VARCHAR(80) PRIMARY KEY,
  opportunity_id VARCHAR(80) NOT NULL REFERENCES trade_opportunities(opportunity_id),
  decision_id VARCHAR(80) REFERENCES trade_decisions(decision_id),
  timestamp TIMESTAMPTZ NOT NULL,
  ativo VARCHAR(10) NOT NULL,
  environment VARCHAR(16) NOT NULL CHECK (environment IN ('SIMULATION', 'REPLAY')),
  side VARCHAR(8) NOT NULL,
  contracts INTEGER NOT NULL,
  entry_price DOUBLE PRECISION NOT NULL,
  slippage_pts DOUBLE PRECISION DEFAULT 0,
  cost_brl DOUBLE PRECISION DEFAULT 0,
  status VARCHAR(32) NOT NULL
);

CREATE TABLE IF NOT EXISTS trade_outcomes (
  outcome_id VARCHAR(80) PRIMARY KEY,
  opportunity_id VARCHAR(80) NOT NULL REFERENCES trade_opportunities(opportunity_id),
  execution_id VARCHAR(80) REFERENCES trade_executions(execution_id),
  closed_at TIMESTAMPTZ NOT NULL,
  ativo VARCHAR(10) NOT NULL,
  exit_price DOUBLE PRECISION,
  gross_points DOUBLE PRECISION,
  gross_pnl_brl DOUBLE PRECISION,
  costs_brl DOUBLE PRECISION,
  slippage_pts DOUBLE PRECISION,
  net_pnl_brl DOUBLE PRECISION,
  mae_pts DOUBLE PRECISION,
  mfe_pts DOUBLE PRECISION,
  giveback_pts DOUBLE PRECISION,
  duration_sec DOUBLE PRECISION,
  outcome_class VARCHAR(32),
  exit_reason TEXT
);

CREATE TABLE IF NOT EXISTS trade_evaluations (
  evaluation_id VARCHAR(80) PRIMARY KEY,
  opportunity_id VARCHAR(80) NOT NULL REFERENCES trade_opportunities(opportunity_id),
  evaluated_at TIMESTAMPTZ NOT NULL,
  decision_quality VARCHAR(24) NOT NULL,
  execution_quality VARCHAR(24) NOT NULL,
  financial_result VARCHAR(24) NOT NULL,
  error_tags_json JSONB,
  win_tags_json JSONB,
  summary TEXT
);

CREATE TABLE IF NOT EXISTS counterfactuals (
  id BIGSERIAL PRIMARY KEY,
  opportunity_id VARCHAR(80) NOT NULL REFERENCES trade_opportunities(opportunity_id),
  evaluated_at TIMESTAMPTZ NOT NULL,
  scenario VARCHAR(32) NOT NULL,
  simulated_entry DOUBLE PRECISION,
  simulated_exit DOUBLE PRECISION,
  net_points DOUBLE PRECISION,
  net_brl DOUBLE PRECISION,
  better_than_actual BOOLEAN DEFAULT FALSE,
  details_json JSONB
);

CREATE TABLE IF NOT EXISTS experience_memory (
  memory_id VARCHAR(80) PRIMARY KEY,
  opportunity_id VARCHAR(80) REFERENCES trade_opportunities(opportunity_id),
  timestamp TIMESTAMPTZ NOT NULL,
  ativo VARCHAR(10) NOT NULL,
  setup VARCHAR(48),
  regime VARCHAR(32),
  hour_brt SMALLINT,
  feature_embedding VECTOR(12),
  outcome_net_pts DOUBLE PRECISION,
  outcome_class VARCHAR(32),
  lesson_summary TEXT
);

CREATE TABLE IF NOT EXISTS training_datasets (
  dataset_id VARCHAR(80) PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL,
  ativo VARCHAR(10) NOT NULL,
  row_count INTEGER NOT NULL,
  train_rows INTEGER, val_rows INTEGER, test_rows INTEGER,
  date_from TIMESTAMPTZ, date_to TIMESTAMPTZ,
  checksum VARCHAR(64), path TEXT
);

CREATE TABLE IF NOT EXISTS model_registry (
  model_id VARCHAR(80) PRIMARY KEY,
  model_name VARCHAR(64) NOT NULL,
  ativo VARCHAR(10) NOT NULL,
  algorithm VARCHAR(32) NOT NULL,
  version VARCHAR(32) NOT NULL,
  role VARCHAR(24) NOT NULL CHECK (role IN ('CHAMPION', 'CHALLENGER', 'ARCHIVED', 'ROLLED_BACK')),
  dataset_id VARCHAR(80) REFERENCES training_datasets(dataset_id),
  artifact_path TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  promoted_at TIMESTAMPTZ,
  metadata_json JSONB
);

CREATE TABLE IF NOT EXISTS model_metrics (
  id BIGSERIAL PRIMARY KEY,
  model_id VARCHAR(80) NOT NULL REFERENCES model_registry(model_id),
  evaluated_at TIMESTAMPTZ NOT NULL,
  split VARCHAR(24) NOT NULL,
  accuracy DOUBLE PRECISION, auc DOUBLE PRECISION, brier_score DOUBLE PRECISION,
  profit_factor DOUBLE PRECISION, expectancy_pts DOUBLE PRECISION,
  max_drawdown_pts DOUBLE PRECISION, win_rate_pct DOUBLE PRECISION,
  metrics_json JSONB
);

CREATE TABLE IF NOT EXISTS daily_learning_runs (
  run_id VARCHAR(80) PRIMARY KEY,
  run_date DATE NOT NULL,
  started_at TIMESTAMPTZ NOT NULL,
  finished_at TIMESTAMPTZ,
  status VARCHAR(24) NOT NULL,
  experiences_closed INTEGER DEFAULT 0,
  models_trained INTEGER DEFAULT 0,
  challenger_promoted BOOLEAN DEFAULT FALSE,
  report_json JSONB
);

CREATE TABLE IF NOT EXISTS agent_reports (
  report_id VARCHAR(80) PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL,
  report_type VARCHAR(32) NOT NULL,
  ativo VARCHAR(10),
  summary TEXT,
  payload_json JSONB
);

CREATE TABLE IF NOT EXISTS model_predictions (
  id BIGSERIAL PRIMARY KEY,
  opportunity_id VARCHAR(80) REFERENCES trade_opportunities(opportunity_id),
  model_id VARCHAR(80) REFERENCES model_registry(model_id),
  role VARCHAR(24) NOT NULL,
  timestamp TIMESTAMPTZ NOT NULL,
  ativo VARCHAR(10) NOT NULL,
  predicted_action VARCHAR(16) NOT NULL,
  prob_target DOUBLE PRECISION, prob_stop DOUBLE PRECISION, expected_value DOUBLE PRECISION,
  payload_json JSONB
);

CREATE TABLE IF NOT EXISTS risk_events (
  id BIGSERIAL PRIMARY KEY,
  timestamp TIMESTAMPTZ NOT NULL,
  ativo VARCHAR(10),
  event_type VARCHAR(48) NOT NULL,
  severity VARCHAR(16) NOT NULL,
  blocked BOOLEAN DEFAULT TRUE,
  reason TEXT,
  payload_json JSONB
);

CREATE TABLE IF NOT EXISTS trailing_stop_events (
  id BIGSERIAL PRIMARY KEY,
  timestamp TIMESTAMPTZ NOT NULL,
  opportunity_id VARCHAR(80),
  ativo VARCHAR(10) NOT NULL,
  side VARCHAR(8) NOT NULL,
  phase VARCHAR(24) NOT NULL,
  old_stop DOUBLE PRECISION, new_stop DOUBLE PRECISION,
  current_price DOUBLE PRECISION, r_multiple DOUBLE PRECISION,
  reason TEXT, payload_json JSONB
);
