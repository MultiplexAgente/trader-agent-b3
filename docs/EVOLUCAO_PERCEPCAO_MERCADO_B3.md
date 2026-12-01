# RELATÓRIO TÉCNICO — EVOLUÇÃO DA PERCEPÇÃO DE MERCADO (TRADER AGENT B3)

**Repositório:** `D:\Desenvolvimento\Projetos\trader-agent-b3`  
**Escopo:** Ampliação da percepção de fluxo de ordens, agressão, microestrutura L2, liquidez, indicadores estruturais/volatilidade, inteligência intermercados dinâmica e aprendizado empírico de atribuição.  
**Restrição de Interface:** Zero alterações em layout, painéis, botões, menus ou CSS (`public/*` integralmente preservado).

---

## 1. AUDITORIA DO EXTRATOR REAL (`scripts/toro-live-extractor.ps1`) E PLATAFORMA AO VIVO

A auditoria direta sobre o extrator visual/Win32 acoplado à janela ativa **`ProfitPro - 5.0.4.42 - Registrado`** (`WINZ26 5Min`, conta `Sim 103042061`) identificou exatamente o que chega em tempo real ao motor e quais limitações físicas existem na disposição atual da tela:

| Dado / Fonte na Plataforma | Status Real Auditado | Origem Técnica | Resolução | Observação de Integridade |
| :--- | :--- | :--- | :--- | :--- |
| **OHLC 5M em Tempo Real + Fechamento** | **DISPONÍVEL E VALIDADO** | Cabeçalho do gráfico `WINZ26 5Min` + fallback DOM (`toro-live-extractor.ps1`) | Intrabar (~1s) e barra fechada | Corrigida detecção automática de tema claro/escuro (`isDarkChartTheme`) para eliminar falso-positivo em rótulos de grade. |
| **DOM / Depth of Market (Níveis L1–L5)** | **DISPONÍVEL E EXTRAÍDO AO VIVO** | SuperDOM lateral esquerdo (`x = 3%..24%`) via OCR posicional 2x (`BoundingRect`) | Evento / Snapshot (`~1s`) | Reconstrução exata das colunas Compra (`0.18 <= relX < 0.42`), Preço (`0.42 <= relX <= 0.66`) e Venda (`0.66 < relX <= 0.94`). Ex.: `Bid 179.290 x 22` vs `Ask 179.295 x 21`. |
| **TR - Volume de Agressão (Compra, Venda, Saldo)** | **DISPONÍVEL E EXTRAÍDO AO VIVO** | Subjanela `TR - Volume de Agressão` no gráfico 5M | Evento / Delta incremental | Identidade algébrica exata `Saldo = Compra - Venda` aplicada apenas quando 2 dos 3 termos são lidos com nitidez; jamais estimada quando ausente. |
| **Agressão Acumulada da Sessão & Nº de Negócios** | **DISPONÍVEL QUANDO EXPOSTO NO RODAPÉ DOM** | Rodapé do SuperDOM (`Negócios`, barra de agressão) | Evento / Sessão | Alimenta `Trade Velocity` e delta incremental entre capturas consecutivas. |
| **VWAP Diária e Anchored VWAP** | **DISPONÍVEL E EXTRAÍDO AO VIVO** | Indicadores nativos plotados no gráfico 5M | Intrabar / 1M | Ancoragem estrutural calculada também sobre candles reais 1M (Abertura, Mínima/Máxima da sessão e rompimento do OR). |
| **Times & Trades Individual ( Fita Negócio a Negócio )** | **PARCIAL / COBERTO NA TELA ATUAL** | Janela inferior `Times & Trades` | Evento | Na disposição atual da tela do ProfitPro, o painel `Livro Visual / Chart Trading` sobrepõe parcialmente a grade de negócios individuais. Quando não há linhas visíveis, o motor registra `availability: INDISPONIVEL_SEM_TAPE_INDIVIDUAL` e **não inventa negócios nem distribuição de lotes**. |
| **Book Tick-a-Tick de DI1 Futuro (`DI1F`)** | **INDISPONÍVEL NO EXTRATOR LOCAL** | BCB SGS (`432`, `1178`) + Focus Olinda + US Yields (`^TNX`, `^IRX`) | Diária Oficial / 5M Global | Não há gráfico/DOM de `DI1F` aberto na tela do ProfitPro; o motor consome taxas oficiais do Banco Central do Brasil e curva soberana americana 3M/10Y com aviso explícito da limitação. |

