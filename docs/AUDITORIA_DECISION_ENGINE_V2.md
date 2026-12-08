# Auditoria Inicial & Arquitetura — Decision Engine V2 (WIN 5M / 30M)

## 1. Mapeamento Real do Repositório
Todos os módulos previstos existem em `core/`:
- `core/decision-engine.js`: motor atual (`evaluateLiveSetup`, `evaluateDecision`).
- `core/engine.js`: orquestrador principal do ciclo ao vivo (`2500ms`), chama `decisionEngine.evaluateLiveSetup(...)`.
- `core/live-market-feed.js`: consolida OCR do ProfitPro (`platformIndicators`: `vwap`, `vwapDaily`, `vwapMonthly`, `vwapSession`, `vwapAnchored`, `vwapBands`, `ema9`, `ema21`, `ema200`, `atrUpper`, `atrLower`, `stochRsi`, `cumulativeDelta`, `financialVolume`, `domStructure`).
- `core/market-perception-engine.js`: percepção de microestrutura (spread, absorção, agressão).
- `core/agent-learning-memory.js`: memória pós-stop (`VETO_APRENDIZADO_POS_STOP`) e política RL (`evaluateRlAction`).
- `core/probability-filter-manager.js`: calibração OOS e limiar configurável (`55%` atual).
- `core/prospective-replay-runner.js`: replay prospectivo 5X sem look-ahead bias.
- `core/safety-watchdog.js`, `core/infrastructure-resilience.js`, `core/win32-bridge.js`: segurança, circuit breaker e execução nativa.

## 2. Problemas Identificados no Motor Atual (V1)
1. **Acoplamento de vetos em cadeia linear sem estágios formais**: `evaluateLiveSetup` mistura coleta de indicadores, classificação simples de regime, score técnico e vetos em um único bloco.
2. **Ausência de Hysteresis no Regime**: alternância rápida entre `CONSOLIDACAO_LATERAL` e `TENDENCIA_*` em regiões de consolidação.
3. **Ausência de Filtro Explícito de Extensão ("Não Perseguir Preço") por ATR/VWAP/EMA21**: entradas tardias após movimento já consumido.
4. **Expectativa Matemática (`EV`) implícita**: não bloqueia explicitamente por `EV <= 0` ou `UNCALIBRATED` com margem de segurança estatística.
5. **Pesos hardcoded**: ausência de configuração externa para calibração por replay/ablation.

## 3. Arquitetura V2 (`core/decision-engine-v2.js`)
Pipeline determinística de 8 estágios:
`DATA_INTEGRITY -> MARKET_REGIME -> SETUP_DETECTION -> CONFLUENCE_SCORE -> EXTENSION_FILTER -> EXPECTANCY_FILTER -> RISK_GATE -> EXECUTION`

Controlada pela feature flag `DECISION_ENGINE_V2_ENABLED` (via `process.env.DECISION_ENGINE_V2_ENABLED` ou `config/decision-engine-v2.json`), garantindo rollback imediato para o motor V1.
