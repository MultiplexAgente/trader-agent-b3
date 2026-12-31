# AUDITORIA TÉCNICA INDEPENDENTE PRÉ-APROVAÇÃO — TRADER AGENT B3

**Data:** 2026-12-31  
**Escopo:** Auditoria estritamente read-only das últimas melhorias locais (nenhum código modificado, nenhum commit/push, nenhum reinício).

---

## Resumo de Classificação por Item

| Item Auditado | Classificação | Motivo Principal |
|---|---|---|
| **1. Backtest (1.409 vs 48 & OOS)** | **INCONCLUSIVO** | Redução veio da soma de filtros + limite 5/dia + 1/h; `PatternLearningAI` tem leakage no dataset; amostra OOS é pequena (`n=6` WIN, `n=5` WDO). |
| **2. Resultados Líquidos** | **REPROVADO (WIN) / INCONCLUSIVO (WDO)** | WIN fechou com **PF 0,98 (-R$ 24,00)**; WDO fechou PF 1,14 no total, mas **OOS negativo (PF 0,63 / -R$ 57,50)**. |
| **3. Sniper** | **APROVADO (Preservação) / INCONCLUSIVO (Comparação)** | Lógica 2-fases preservada e funcional; sem dados tick-a-tick pareados no banco para comparar Direto vs Sniper. |
| **4. Horário e Frequência** | **REPROVADO (Parcial)** | `09h–13h` BRT e teto global `5` funcionam, mas `_saveDailyState()` não salva na abertura, cota horária é por ativo e Replay no mesmo dia BRT herda contador. |
| **5. Multitemporal (5M/15M/60M)** | **REPROVADO** | `buildTfContext` inclui o último candle ainda em formação (aberto) e `60M` fica `available: false` no início do dia (`< 3` barras). |
| **6. Machine Learning** | **REPROVADO** | Incompatibilidade matemática entre treino (`EMA(TR,14)/SMA(30)` e `ema9 - ema9[t-3]`) e inferência (`mean(TR[-5:])/mean(TR[-20:])` e 1-bar delta). |
| **7. Risk Manager** | **APROVADO** | Veto absoluto, limites `+R$ 90 / -R$ 120`, cooldown `120s`, teto `5` e OCO preservados. |
| **8. MAE / MFE** | **APROVADO (Código) / INCONCLUSIVO (Dados)** | Passagem real de `maxAdversePoints`/`maxFavorablePoints` corrigida em `engine.js`; ainda sem novos trades gravados pós-edição. |
| **9. Testes Isolados** | **APROVADO** | `BUY`, `SELL`, `WAIT`, `Sniper`, `RiskVeto`, `MissingData`, `DailyLimit` e `Persistence` passaram em ambiente isolado. |

---

## 1. Backtest: Investigação de 1.409 → 48 e Split OOS (70/15/15)

- **Por que caiu de `1.409` para `48` operações?**
  No script `scripts/test-optimization-suite.js`, `baselineBefore` (`useOptimized = false`) avaliou `ev.debate.candidateSide` bruto **sem** `EntryTimingAI`, **sem** `MTF`, **sem** `Prob >= 65% && Diff >= 22`, e **sem** limites `5/dia` e `1/h`. Logo, a queda não é comparação pura de um único filtro, mas de todo o funil decisório + cota diária.
- **Mesmos dados, custos e slippage:** Sim (`candles-1m-win-real.json` 4.248 barras 5M, `2026-10-02` a `2026-11-27`, slippage `5 pts`, taxa `R$ 0,50`; `candles-1m-wdo-real.json` 4.213 barras 5M, `2026-09-21` a `2026-11-23`, slippage `0,5 pt`, taxa `R$ 1,50`).
- **Lookahead / Leakage:** `PatternLearningAI` (`data/pattern-learning-memory.json`) foi pré-treinado sobre todo o mesmo arquivo histórico, introduzindo **data leakage** no `patternEdge` durante o backtest.

---

## 2. Resultados Granulares (Com Slippage e Taxas)

### 2.1 WIN (`4.248` barras 5M | `2026-10-02` a `2026-11-27` | Slippage `5 pts` | Taxa `R$ 0,50`)
- **Geral (`n=48`):** `24W / 24L` | **WR = 50,0%** | **PF = 0,98** | **Net = -R$ 24,00** | **Exp = -R$ 0,50** | **AvgW = R$ 39,50** | **AvgL = R$ 40,50** | **DD = R$ 213,50** | **MAE = 206,0 pts** | **MFE = 202,9 pts**. *(Expectativa líquida negativa; PF < 1,0.)*
- **Split 70/15/15:** `TRAIN` (`n=19`): 42,1% WR, PF 0,71, `-R$ 129,50` | `VAL` (`n=23`): 52,2% WR, PF 1,06, `+R$ 28,50` | **`OOS` (`n=6`)**: `4W/2L`, 66,7% WR, PF 1,95, `+R$ 77,00` *(amostra insuficiente)*.
- **Por Lado:** `BUY` (`n=32`): 46,9% WR, PF 0,86, `-R$ 96,00` | `SELL` (`n=16`): 56,3% WR, PF 1,25, `+R$ 72,00`.
- **Por Mês:** `2026-10` (`n=1`): 0% WR, `-R$ 40,50` | `2026-11` (`n=47`): 51,1% WR, PF 1,02, `+R$ 16,50`.
- **Por Horário (BRT):** `09h` (`n=16`): 68,8% WR, PF 2,15, `+R$ 232,00` | `10h` (`n=14`): 57,1% WR, PF 1,30, `+R$ 73,00` | `11h` (`n=9`): **11,1% WR, PF 0,12, -R$ 284,50** | `12h` (`n=9`): 44,4% WR, PF 0,78, `-R$ 44,50`.