---

## 2. AS 20 MÉTRICAS PRIORITÁRIAS DE FLUXO, MICROESTRUTURA E LIQUIDEZ

Implementadas em `core/market-perception-engine.js` (`processOrderFlowEvent`) em **resolução nativa de eventos** (`EVENT_SNAPSHOT` / `EVENT_ACCUMULATED`), mantendo janelas circulares de alta frequência sem achatá-las em médias de candles quando a microestrutura importa. Toda métrica carrega o envelope obrigatório `{ value, origin, timestamp, quality, resolution, availability }`:

1. **Times & Trades (`timesAndTrades`)**: Buffer de negócios individuais reais quando visíveis no tape; reporta `INDISPONIVEL_JANELA_COBERTA` se coberto pelo Livro Visual.
2. **Agressão Compradora e Vendedora (`aggression`)**: Fluxo agressor incremental no intervalo (`intervalBuyVol`, `intervalSellVol`, `buyShare`) derivado da variação real do indicador `TR - Volume de Agressão` ou fita.
3. **Delta por Evento, Candle e Acumulado (`delta`)**: Separa estritamente `eventDelta` (variação desde o último snapshot), `candleDelta` (saldo da barra corrente) e `cumulativeDelta` (CVD da sessão).
4. **Footprint / Cluster (`footprintCluster`)**: Matriz preço × `{ buyVol, sellVol, delta, imbalanceRatio }` construída por eventos reais no preço negociado, sinalizando desequilíbrios diagonais/horizontais (`>= 2.5x`).
5. **Volume Negociado por Nível de Preço (`volumeByPrice`)**: Histograma real de volume executado em cada tick durante a sessão monitorada.
6. **DOM / Depth of Market (`dom`)**: Livro de ofertas estruturado L1–L5 (`bestBid`, `bestAsk`, `bidsTop5`, `asksTop5`, soma de liquidez passiva compradora e vendedora).
7. **Bid/Ask Imbalance (`bidAskImbalance`)**: Razão normalizada `[-1, +1]` calculada separadamente no topo do livro (`L1`) e na profundidade agregada (`L5`):
   $$\text{Imbalance} = \frac{Q_{\text{bid}} - Q_{\text{ask}}}{Q_{\text{bid}} + Q_{\text{ask}}}$$
8. **Order Flow Imbalance — OFI (`orderFlowImbalance`)**: Formulação exata de Cont, Stoikov & Talreja (2014) comparando transições consecutivas de preço e fila no melhor Bid e melhor Ask (`e_n = I(P^B_n >= P^B_{n-1}) q^B_n - I(P^B_n <= P^B_{n-1}) q^B_{n-1} - I(P^A_n <= P^A_{n-1}) q^A_n + I(P^A_n >= P^A_{n-1}) q^A_{n-1}`), além de OFI acumulado em janela móvel.
9. **Microprice de Stoikov (`microprice`)**: Preço justo ponderado pelo inverso da fila no L1, antecipando pressão direcional antes da mudança de tick:
   $$P_{\text{micro}} = \frac{P_{\text{bid}} \cdot Q_{\text{ask}} + P_{\text{ask}} \cdot Q_{\text{bid}}}{Q_{\text{bid}} + Q_{\text{ask}}}$$
