# AUDITORIA DECISÓRIA COMPLETA — TRADER AGENT B3

**Data da Auditoria:** 2026-12-31  
**Escopo:** Investigação read-only (nenhuma estratégia, peso, threshold, banco ou modelo foi modificado nesta etapa).  
**Modo Operacional Auditado:** `SIMULATION` (ProfitPro Simulador / Replay via OCR/Win32 — `profit-persistent-worker.ps1` + `win32-bridge.js`).

---

## 1. Resumo Executivo

O **Trader Agent B3** opera atualmente em **modo `SIMULATION` com feed ao vivo do ProfitPro (`LIVE_FEED_TORO_OCR`)**, utilizando uma arquitetura multiagente centrada em `core/engine.js` e `core/multi-agent-decision-orchestrator.js`, acoplada a uma ponte Python de Machine Learning (`ml/live_predictor.py`, ensemble LightGBM + XGBoost + CatBoost) e a uma camada de timing em duas fases (`OptimalEntryPointFinder` — **Sniper**).

### Diagnóstico Principal
- **Por que está dando mais Loss do que Win na operação real/Replay:**
  1. **Base real (`trade_outcomes` no SQLite, `n = 41`):** **18W x 23L | Win Rate = 43,9%** (IC 95%: `[29,9%, 59,0%]`), **Profit Factor = 0,74**, **Resultado Líquido = -R$ 171,40** (Expectância `-R$ 4,18/trade`; Lucro médio `R$ 26,81` vs Prejuízo médio `R$ 28,43`; Max Drawdown `R$ 332,00`).
  2. **Assimetria severa BUY vs SELL:** `BUY` (`n = 23`) tem **39,1% WR**, **PF = 0,27**, **-R$ 325,00**; `SELL` (`n = 18`) tem **50,0% WR**, **PF = 1,74**, **+R$ 153,60**.
  3. **Divergência entre base antiga e operação real:** `data/trades-history.json` (`n = 79`, `79,7% WR`, `PF 10,1`, `+R$ 2.080,30`) refere-se a um **backtest/simulação offline anterior**, não à execução atual no ProfitPro.
  4. **Arquitetura bifurcada com código morto no caminho ao vivo:** em `LIVE_FEED`, `core/engine.js` executa o `MultiAgentDecisionOrchestrator` e retorna na **linha 1696** (`return;`). Os módulos `decision-engine.js`, `contextual-technical-analyzer.js`, `agent-learning-memory.js`, `shadow-mode-observer.js` e `strategy-manager.evaluateStrategies()` (linhas 1699–1790) **nunca são executados no modo ao vivo**.
  5. **Sniper não é uma estratégia separada:** é um **filtro de execução em 2 fases** (pullback ao ponto ótimo + confirmação de virada + revalidação de fluxo) acoplado ao mesmo sinal do `MultiAgentDecisionOrchestrator`. Não há amostra estatística suficiente com tag `SNIPER` isolada no SQLite para provar superioridade estatística conclusiva frente ao modo direto.

---

## 2. Arquitetura Real vs Arquitetura Planejada

### 2.1 Fluxo Real no Caminho Operacional (`LIVE_FEED` / `SIMULATION`)

