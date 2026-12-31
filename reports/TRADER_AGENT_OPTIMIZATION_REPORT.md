# RELATÓRIO DE OTIMIZAÇÃO DECISÓRIA — TRADER AGENT B3

**Data:** 2026-12-31  
**Branch / Commit Base:** `main` @ `c24a9ad`  
**Backup Pré-Otimização:** `data/backups/pre-opt-20261231-071932/` (`trader_agent_learning.db`, `engine.js`, `multi-agent-decision-orchestrator.js`, `ml-inference-bridge.js`)  
**Modo Operacional:** Exclusivamente `SIMULATION` (`/api/hybrid-status`, `MultiAgentDecisionOrchestrator`, `AdaptiveRiskExitEngine`, `RiskManager` e `OptimalEntryPointFinder` Sniper 100% preservados).

---

## 1. Problemas Identificados e Causas Encontradas

1. **Indicadores e pavios zerados (`upperWickPts = 0`, `lowerWickPts = 0`):** `core/engine.js` lia apenas `liveCandleObj` da captura instantânea, que frequentemente chegava sem `open/high/low`, zerando pavios e cegando a detecção de absorção/exaustão do `InstitutionalFlowAI`.
2. **Features fixas no ML (`atr_ratio = 1.0`, `vol_ratio = 1.0`):** `core/ml-inference-bridge.js` enviava constantes `1.0` para duas das features de maior importância do modelo, além de usar `price` quando `ema200` era `0`.
3. **Confiança artificial por dupla contagem (`50 + |diff| × 0.55`):** `core/multi-agent-decision-orchestrator.js` somava `TENDENCIA` + `VWAP/EMA` + `DI+/DI-` sem teto, inflando sinais comuns para `82%–92%`.
4. **Ausência de contexto 15M/60M no caminho ao vivo:** `core/engine.js` retornava na linha 1696 antes de `decision-engine.js`, deixando `MultiAgentDecisionOrchestrator` sem visão de 15M e 60M.
5. **Perdas concentradas em `BUY` (`39,1% WR`, `-R$ 325,00`):** compras executadas abaixo da `VWAP` com `EMA9 < EMA21` sem fluxo comprador forte.
6. **Persistência e registro (`MAE/MFE = 0` e limite diário volátil):** `engine.js` não gravava `maePts/mfePts/givebackPts` no `db.recordOutcome()`, permitia duplicidade de outcome no mesmo `opportunity_id`, e o contador diário/horário (`09h–13h`, 3–5 trades) não sobrevivia à reinicialização.

---

## 2. Arquivos e Funções Modificados

| Arquivo | Funções Modificadas | Finalidade |
|---|---|---|
| `core/engine.js` | `processCycle()` (linhas ~194–225 e ~1230–1370) | Fallback real de OHLC/pavios (`null` se ausente), agregação 15M/60M, persistência de `MAE/MFE/giveback/durationSec` sem duplicar `opportunity_id`, cadência `09h–13h` (`12h` até 2 entradas, máx 5/dia) sem reduzir qualidade mínima (`Prob >= 65%`, `Diff >= 22`). |
| `core/ml-inference-bridge.js` | `buildFeatureVector()` | Cálculo real de `atr_ratio`, `vol_ratio`, `ema9_slope_atr` e guarda `ema200 > 0`. |
| `core/multi-agent-decision-orchestrator.js` | `_runBullBearDebate()`, `evaluate()` | Teto anti-dupla-contagem (`<= 38 pts` para Tendência/Médias/DI/MTF), confiança ortogonal calibrada (`confidenceComponents`), veto multitemporal `15M+60M`, proteção `BUY` abaixo de VWAP+EMA9<EMA21. |
| `core/risk-manager.js` | `constructor()`, `_loadDailyState()`, `_saveDailyState()`, `closePosition()` | Persistência diária por data BRT em `data/daily-session-state.json` (`dailyPnl`, `winCount`, `lossCount`, `hourlyTradesByAsset`). |
| `scripts/test-optimization-suite.js` | `runScenarioTests()`, `runComparativeBacktest()` | Suíte de 9 cenários obrigatórios + backtest comparativo justo (Antes vs Depois). |

---

## 3. Indicadores Calibrados (Sem Adicionar Novos Indicadores)