### 2.2 WDO (`4.213` barras 5M | `2026-09-21` a `2026-11-23` | Slippage `0,5 pt` | Taxa `R$ 1,50`)
- **Geral (`n=53`):** `29W / 24L` | **WR = 54,7%** | **PF = 1,14** | **Net = +R$ 170,50** | **Exp = +R$ 3,22** | **DD = R$ 418,00** | **MAE = 4,0 pts** | **MFE = 5,4 pts**.
- **Split 70/15/15:** `TRAIN` (`n=30`): 50,0% WR, PF 0,94, `-R$ 45,00` | `VAL` (`n=18`): 66,7% WR, PF 1,88, `+R$ 273,00` | **`OOS` (`n=5`)**: **40,0% WR, PF 0,63, -R$ 57,50** *(negativo fora da amostra)*.
- **Por Lado:** `BUY` (`n=39`): 64,1% WR, PF 1,68, `+R$ 491,50` | `SELL` (`n=14`): 28,6% WR, PF 0,38, `-R$ 321,00`.
- **Por Horário (BRT):** `09h` (`n=12`): 41,7% WR, `-R$ 118,00` | `10h` (`n=13`): 61,5% WR, `+R$ 130,50` | `11h` (`n=11`): 63,6% WR, `+R$ 133,50` | `12h` (`n=17`): 52,9% WR, `+R$ 24,50`.

---

## 3. Auditoria dos Itens 3 a 9

- **3. Sniper:** `OptimalEntryPointFinder` preserva integralmente as 2 fases (pullback + virada + revalidação de fluxo). Comparação Direto vs Sniper permanece **INCONCLUSIVA** sem dados tick-a-tick pareados no banco.
- **4. Horário e Frequência:** Janela `09:00–13:00` BRT, bloqueio pós-13h, não forçar entradas fracas (`Prob >= 65%`, `Diff >= 22`) e limite global `5` (`winCount + lossCount`) estão ativos. **Falhas:** (1) `_saveDailyState()` só grava em `closePosition()`, não na abertura; (2) cota horária (`hourlyTradesByAsset`) é por ativo, não global; (3) trocar data do Replay no mesmo dia BRT herda `daily-session-state.json` do dia real.
- **5. Multitemporal:** `buildTfContext` em `core/engine.js` agrega `liveCandles` incluindo a barra atual aberta (risco de sinal intrabar instável no 15M/60M) e `60M` falha por `< 3` barras no início do dia.
- **6. Machine Learning:** Incompatibilidade entre `ml/train_institutional_pattern_ml.py` (`atr_ratio = atr_14/atr_ma_30`, `ema9_slope_atr = 3-bar diff`) e `core/ml-inference-bridge.js` (`5/20 TR mean`, `1-bar close delta`). Nenhum modelo foi promovido (`WIN SELL` AUC `0,4821`).
- **7. Risk Manager:** Veto absoluto (`riskApproved`), limites diários, cooldown `120s` e OCO preservados (**APROVADO**).
- **8. MAE/MFE:** Corrigido em `engine.js` para usar `highestPrice`/`lowestPrice` reais do `RiskManager`; aguarda novas operações gravadas para validação em banco.
- **9. Testes Isolados:** `BUY`, `SELL`, `WAIT`, `Sniper`, `RISK_VETO`, `MISSING_DATA`, `DAILY_LIMIT_GLOBAL` e `PERSISTENCE` todos `true`.

---

## 4. Conclusão Objetiva (Respostas às 8 Perguntas)

1. **O sistema está tecnicamente correto?** **Parcialmente (NÃO 100%)** — há incompatibilidade de features no ML, inclusão de barra aberta no 15M/60M e persistência incompleta na abertura.
2. **As entradas melhoraram?** **Sim, em seletividade e redução de drawdown** (WIN WR `43,9% → 50,0%`, MaxDD `-97,4%`), mas ainda sem lucro líquido no backtest WIN.
3. **A expectativa líquida é positiva?** **Não no WIN** (`-R$ 0,50/trade`, PF `0,98`) e **negativa no OOS do WDO** (`-R$ 11,50/trade`, PF `0,63`).
4. **Existe consistência OOS?** **Não comprovada** (amostras OOS pequenas `n=6` e `n=5`, com WDO OOS negativo e leakage de `PatternLearningAI`).
5. **O Sniper foi preservado?** **Sim**, 100% preservado e funcional.
6. **O limite diário funciona?** **Parcialmente** — teto global `5` funciona em memória e persiste ao fechar trade, mas falta persistir na abertura e unificar cota horária global.
7. **Podemos continuar em SIMULADOR?** **Sim**, exclusivamente em `SIMULATION` (nunca em conta real).
8. **As alterações estão prontas para aprovação?** **NÃO (Aprovação Condicionada)** — recomendo corrigir primeiro: (a) compatibilidade `atr_ratio` / `ema9_slope_atr` no `MlInferenceBridge`, (b) excluir barra aberta no `buildTfContext` (15M/60M), (c) salvar `_saveDailyState()` também na abertura e unificar cota horária, e (d) reavaliar backtest sem leakage de `PatternLearningAI`.

*Aguardando sua autorização para a próxima etapa.*