```text
ProfitPro Tela (OCR/Pixel 1.3s)
  │  scripts/profit-persistent-worker.ps1 -> core/live-market-feed.js
  ▼
core/engine.js (processCycle)
  ├─► SelfHealingMonitor (sanitiza preço/indicadores/cooldown/fantasmas)
  ├─► ActivePositionExitManager (EARLY_LOSS_CUT apenas quando curPts < 0; Gain no OCO usuário)
  ├─► OptimalEntryPointFinder (SNIPER: monitora tick a tick sinal armado)
  │
  └─► Ao fechar candle (ou pulso 60s):
        ├─► PriceZonePatternEngine (Zonas S/R históricas)
        ├─► PatternLearningAI (Padrões de candle + edge aprendido)
        ├─► MlInferenceBridge -> ml/live_predictor.py (LGB+XGB+CAT)
        └─► MultiAgentDecisionOrchestrator.evaluate()
              ├─► 0. MacroIntelligenceEngine (DXY, S&P, Nasdaq, Brent, US10Y, BRL)
              ├─► 1. MarketRegimeAI (TENDENCIA_ALTA/BAIXA, REVERSAO, CHOP)
              ├─► 2. InstitutionalFlowAI (Delta, Agressão, SuperDOM)
              ├─► 3. ExperienceMemory (SQLite experience_memory)
              ├─► 3.5 PriceZonePatternEngine + PatternLearningAI + DecisionPoints
              ├─► 4. BullResearcher vs BearResearcher (Debate aditivo)
              ├─► 5. EntryTimingAI + Vetos (Macro, Padrão, SuperDOM, Bookmap, MarketLocation, ML)
              └─► 6. AdaptiveRiskExitEngine (Stop estrutural + Risco máx R$80)
                    │
                    ▼
              engine.js Gates (Janela 09-13h, Meta 1/h, Limite 5/dia, Prob>=63-68%, Diff>=18-22)
                    │
                    ├──► Arma OptimalEntryPointFinder (SNIPER 2 Fases)
                    └──► Ou Executa via StrategyManager.executeSignal() -> ExecutionRouter -> Win32Bridge (ALT+C/V/Z)
              │
              ▼
        [RETURN na linha 1696 de engine.js]
```

### 2.2 Módulos Planejados / Inativos no Caminho Ao Vivo
- **`decision-engine.js`**, **`decision-engine-v2.js`**, **`contextual-technical-analyzer.js`**, **`agent-learning-memory.js`**, **`shadow-mode-observer.js`**, **`strategy-manager.evaluateStrategies()`**: só rodam após a linha 1699 de `engine.js` (modo `REPLAY` interno antigo).
- **Tabelas SQLite com 0 linhas:** `market_snapshots`, `indicator_snapshots`, `orderflow_snapshots`, `market_regimes`, `trade_executions`, `trade_evaluations`, `counterfactuals`, `model_predictions`, `trailing_stop_events`.
- **ProfitDLL (`LiveProfitDLLProvider`):** `GET /api/hybrid-status` instancia `LiveProfitDLLProvider`, mas a execução real em simulador usa **Win32 + OCR** (`win32-bridge.js` + `profit-persistent-worker.ps1`), não a DLL paga.

---

## 3. Indicadores Recebidos vs Efetivamente Utilizados

