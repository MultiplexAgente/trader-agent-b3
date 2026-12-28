# Trader Agent B3 — Evolução Master (Simulador Exclusivo)

## 1. Restrição Absoluta: SOMENTE SIMULADOR
- `core/environment-manager.js`: `VALID_ENVIRONMENTS = ['SIMULATION']`; rejeita qualquer tentativa de ativar `REAL` ou `LIVE`.
- `core/execution-router.js`: `simulationOnlyMode = true`, `accountAgnosticExecution = false`; falha em modo seguro se a plataforma não for reconhecida positivamente como `SIMULATION`.
- `scripts/win32-worker.ps1`: atalhos `ALT+C` e `ALT+V` permanentemente bloqueados (`SHORTCUT_BLOCKED_SIMULATION_ONLY`).
- `core/market-data-providers.js`: apenas `SimulatedExecutionProvider` e `ReplayExecutionProvider`; `LiveProfitDLLProvider.sendRealOrder()` lança `REAL_ROUTING_PERMANENTLY_BLOCKED`.
- `public/index.html`: badge explícito **`SIMULADOR ATIVO`** na barra superior.

## 2. Arquitetura de Dados e ProfitDLL (`core/market-data-providers.js`)
- Fluxo orientado a eventos: `ProfitDLL -> CallbackEventQueue -> EventProcessor -> CandleBuilder -> ExperienceDatabase`.
- Validações obrigatórias: contrato vencido, dados atrasados (`STALE_DATA`), eventos duplicados (`DUPLICATE_EVENT`), sequência fora de ordem (`OUT_OF_SEQUENCE`), timestamp inválido/futuro e rejeição de JSON histórico em modo ao vivo.
- Dependência externa documentada: requer `ProfitDLL64.dll` (SDK Nelogica Win64) e credenciais (`PROFIT_DLL_ACTIVATION_KEY`, `PROFIT_DLL_USER`, `PROFIT_DLL_PASSWORD`) no `.env`. Quando ausentes, reporta `PROFITDLL_DLL_MISSING` / `PROFITDLL_CREDENTIALS_MISSING` sem simular conexão.

## 3. Banco Central de Experiências (`core/experience-database.js` & `db/migrations/001_trader_agent_learning_pg.sql`)
- Banco SQLite nativo (`node:sqlite`, `data/trader_agent_learning.db`) com **19 tabelas obrigatórias**, triggers de imutabilidade em `trade_opportunities`, índices, busca de similaridade (`querySimilarExperiences`) e backup automático (`data/backups/`).
- Migration PostgreSQL + TimescaleDB + `pgvector` pronta em `db/migrations/001_trader_agent_learning_pg.sql`.

## 4. Adaptive Risk & Exit Engine (`core/adaptive-risk-exit-engine.js` & `config/adaptive-risk-config.json`)
- **Stop Loss estrutural adaptativo**: `STOP = fundo - 0.15 * ATR` (compra) / `topo + 0.15 * ATR` (venda), rejeitando entradas acima do limite de risco.
- **Trailing Stop em 3 Fases**:
  - Fase 1 (`0R .. <1R`): preserva stop estrutural.
  - Fase 2 (`>=1R .. <1.5R`): break-even + custos e slippage estimados.
  - Fase 3 (`>=1.5R`): `TS = MAX(TS_ant, HWM - k * ATR)` (compra) / `MIN(TS_ant, LWM + k * ATR)` (venda), com `k ∈ [1.0, 1.5]` ajustado pelo `OrderFlowTrailingController`.
- **Invariante monotônica**: o stop nunca recua para aumentar risco; colisão Stop + Alvo no mesmo candle aplica regra conservadora (Stop).

## 5. Inteligência Híbrida (Supervised ML + PPO RL + Regime + Order Flow + Trade Evaluator)
- **Supervised Learning** (`ml/train_supervised_models.py`): LightGBM, XGBoost, CatBoost e Logistic Regression treinados cronologicamente (70/30) para os 8 classificadores independentes de WIN e WDO (`ENTRY`, `SETUP`, `EXIT`, `REGIME`).
- **Reinforcement Learning** (`ml/train_ppo_agent.py`): ambiente `Gymnasium` (`B3TradingEnv`) + `PPO` (`Stable-Baselines3`) com ações `WAIT/BUY/SELL/HOLD/CLOSE`, custos B3, slippage e penalidade de drawdown/violação. Nunca envia ordens diretamente.
- **Trade Evaluator AI + Counterfactuals** (`core/trade-evaluator-ai.js`): separa qualidade da decisão, execução e resultado financeiro; simula 6 cenários contrafactuais realistas.
- **Market Regime AI** (`core/market-regime-ai.js`), **Order Flow AI & Entry Timing AI** (`core/order-flow-ai.js`), **Model Registry Champion/Challenger** (`core/model-registry-champion.js`) e **Daily Learning Pipeline** (`core/daily-learning-pipeline.js`).

## 6. Como Executar e Testar
```powershell
# 1. Rodar suite de 24 testes obrigatórios + 6 testes do validador
node scripts/test-master-evolution.js
node scripts/test-candle-signal-validator.js

# 2. Rodar treinamento completo (Supervised ML + PPO RL + Experimentos Stop/Alvo + Backup DB)
node -e "const { DailyLearningPipeline } = require('./core/daily-learning-pipeline'); const p = new DailyLearningPipeline(); console.log(JSON.stringify(p.runPostMarket({ runPythonMl: true }), null, 2)); p.db.close();"

# 3. Subir servidor em modo SIMULADOR exclusivo
node server.js
# Painel: http://localhost:3333 | Status Híbrido: http://localhost:3333/api/hybrid-status
```