10. **Trade Velocity (`tradeVelocity`)**: Velocidade de negócios por segundo e volume agredido por segundo (`tradesPerSec`, `volumePerSec`).
11. **Trade Size Distribution (`tradeSizeDistribution`)**: Percentis `p50`, `p90`, `max` e fração institucional calculados exclusivamente quando prints individuais do Times & Trades estão visíveis.
12. **Large Trade Detection (`largeTradeDetection`)**: Detecção de boletadas institucionais em prints individuais ou surtos concentrados de agressão em sub-segundo (`>= 150` contratos no WIN / `>= 50` no WDO).
13. **Liquidity Sweeps (`liquiditySweeps`)**: Identificação de varredura de múltiplos níveis de preço do livro (`>= 2` ticks rompidos com fluxo agressor direcional e consumo da fila oposta).
14. **Replenishment (`replenishment`)**: Detecção de renovação passiva institucional (iceberg/recarregamento) quando um nível recebe agressão relevante no mesmo preço e recompõe ou amplia a quantidade ofertada no DOM.
15. **Absorção (`absorption`)**: Detecção de esforço agressor elevado contra um nível passivo sem deslocamento proporcional de preço (alta agressão vendedora sem queda do Bid ou alta agressão compradora sem rompimento do Ask).
16. **Exaustão (`exhaustion`)**: Queda abrupta de velocidade/agressão na extremidade do deslocamento acompanhada de divergência de fila a favor da reversão.
17. **Spread Dynamics (`spreadDynamics`)**: Monitoramento em ticks e pontos do spread Bid-Ask atual, spread médio móvel e eventos de alargamento de liquidez (`WIDENING`).
18. **Queue Dynamics (`queueDynamics`)**: Variação líquida das filas passivas no mesmo preço (`bidQueueDelta`, `askQueueDelta`) e detecção de cancelamento abrupto de liquidez (`PULLING_ASK` / `PULLING_BID` quando `> 45%` da fila é retirada sem agressão equivalente).
19. **Price Impact — Lambda de Kyle (`priceImpact`)**: Regressão linear sem intercepto / razão empírica entre deslocamento de preço ($\Delta P$) e fluxo assinado ($\text{Net Order Flow}$) na janela recente de eventos.
20. **Volume Profile Real (`realVolumeProfile`)**: Cálculo de `POC`, `VAH` e `VAL` (70% da área de valor real) diretamente sobre os eventos acumulados por nível de preço.

---

## 3. OS 10 INDICADORES COMPLEMENTARES ESTRUTURAIS E DE VOLATILIDADE

Implementados em `evaluateComplementaryIndicators()` (`core/market-perception-engine.js`) preservando todos os indicadores originais do motor:

1. **Anchored VWAP (`anchoredVwap`)**: VWAP ancorada na abertura da sessão, na máxima/mínima intradiária e no rompimento do Opening Range (mais leitura nativa do ProfitPro quando plotada).
2. **Opening Range (`openingRange`)**: Máxima, mínima, amplitude e status de rompimento dos primeiros 15 minutos (`09:00–09:15`).
3. **Initial Balance (`initialBalance`)**: Máxima, mínima, ponto médio e extensões `1.5x` / `2.0x` da primeira hora (`09:00–10:00`).
4. **Previous Day High / Low / Close (`previousDayHighLow`)**: `PDH`, `PDL` e `PDC` extraídos da sessão anterior real, com distância atual em pontos.
5. **Overnight High / Low — Gap de Leilão B3 (`overnightHighLow`)**: Como WIN/WDO não possuem sessão noturna contínua na B3, mede rigorosamente o Gap de Abertura (`Open Hoje` vs `PDC`) e o percentual já fechado do gap, documentando a estrutura real da bolsa brasileira.
6. **ATR Percentile (`atrPercentile`)**: Ranking percentil `[0..100]` do ATR(14) de 5M contra a distribuição histórica recente.
7. **Realized Volatility (`realizedVolatility`)**: Volatilidade realizada anualizada pelos estimadores Close-to-Close logarítmico e Parkinson (High-Low intrabarra).
8. **Volume Relative to Time — RVOL (`volumeRelativeToTime`)**: Razão entre o volume negociado no bucket intradiário atual (`HH:MM`) e a média histórica do mesmo horário em sessões anteriores.
9. **VWAP Slope (`vwapSlope`)**: Inclinação da VWAP em pontos por barra 5M e normalizada pelo ATR (`slopeAtrNorm`).
10. **Keltner Channels (`keltnerChannels`)**: Canal EMA(20) ± `2.0 * ATR(14)` em 5M com posição relativa e detecção de compressão/rompimento.

---

## 4. INTELIGÊNCIA INTERMERCADOS DINÂMICA (`core/intermarket-intelligence.js`)