| Indicador | Recebido? | Atualizado? | Agente consumidor | Influência na decisão | Problema |
|---|---|---|---|---|---|
| **VWAP Diária** | Sim (OCR legenda) | Sim (~1.3s, cache 120s) | `MarketRegimeAI`, `Bull/Bear`, `MarketLocationAI`, `Sniper` | Define regime, +18/+20 pts debate, âncora pullback | Pode vir `0` na troca de data/zoom até cache expirar |
| **EMA 9 / EMA 21** | Sim (OCR + fallback JS) | Sim (~1.3s, cache 60s) | `MarketRegimeAI`, `Bull/Bear`, `CandleValidator`, `Sniper` | Tendência, trava contra-tendência, âncora pullback | Fallback JS usa candles OCR recentes |
| **EMA 200** | Parcial (OCR/JS) | Lento / frequentemente `0` | `MlInferenceBridge` | Feature `dist_ema200_atr` | Quando `0`, vira `price` (`dist = 0.0`) |
| **ADX / DI+ / DI-** | Parcial (OCR) | Intermitente | `MarketRegimeAI`, `Bull/Bear`, `MlInferenceBridge` | `ADX >= 18` para tendência; `+15` pts por DI+/DI- | `diPlus/diMinus` frequentemente `0`/`null` nos registros DB |
| **IFR Estocástico** | Sim (`stochRsi` 0–1) | Sim (~1.3s) | `MarketRegimeAI` (`rsi`), `OptimalEntryPointFinder`, `ML` | Bloqueia SELL/BUY em vela explosiva (`>=0.85`/`<=0.15`) | Convertido para `rsi = stochRsi * 100` |
| **ATR / Stop ATR** | ATR calc. 14 candles; Stop ATR OCR | Sim | `MarketRegimeAI`, `Sniper`, `AdaptiveRiskExitEngine` | Normalização ML, alvo pullback | `MlInferenceBridge` fixa `atr_ratio = 1.0` |
| **Vol. Financeiro / Candle** | Sim (OCR legenda) | Sim | `MarketRegimeAI`, `MlInferenceBridge` | Validação básica (`volume >= 0`) | `MlInferenceBridge` fixa `vol_ratio = 1.0` (ignora volume real!) |
| **Volume Profile (POC/VAH/VAL)** | Só se `TVolumeAtPriceForm` aberto | Não no gráfico padrão | Quase nulo (`poc: 0` no gráfico TPO) | `engine.js` linha 1270 envia `barriers` **sem** POC/VAH/VAL | `tpoProfileStatus = APENAS_GRAFICO_SEM_TABELA_NUMERICA` |
| **TR - Pontos de Decisão** | Sim (OCR geométrico Y) | Sim | `MultiAgentOrchestrator._analyzeDecisionPoints`, `MarketLocationAI` | Detecta rompimento/rejeição/falsa ruptura vs Máx/Mín/Ajuste | Depende de legenda visível no gráfico |
| **Máx/Mín Sessão** | Sim (`liveCandles`) | Sim | `MarketLocationAI`, `engine.js` | Calcula distância até topo/fundo do dia | Em Replay, troca de data exige corte de sessão |
| **Cumulative Delta / Saldo** | Sim (OCR legenda) | Sim | `InstitutionalFlowAI` | Define `BULLISH`/`BEARISH_INSTITUTIONAL` | Pode divergir em candles sem histórico de saldo |
| **Agressão (PowerMeter)** | Sim (Pixels barras) | Sim (~1.3s) | `InstitutionalFlowAI`, `Sniper`, `ActiveExitManager` | Peso alto em fluxo e veto no disparo | Depende da janela `TPowerMetersForm` visível |
| **SuperDOM L1–L10** | Sim (OCR `10x10`) | Sim (~1.3s) | `MultiAgentOrchestrator`, `InstitutionalFlowAI`, `ActiveExit` | Veto BUY (`<=45%`), Veto SELL (`>=55%`) com prof. mínima | Lados com `Ask=0` geram `100%` artificial se não filtrados |
| **Mapa de Fluxo (Bookmap)** | Sim (Pixels) | Sim (~1.3s) | `Bull/Bear` (`±22/30`), `MultiAgentOrchestrator`, `Sniper` | Bloqueia BUY `<= -10` / SELL `>= +10` | **Bug crítico corrigido em `e92fe02`**: 1–3 px gerava `-45 BEARISH` |
| **Times & Trades / Ranking** | Não (`ttVisible: false`) | Não | Nenhum ativo | Sem influência real | Janela T&T fechada/oculta na tela |
| **Contexto 15M e 60M** | **Não** no caminho ao vivo | Não | Apenas `decision-engine.js` (código morto) | **Zero influência** no caminho ativo | Apenas 5M (e pulso 60s) roda em `LIVE_FEED` |
| **Macro (DXY/SPX/Nasdaq/Brent)** | Sim (Yahoo/Web) | Periódico (desativado em Replay) | `MacroIntelligenceEngine` | `±10/16/24` pts no debate | Desligado propositalmente em `isReplay = true` |

---

## 4. Fórmulas Matemáticas das Decisões (`core/multi-agent-decision-orchestrator.js`)

### 4.1 Score Direcional (Debate Bull vs Bear — `_runBullBearDebate`, linhas 38–160)

$$
\text{BUY\_SCORE} = \text{Macro}_{(+10/16/24)} + \text{PeerInv}_{(+14/20)} + \text{ML}_{(+12/28)} + \text{Zonas}_{(+z)} + \text{Padrão}_{(s+\Delta w)} + \text{CorCandle}_{(+25)} + \text{Bookmap}_{(+22/30)} + \text{DI}_{(+15)} + \text{Regime}_{(+25)} + \text{Médias}_{(+15/18/20)} + \text{Fluxo}_{(+25)} + \text{MuralhaBid}_{(+12)} + \text{Memória}_{(+10)}
$$