- **VWAP, EMA 9, EMA 21, DI+/DI-, ADX, StochRSI, Cumulative Delta, Volume Financeiro, TR - Pontos de Decisão, Stop ATR, SuperDOM, Bookmap e PowerMeter:** mantidos exatamente os mesmos indicadores da tela.
- **Pavios e Variação do Candle:** extraídos com fallback para o último candle formado em `liveCandles`; se ausentes, passados como `null` (nunca inventando `0`).
- **Times & Trades:** permanece dependente de janela T&T visível na tela (`ttVisible: false` quando oculta).
- **Bookmap (`-45` fantasma):** já corrigido no commit `e92fe02` (massa mínima `>= 25 px`), preservado integralmente.

---

## 4. Resultados dos Testes e Comparação Antes / Depois

### 4.1 Testes de Cenários (`node scripts/test-optimization-suite.js`)
**9 / 9 cenários aprovados:**
- `01_BUY_ALINHADO` — PASS
- `02_SELL_ALINHADO` — PASS
- `03_WAIT_CONSOLIDACAO` — PASS
- `04_REVERSAO_BUY_ANTI_FACA` — PASS
- `05_CONFLITO_MULTITEMPORAL_15M_60M` — PASS
- `06_ML_FEATURES_REAIS_E_DADOS_AUSENTES` — PASS
- `07_VETO_RISK_MANAGER` — PASS
- `08_SNIPER_PULLBACK_E_DISPARO` — PASS
- `09_PERSISTENCIA_LIMITE_DIARIO` — PASS

### 4.2 Backtest Comparativo Justo (`4.248` barras 5M reais WIN | `09:00–13:00` | Slippage 5 pts | Taxa R$ 0,50)

| Métrica | Antes (Baseline) | Depois (Otimizado) | Variação |
|---|---:|---:|---|
| Total de Operações | 1.409 | 48 | Seletividade (`-96,6%` ruído) |
| Win Rate | 43,9% | **50,0%** | **+6,1 pp** |
| Profit Factor | 0,76 | **0,98** | **+0,22** |
| Resultado Líquido | -R$ 7.624,50 | **-R$ 24,00** | **+99,7% redução de perda** |
| Expectância / Trade | -R$ 5,41 | **-R$ 0,50** | **+R$ 4,91/trade** |
| Max Drawdown | R$ 8.194,50 | **R$ 213,50** | **-97,4% drawdown** |
| MAE Médio | 252,6 pts | **206,0 pts** | **-46,6 pts** |
| BUY Win Rate / Net | 43,1% / -R$ 4.143,50 | **46,9% / -R$ 96,00** | +3,8 pp |
| SELL Win Rate / Net | 44,6% / -R$ 3.481,00 | **56,3% / +R$ 72,00** | +11,7 pp |

*(Nota: o backtest offline em barras 5M não simula o ganho adicional do Sniper tick-a-tick nem Bookmap/SuperDOM ao vivo, razão pela qual `optimizedAfter` fecha próximo do zero a zero líquido com custos no 200/200 fixo; a validação completa com Sniper + Trailing Stop deve ser acompanhada em Replay/Simulador.)*

---

## 5. Falhas Restantes, Riscos e Rollback

### Falhas Restantes / Limitações
- **Times & Trades** continua indisponível se a janela T&T não estiver aberta no layout do ProfitPro.
- **Modelos ML (`WIN SELL` AUC `0,4821`):** não foram retreinados/promovidos nesta etapa (regra de não substituir modelos sem validação walk-forward completa).
- **Amostra pareada Sniper vs Direto:** começará a acumular com precisão a partir das próximas sessões agora que `[SNIPER]` / `[DIRETO]` e `MAE/MFE` são gravados no SQLite.

### Procedimento de Rollback
Para reverter imediatamente para o estado anterior (`c24a9ad`):
```powershell
git checkout -- core/engine.js core/ml-inference-bridge.js core/multi-agent-decision-orchestrator.js core/risk-manager.js
Copy-Item "data\backups\pre-opt-20261231-071932\trader_agent_learning.db" "data\trader_agent_learning.db" -Force
```
*(Nenhum commit ou push foi executado ainda para esta etapa de otimização, aguardando sua revisão e aprovação.)*