- **Ativos Integrados**:
  - **Local B3**: `WIN` × `WDO` em tempo real + `IBOV (^BVSP)` + `USDBRL (BRL=X)` + PTAX/Selic/CDI/Curva Focus oficial do Banco Central do Brasil (`api.bcb.gov.br` / Olinda).
  - **Global**: `DXY (DX-Y.NYB)`, `S&P 500 (^GSPC)`, `Nasdaq (^IXIC)` e Yields soberanos dos EUA (`^TNX` 10Y e `^IRX` 3M) em barras intradiárias de 5 minutos.
- **Relações Dinâmicas e Defasagens (Lead-Lag)**:
  - Correlações móveis de Pearson em múltiplas janelas (`15`, `60` e `180` barras) — **jamais presumindo correlação fixa**.
  - `computeLeadLagRelation(driver, target, maxLag = 5)`: testa defasagens de `-5` a `+5` barras para identificar empiricamente se um ativo externo (ex.: S&P 500 ou DXY) está antecedendo o WIN/WDO na janela atual (`DRIVER_LEADS_TARGET`) ou apenas reagindo simultaneamente, além de detectar quebras estruturais (`|r_curta - r_longa| >= 0.55`).

---

## 5. INTEGRAÇÃO MULTITEMPORAL E APRENDIZADO EMPÍRICO (`core/agent-learning-memory.js`)

- **Hierarquia Multitemporal Intocada**:
  - `15M`: Contexto macro-estrutural.
  - `5M`: Timeframe soberano de decisão.
  - `2M`: Refinamento tático do gatilho.
  - `EVENT_SNAPSHOT`: Microestrutura de DOM, OFI, Microprice, Absorção, Sweeps e Footprint avaliada em resolução de eventos no `DecisionEngine` e `TradingEngine`.
- **Aprendizado Empírico Sem Pesos Arbitrários**:
  - `recordPerceptionObservation()` e `analyzePerceptionContribution()` avaliam separadamente as 6 tarefas exigidas:
    1. `ENTRY_IDENTIFICATION` (Identificação de entradas)
    2. `MOVEMENT_ANTICIPATION` (Antecipação de movimentos)
    3. `BREAKOUT_CONFIRMATION` (Confirmação de rompimentos)
    4. `ABSORPTION_DETECTION` (Detecção de absorção)
    5. `LEVEL_REJECTION` (Rejeição de níveis)
    6. `EXECUTION_QUALITY` (Qualidade de execução / slippage)
  - Para cada métrica por `(ativo, regime, tarefa)`, calcula:
    - **Information Coefficient (IC)** de Pearson contra o resultado futuro em múltiplos de risco ($R$);
    - **Conditional Lift** quando a métrica está ativa vs inativa;
    - **Sinergia Conjunta** de pares de métricas vs desempenho isolado;
    - **Redundância / Colinearidade** (`|r| >= 0.75` entre duas métricas);
    - **Estabilidade Fora da Amostra (Split-Half)**: exige que a primeira e a segunda metade temporal mantenham o mesmo sinal de IC (`ESTAVEL` vs `INSTAVEL_SINAL_INVERTIDO`).
  - **Proibição Estrita Cumprida**: `arbitraryWeightsUsed: false` e `scoreConvertedToProbability: false`. Nenhuma pontuação de fluxo ou confluência é convertida artificialmente em probabilidade estatística.

---

## 6. EVIDÊNCIAS DE TESTES E CONFORMIDADE

- `scripts/test-market-perception-evolution.js`: **7/7 testes aprovados (100%)** cobrindo proveniência e honestidade de nulos, DOM/Microprice/OFI/Queue Pull, Absorção/Replenishment/Sweeps/Footprint/Volume Profile Real, 10 Indicadores Complementares em candles reais B3, Intermarket Lead-Lag + Curva de Juros, Aprendizado IC/Sinergia/Redundância/Estabilidade e Hash Chain SHA-256 prospectivo.
- `scripts/test-institutional-grade-suite.js`: **9/9 testes aprovados (100%)**.
- `scripts/test-autonomous-environments.js`: **12/12 testes aprovados (100%)**.
- `scripts/test-phase1-premium-agent.js`: **10/10 testes aprovados (100%)**.
- `scripts/test-audit-compliance.js`: **10/10 testes aprovados (100%)**.
- `git status --porcelain public`: **vazio** (zero alterações de interface).