$$
\text{SELL\_SCORE} = \text{análogos vendedores com mesmos pesos}
$$

- **Candidato Direcional:** `diff = bullScore - bearScore`
  - `diff >= +20` → `BUY`
  - `diff <= -20` → `SELL`
  - `|diff| < 20` → `WAIT`
- **Confiança/Probabilidade exibida (`probabilityPct`, linha 159):**
  $$\text{PROBABILITY\_PCT} = \min\big(92,\; \max(45,\; \text{round}(50 + |\text{diff}| \times 0.55))\big)$$
  > **Alerta crítico:** essa "probabilidade" de 70%–92% **NÃO é estatisticamente calibrada**; é uma escala linear do placar aditivo de argumentos redundantes (ex.: `TENDENCIA_ALTA` + `EMA9 > EMA21` + `DI+ > DI-` + `CorCandle` pontuam juntos para o mesmo movimento).

### 4.2 Thresholds de Aprovação Final (`core/engine.js`, linhas 1300–1340)
- `ENTRY_THRESHOLD`:
  - Padrão (`:00–:34` da hora): `qProb >= 68%` e `|diff| >= 22`.
  - Garimpo (`:35–:59` com `0/1` na hora e fluxo alinhado): `qProb >= 63%` e `|diff| >= 18`.
  - Janela obrigatória: `09:00 <= marketHour < 13:00 BRT`, máximo `1` entrada/hora e `5` entradas/dia.

### 4.3 Modelos de Machine Learning (`ml/live_predictor.py` + `data/ml-institutional-report.json`)
- **Algoritmos:** Média simples de `LightGBM + XGBoost + CatBoost` (`ml/artifacts/{wdo,win}_{buy,sell}_ensemble.pkl`), treinados em `2026-12-28` com Triple-Barrier `1.5R / 1.0R` e split 70/15/15.
- **Métricas OOS reais:**
  - `WDO BUY`: AUC **0,5516** (thresh `0,42` → 51,0% WR, PF 1,56).
  - `WDO SELL`: AUC **0,5627** (base rate 20,9%, expectativa negativa `-0,375R`).
  - `WIN BUY`: AUC **0,5243** (thresh `0,58` → 60,0% WR, PF 2,25 em apenas 10 trades).
  - `WIN SELL`: AUC **0,4821** (pior que cara ou coroa).
- **Features defeituosas em `MlInferenceBridge.buildFeatureVector`:** `atr_ratio = 1.0` e `vol_ratio = 1.0` são constantes fixas (embora figurem no Top 5 de importância do modelo), `ema9_slope_atr` é aproximado pelo spread `ema9 - ema21`, e `ema200` cai para `price` quando ausente.

---

## 5. Reconstrução Real de Operações (Banco SQLite)

### 5.1 Cinco Operações BUY
1. **`opp-WIN-1798676497723-6312` (`2026-12-31T00:21:37Z` | WIN | `REVERSAO`):** `entry=174290`, `VWAP=173991`, `EMA9=174142`, `EMA21=174268`, `ADX=32.96`, `RSI=43.47`, `Aggr=56%`, `Bull=89 vs Bear=36`, `Conf=0.83`. Saiu em `174455` (`+105 pts` / `+R$ 21,00`). *Nota: duplicidade de outcome na mesma opp_id registrou também `-40`.*
2. **`opp-WIN-1798674574716-8093` (`2026-12-30T23:49:34Z` | WIN | `TENDENCIA_ALTA`):** `entry=175210`, `VWAP=174655`, `EMA9=175338`, `EMA21=175192`, `ADX=26.09`, `Delta=-1663`, `Aggr=55%`, `Bull=92 vs Bear=38`, `Conf=0.77`. Fechou no Trailing Stop (`+120 pts` / `+R$ 24,00`, MFE `+165 pts`).
3. **`opp-WIN-1798660258698-1998` (`2026-12-30T19:50:58Z` | WIN | `REVERSAO`):** `entry=179165`, `VWAP=179145`, `EMA9=178992`, `EMA21=179056`, `ADX=21.33`, `Aggr=67%`, `Bull=67 vs Bear=25`, `Conf=0.71`. Saiu em `178995` por `EARLY_LOSS_CUT_2_5PTS` (`-100 pts` / `-R$ 20,00`) — *EMA9 ainda estava abaixo da EMA21*.
4. **`opp-WIN-1798659197344-5764` (`2026-12-30T19:33:17Z` | WIN | `AUSENCIA_OPORTUNIDADE`):** `entry=179525`, `Bull=101 vs Bear=25`, `Conf=0.65`. Entrou em lateralidade e saiu em `179400` por `BREAKEVEN_PROFIT_SHIELD_1_5PTS` (`-5 pts` / `-R$ 1,00`).
5. **`trade_outcomes` BUY médio:** no consolidado (`n=23`), `BUY` acumulou `-R$ 325,00` (WR 39,1%, PF 0,27) por comprar pullbacks em `AUSENCIA_OPORTUNIDADE`/`REVERSAO` e sofrer cortes prematuros/stops curtos.

### 5.2 Cinco Operações SELL
1. **`opp-WIN-1798678776034-998` (`2026-12-31T00:59:36Z` | WIN | `REVERSAO`):** `entry=174130`, `VWAP=174393`, `EMA9=174422`, `EMA21=174418`, `ADX=32.14`, `Aggr=42%`, `Bull=50 vs Bear=101`, `Conf=0.82`. Saiu com `-200 pts` / `-R$ 40,00`.
2. **`opp-WIN-1798670170781-4203` (`2026-12-30T22:36:10Z` | WIN | `TENDENCIA_BAIXA`):** `entry=173970`, `VWAP=174132`, `EMA9=174156`, `EMA21=174468`, `ADX=24`, `Delta=-45`, `Aggr=40%`, `Bull=12 vs Bear=122`, `Conf=0.74`. Fechou em `174120` (`-5 pts` / `-R$ 1,00`).
3. **`opp-WIN-1798668851592-2955` (`2026-12-30T22:14:11Z` | WIN | `TENDENCIA_BAIXA`):** `entry=175541`, `ADX=16.04` (baixo!), `Delta=+35`, `Bull=0 vs Bear=163`, `Conf=0.65`. Vendeu esticado logo após gain anterior e tomou `-200 pts` / `-R$ 40,00` (`175742`).
4. **`opp-WIN-1798668558112-5161` (`2026-12-30T22:09:18Z` | WIN | `TENDENCIA_BAIXA`):** `entry=175645`, `VWAP=176101`, `EMA9=175999`, `EMA21=176172`, `ADX=85.13`, `Bull=14 vs Bear=83`, `Conf=0.95`. Fechou no Trailing Stop (`+200 pts` / `+R$ 40,00`, MFE `+259 pts`).
5. **`opp-WIN-1798666756449-9667` (`2026-12-30T21:39:16Z` | WIN | `TENDENCIA_ALTA`):** `entry=176325`, `Aggr=41%`, `Bull=45 vs Bear=111`, `Conf=0.70`. Fechou em `+200 pts` / `+R$ 40,00` (MFE `+355 pts`).

### 5.3 Cinco Oportunidades WAIT
1. **`opp-WIN-1798684256392-6220` (`02:30:56Z` | `TENDENCIA_ALTA`):** `Bull=77 vs Bear=24`, `Conf=0.78`, `ENTRADA_ATRASADA` — preço `+297 pts` acima da `EMA 9` (`> 220`). **Veto correto** (anti-esticamento).
2. **`opp-WIN-1798684195591-1581` (`02:29:55Z` | `TENDENCIA_ALTA`):** `Bull=102 vs Bear=49`, `Aggr=44%`, `ENTRADA_ATRASADA` (`+234 pts` da EMA9). **Veto correto**.
3. **`opp-WIN-1798684134795-3003` (`02:28:54Z` | `TENDENCIA_ALTA`):** `Bull=69 vs Bear=67` (`diff=2`), `SEM_VANTAGEM_ESTATISTICA`. **Veto correto** (equilíbrio Bull/Bear).
4. **`opp-WIN-1798684024025-5659` (`02:27:04Z` | `TENDENCIA_ALTA`):** `Bull=107 vs Bear=10`, `ENTRADA_ATRASADA` (`+249 pts` da EMA9). **Veto legítimo** (arma Sniper em vez de comprar topo).
5. **`opp-WIN-1798683962983-8877` (`02:26:02Z` | `TENDENCIA_ALTA`):** `Bull=94 vs Bear=47`, `Aggr=31%`, `FLUXO_CONTRARIO`. **Veto correto** (agressão fortemente vendedora contra compra).

---

## 6. Investigação Completa do SNIPER (`core/optimal-entry-point-finder.js`)

O **Sniper** não possui inteligência de mercado própria nem indicadores exclusivos: ele consome o sinal aprovado (ou sinal esticado `ENTRADA_ATRASADA`) do `MultiAgentDecisionOrchestrator` e aplica um **filtro cirúrgico em 2 fases**:
- **Fase 1 (Localização):** recusa entrada no preço do sinal e busca um recuo/repique técnico (`>= 1,5 pt` WDO / `>= 45 pts` WIN, máx `5,0 pts` / `110 pts`) ancorado em `EMA 9`, `VWAP`, `EMA 21`, `Stop ATR`, `Suporte/Resistência` ou `TR - Pontos de Decisão`.
- **Fase 2 (Gatilho + Revalidação):** após tocar a zona ótima, acompanha o extremo e só dispara na virada de `+0,5 pt` WDO / `+35 pts` WIN a favor, **revalidando ao vivo** `PowerMeter`, `SuperDOM`, `Bookmap` e `StochRSI` (bloqueando compra em queda vertical e venda em vela explosiva).

| Característica | Trader Agent (Base) | Sniper (`OptimalEntryPointFinder`) |
|---|---|---|
| Fonte de dados | OCR ProfitPro + Macro + ML | Mesmo sinal do Trader Agent |
| Indicadores | VWAP, EMA9/21, ADX, DI, RSI, Delta, Bookmap, DOM, TR-PD | EMA9, VWAP, EMA21, StopATR, S/R, TR-PD + StochRSI/PM/DOM/BM no gatilho |
| Timeframe | 5Min (pulso 60s) | Tick-a-tick (~1.3s) sobre sinal 5Min |
| Identificação de tendência | `MarketRegimeAI` | Herdada do `MarketRegimeAI` |
| Gatilho de entrada | Fechamento / pulso 60s imediato | Toque no ponto ótimo + virada (`0,5 pt` WDO / `35 pts` WIN) |
| Confirmação | Debate + `EntryTimingAI` + ML | Revalidação de fluxo/StochRSI no segundo do disparo |
| Stop / Alvo / Trailing | `AdaptiveRiskExitEngine` + OCO usuário | OCO usuário + `ActivePositionExitManager` (`EARLY_LOSS_CUT`) |
| Aprendizado | `PatternLearningAI` + `ExperienceMemory` + ML | Compartilhado com o Trader Agent |

**Teste comparativo justo:** **inconclusivo** com os dados atuais, pois `trade_opportunities.setup` não separa execuções `SNIPER` de execuções diretas (`n=0` tagueadas em `trades-history.json`, e apenas recentes em `riskStats.recentTrades`), impossibilitando comparação estatística pareada com amostra suficiente.

---

## 7. Auditoria Estatística dos Resultados

- **Base Oficial Ao Vivo/Replay (`trade_outcomes`, `n = 41`):**
  - Geral: `18W / 23L` | **WR = 43,9%** (IC 95%: `29,9%–59,0%`) | **PF = 0,74** | **Net = -R$ 171,40** | **Exp = -R$ 4,18** | **MaxDD = R$ 332,00**.
  - `WIN` (`n=12`): `5W / 7L` (`41,7%`, PF `0,80`, `-R$ 33,00`).
  - `WDO` (`n=29`): `13W / 16L` (`44,8%`, PF `0,72`, `-R$ 138,40`).
  - `BUY` (`n=23`): `9W / 14L` (`39,1%`, PF `0,27`, `-R$ 325,00`).
  - `SELL` (`n=18`): `9W / 9L` (`50,0%`, PF `1,74`, `+R$ 153,60`).
  - `MAE / MFE / Giveback` médios no SQLite: **`0,00 / 0,00 / 0,00`** (não persistidos pelo `engine.js` ao gravar `trade_outcomes`).
- **Base Offline Anterior (`data/trades-history.json`, `n = 79`):** `63W / 16L` (`79,7% WR`, PF `10,1`, `+R$ 2.080,30`) — não representativa do ambiente ProfitPro atual.

---

## 8. Cinco Maiores Causas dos Losses

1. **Operar em `AUSENCIA_OPORTUNIDADE` / Chop:**
   - *Evidência:* `trade_outcomes` (`n=9`) teve **2W x 7L (22,2% WR, PF 0,52, -R$ 76,40)** — **30,4% de todas as perdas**.
   - *Módulo:* `core/order-flow-ai.js` (bypass antigo `strongBreakoutTurn`) + `core/market-regime-ai.js` (quando `ADX = null` classificava tendência como chop e vice-versa).
2. **Assimetria e timing nas compras (`BUY`) em reversão/exaustão:**
   - *Evidência:* `BUY` (`n=23`) acumula **-R$ 325,00 (PF 0,27; 14 losses)**; `Avg Win R$ 13,44` vs `Avg Loss R$ 31,86`.
   - *Módulo:* `core/active-position-exit-manager.js` (saídas prematuras em `+1,5 pt` / `-80 a -100 pts` antes da correção) + `core/optimal-entry-point-finder.js` (invalidação larga comprando faca caindo).
3. **Viés fantasma do Bookmap (`-45 BEARISH`) e cegueira de pavio/Volume Profile:**
   - *Evidência:* `orderflow.upperWickPts = 0` e `lowerWickPts = 0` nos registros do DB; `bookMapFlow` marcando `-45` com 1–3 pixels vermelhos; `poc = 0` em `barriers`.
   - *Módulo:* `scripts/profit-persistent-worker.ps1`, `core/engine.js` (linhas 1255–1276).
4. **Probabilidades não calibradas + features ML fixas em `1.0`:**
   - *Evidência:* `confidence = 50 + |diff|*0.55` gera `82%–92%` com argumentos redundantes; `MlInferenceBridge` fixa `atr_ratio = 1.0` e `vol_ratio = 1.0`; `WIN SELL` tem AUC OOS `0,4821`.
   - *Módulo:* `core/multi-agent-decision-orchestrator.js`, `core/ml-inference-bridge.js`.
5. **Ausência de contexto 15M/60M no caminho ao vivo e falhas de rastreio (`MAE/MFE = 0`, `setup` sem tag SNIPER):**
   - *Evidência:* `engine.js` retorna na linha 1696 antes de `decision-engine.js` (que tinha 15M/60M); `trade_outcomes` grava `mae_pts=0, mfe_pts=0`.
   - *Módulo:* `core/engine.js`.

---

## 9. Plano de Melhorias (Somente Proposta — NÃO Implementado)

1. **Corrigir `atr_ratio`, `vol_ratio`, `ema9_slope_atr` e `dist_ema200_atr` reais em `MlInferenceBridge`** e validar via backtest cronológico se o AUC OOS sobe acima de `0,60`.
2. **Calcular `15M` e `60M` reais dentro do caminho ativo (`engine.js`)** a partir dos candles coletados e usar como filtro de tendência macro intradiária.
3. **Passar `upperWickPts`, `lowerWickPts`, `priceChangePts` reais do candle atual e `poc/vah/val` para `MultiAgentDecisionOrchestrator`** para ativar detecção real de absorção/exaustão no `InstitutionalFlowAI`.
4. **Persistir `mae_pts`, `mfe_pts`, `giveback_pts` e tag explícita `SNIPER` vs `DIRETO` em `trade_outcomes`** para permitir auditoria estatística pareada justa.
5. **Substituir o score aditivo redundante por calibração isotônica/logística** combinando apenas fatores ortogonais (Tendência, Localização, Fluxo, Padrão de Candle) com validação Walk-Forward fora da amostra antes de qualquer alteração em produção/simulador.

---

## 10. Respostas Objetivas às 13 Perguntas Finais

1. **Como analisa o mercado?** Via OCR/pixel do ProfitPro (~1.3s), alimentando `MultiAgentDecisionOrchestrator` + `MlInferenceBridge` + `OptimalEntryPointFinder` ao fechar candle 5M ou pulso de 60s.
2. **Quais indicadores realmente utiliza?** VWAP, EMA9, EMA21, ADX, StochRSI, Delta, PowerMeter (agressão), Mapa de Fluxo (Bookmap), SuperDOM L1–L10, TR Pontos de Decisão e Zonas S/R. Não usa 15M/60M, T&T nem Volume Profile TPO no caminho ao vivo.
3. **Como calcula BUY_SCORE?** Soma ponderada de Macro (+10..24), PeerInv (+14..20), ML (+12..28), Zonas, Padrão, CorCandle (+25), Bookmap (+22..30), DI (+15), Regime (+25), Médias (+15..20), Fluxo (+25), Muralha Bid (+12), Memória (+10).
4. **Como calcula SELL_SCORE?** Mesma estrutura simétrica para argumentos vendedores.
5. **Como determina confiança?** Fórmula heurística `min(92, max(45, 50 + |bullScore - bearScore| * 0.55))` — não calibrada estatisticamente.
6. **Como escolhe BUY, SELL ou WAIT?** `|diff| >= 20` gera candidato; passa por `EntryTimingAI`, vetos (Padrão, Macro, SuperDOM, Bookmap, MarketLocation, ML) e gates de `engine.js` (`Prob >= 63-68%`, `Diff >= 18-22`, janela 09–13h, 1/h). Qualquer bloqueio vira `WAIT`.
7. **Como identifica o melhor momento de entrada?** Via `OptimalEntryPointFinder` (Sniper): espera recuo/repique a suporte/EMA/VWAP (`45–110 pts` WIN / `1,5–5,0 pts` WDO) + virada (`35 pts` WIN / `0,5 pt` WDO) + revalidação de fluxo.
8. **Como utiliza o fluxo institucional?** `InstitutionalFlowAI` classifica delta + agressão PowerMeter; `SuperDOM` e `Bookmap` atuam como vetos duros e pontuação no debate.
9. **Como o Sniper toma decisões?** Não decide direção sozinho; executa em 2 fases o sinal do `MultiAgentDecisionOrchestrator`.
10. **Por que o Sniper parece melhor?** Porque evita entradas no topo/fundo imediato do candle e revalida o fluxo no segundo do disparo; porém **não há comparação estatística conclusiva no banco** por falta de tag isolada e amostra pareada.
11. **Por que acumula mais losses?** Operou chop (`22,2% WR` em `AUSENCIA_OPORTUNIDADE`), compras em exaustão (`39,1% WR`), cortes prematuros em ruído, Bookmap com viés fantasma `-45` e features ML fixas (`1.0`).
12. **Cinco principais falhas:** (1) Operar chop/lateralidade, (2) Compras `BUY` contra estrutura/corte curto, (3) Bugs de leitura (Bookmap 3px, wick=0, POC=0), (4) Confiança não calibrada + ML com features `1.0`, (5) Ausência de 15M/60M e MAE/MFE no banco.
13. **O que mudar:** Corrigir features ML, ativar 15M/60M e pavios/POC no caminho ao vivo, persistir MAE/MFE + tag SNIPER, calibrar probabilidades com fatores ortogonais e validar tudo em Walk-Forward antes de ativar.
