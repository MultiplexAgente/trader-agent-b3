# AUDITORIA TÉCNICA COMPLETA DE VISIBILIDADE E CAPTURA DE DADOS — TRADER AGENT B3 × PROFIT PRO

**Data/Hora da Auditoria em Tempo Real:** `01/12/2026` entre `14:55:30` e `15:00:56` (horário da plataforma ProfitPro / BRT) — `17:55:30Z` a `18:01:10Z` (UTC)  
**Instância Inspecionada:** `ProfitPro - 5.0.4.42 - Registrado` (`profitchart.exe`, `PID 14556`, `HWND Principal 1771976`, resolução `1920×1020`)  
**Modo da Auditoria:** 100% Somente Leitura (zero envio de ordens, zero alteração de posição/stop/ambiente, zero alteração de layout ou foco)  
**Arquivo de Evidências Brutas:** `D:\Desenvolvimento\Projetos\trader-agent-b3\data\audit-profitpro-complete-evidence.json`  
**Capturas de Evidência Geradas em Disco `D:`:**
- Tela composta principal (em segundo plano sob o Antigravity IDE): `screenshots/live_snapshot.png`
- Gráfico 5M isolado sem obstrução (`TKoTMDIForm`, `HWND 460464`): `screenshots/audit_mdi_TKoTMDIForm.png`
- SuperDOM isolado (`TBookMDIForm`, `HWND 1444436`): `screenshots/audit_mdi_TBookMDIForm.png`
- Times & Trades isolado (`TTimesTradesForm`, `HWND 27068202`): `screenshots/audit_mdi_TTimesTradesForm.png`
- Volume at Price isolado (`TVolumeAtPriceForm`, `HWND 1837424`): `screenshots/audit_mdi_TVolumeAtPriceForm.png`
- Mapa de Fluxo / Livro Visual isolado (`TBookMapForm`, `HWND 3146428`): `screenshots/audit_mdi_TBookMapForm.png`
- Medidores de Agressão isolado (`TPowerMetersForm`, `HWND 722750`): `screenshots/audit_mdi_TPowerMetersForm.png`

---

## A. RESUMO EXECUTIVO (MÉTRICAS REAIS SOBRE OS 43 ITENS TESTADOS)

Foram inspecionados e testados individualmente **43 itens de informação** distribuídos entre os **19 indicadores do gráfico**, **7 abas do Times & Trades**, **9 fontes/métricas de Livro de Ofertas e Microestrutura** e **8 itens operacionais de Conta, Boleta, Ordens, Posição e Séries Multitemporais**:

| Métrica de Auditoria | Quantidade (`N / 43`) | Percentual Exato | Observação Técnica Comprovada |
| :--- | :---: | :---: | :--- |
| **Visíveis na plataforma (direta ou internamente nas janelas MDI abertas)** | `35 / 43` | **81,4%** | `19/43` (`44,2%`) visíveis na imagem principal e `16/43` (`37,2%`) abertos porém **encobertos por sobreposição interna** (`Mapa de Fluxo` e `Medidores de Agressão`). `8/43` (`18,6%`) estão em abas inativas, não carregados (Footprint) ou são séries internas. |
| **Efetivamente capturados pelo extrator atual (`toro-live-extractor.ps1`)** | `7 / 43` | **16,3%** | Apenas `Ativo (WINZ26)`, `OHLC 5M (com falha ocasional no Fch)`, `Preço Último DOM`, `Níveis Bid/Ask DOM (parcial)`, `Tipo de Conta (Simulador)` e `Estado Zerado da Boleta` (+ `VWAP` incorreta lendo campo `A`). **36 itens retornaram `0`, vazio ou falso-positivo nos 3 ciclos ao vivo.** |
| **Integrados aos módulos/núcleos internos (recebidos ou recalculados)** | `13 / 43` | **30,2%** | Inclui dados vindos do DOM/preço ao vivo + `EMA 9`, `EMA 21`, `ATR 14`, `IFR/RSI 9`, `Séries 15M/5M/2M` e `7` métricas derivadas de microestrutura calculadas internamente. |
| **Validados sem divergência contra os valores exibidos no ProfitPro** | `4 / 43` | **9,3%** | Apenas `Ativo/Contrato (WINZ26)`, `Preço Último do SuperDOM (176.180 -> 176.205)`, `Conta Simulador` e `Posição Aberta = Zerado` bateram 100% nos 3 ciclos sem erro numérico. Até o `Fch` do candle apresentou divergência de `+236 pts` em 2 de 3 amostras por erro de OCR. |

### Distribuição pela Classificação Obrigatória (Seção 9)

| Classificação | Critério | Contagem (`N / 43`) | Percentual |
| :--- | :--- | :---: | :---: |
| **VERDE** | Captura estruturada (não dependente de OCR/pixels), validada e atualizada em tempo real | **`0 / 43`** | **0,0%** |
| **AMARELO** | Captura parcial, aproximada, recalculada com limitações ou dependente de OCR/interface visual | **`12 / 43`** | **27,9%** |
| **VERMELHO** | Não capturado pelo agente (embora presente/aberto na plataforma) ou com falha/erro crítico de extração | **`29 / 43`** | **67,4%** |
| **CINZA** | Recurso não carregado na tela atual ou aba fechada/não comprovável sem intervenção | **`2 / 43`** | **4,7%** |

> **Conclusão Executiva Direta:** Hoje o Trader Agent B3 **NÃO possui nenhuma fonte de mercado em classificação VERDE (acesso programático estruturado)**. Toda a leitura do ProfitPro passa por captura de tela da janela principal (`PrintWindow` em `TProfitChartForm`) seguida de OCR (`Windows.Media.Ocr`). Na disposição real atual da tela do usuário, **duas janelas flutuantes internas (`Mapa de Fluxo / Livro Visual` e `Medidores de Agressão 15m`) cobrem metade do gráfico de 5 minutos, 90% do Times & Trades e 85% do Volume at Price**, fazendo o extrator atual zerar **quase todos os indicadores técnicos, volume financeiro, saldo de agressão, Cumulative Delta, corretoras e stop offset**.

---

## 1. INSPEÇÃO REAL DO PROFIT PRO ABERTO

Inspeção executada sobre `PID 14556` (`C:\Users\antho\AppData\Roaming\Nelogica\Profit\profitchart.exe`) sem alterar foco (`isProfitForeground: false` — o Antigravity IDE estava em primeiro plano durante toda a captura):

- **Ativo selecionado e contrato negociado:** `WINZ26` (Mini Índice Ibovespa, vencimento Dezembro/2026). *(Nota: a barra superior global de pesquisa exibe `PETR4`, mas todas as 6 janelas operacionais internas estão vinculadas a `WINZ26`.)*
- **Timeframe do gráfico principal:** `5 Minutos` (`TKoTMDIForm` — título Win32: `"Ibovespa Mini - 5 Minuto(s) - 01/12/2026 14:55"`).
- **Preço atual observado durante a auditoria:** `176.240` (`14:55:30`), `176.180` (`14:57:55`), `176.205` (`14:58:07` e `14:58:17`), `176.375` (`15:00:56`).
- **6 Janelas MDI Abertas Simultaneamente dentro do `MDIClient` (`HWND 592216`):**
  1. **`TBookMDIForm` (`HWND 1444436`, `491×900`, título `"SuperDOM"`)**: Livro de ofertas vertical `WINZ26`, aba ativa `Preços` (abas inativas: `Profundidade`, `Gráfico`, `Ofertas`).
  2. **`TKoTMDIForm` (`HWND 460464`, `1295×717`, título `"Ibovespa Mini - 5 Minuto(s)"`)**: Gráfico de candles 5M com 15 estudos carregados + 3 subgráficos inferiores (`Cumulative Delta`, `Volume Financeiro`, `IFR (RSI) Estocástico`) + Boleta lateral `Chart Trading` (`Estrat. WIN`, `Stop Of. 150`, `Qtd 1`).
  3. **`TBookMapForm` (`HWND 3146428`, `1038×467`, título `"Mapa de Fluxo - WINZ26"`)**: Janela sobreposta no centro-inferior com abas `Livro Visual | Chart Trading | Volume At Market` + segunda Boleta lateral (`Estrat. <Nenhuma>`, `Stop Of. 150`, `Qtd 1`). **Sobreposta sobre os subgráficos do 5M, sobre o Times & Trades e sobre o Volume at Price.**
  4. **`TPowerMetersForm` (`HWND 722750`, `302×558`, título `"Medidores de Agressão - WINZ26"`)**: Medidor de pressão de `15 minutos` (`21,30k` compra vs `251,48k` venda às `14:58:17`). **Sobreposto sobre a margem esquerda das legendas do gráfico de 5M.**
  5. **`TTimesTradesForm` (`HWND 27068202`, `1110×323`, título `"Times && Trades"`)**: Vinculado a `WINZ26 1D` (`Hoje`), aba ativa **`Evolução no Tempo`** (gráfico temporal de saldo + ranking de corretoras `XP`, `UBS`, `Safra`, `Ideal`, `BTG`, `CM Capital`). **90% encoberto na tela principal pelo `TBookMapForm` e `TPowerMetersForm`.**
  6. **`TVolumeAtPriceForm` (`HWND 1837424`, `690×633`, título `"Volume at Price"`)**: Vinculado a `WINZ26 1D` (`Volume Quantidade | Hoje`), aba ativa **`Gráfico`** (abas inativas: `Tabela`, `Agressores`, `Agressores - Saldo`, `Resumo`). **85% encoberto na tela principal pelo `TBookMapForm`.**
- **Conta, Boletas e Posição:**
  - Conta ativa: `S Simulador 103042061 - Antony Nelson de Oliveira Both` (confirmada nas 3 boletas: SuperDOM, Gráfico 5M e Mapa de Fluxo).
  - Posição aberta no momento: **Zerado** (`Qtd -`, `Médio R$ 0,00`, `Res. Aberto 0,00`).
  - Resultado acumulado do dia no ProfitPro: **`R$ 7,00`** (`Res. do Dia R$ 7,00`).
  - Lote configurado nas boletas: `Qtd 1`, `Stop Of. 150` (`Estrat. WIN` na boleta do 5M).

---

## B. MATRIZ COMPLETA DOS 43 ITENS AUDITADOS (SEÇÕES 2, 3, 4 E 9)

### B.1. Auditoria Individual dos 19 Indicadores do Gráfico (Seção 2)

*Nota metodológica crucial comprovada por imagem:* Na captura da janela principal `TProfitChartForm` (`live_snapshot.png`), os itens 5 a 19 estavam parcial ou totalmente cobertos pelas janelas `Medidores de Agressão` e `Mapa de Fluxo`. A captura isolada do HWND `TKoTMDIForm` (`audit_mdi_TKoTMDIForm.png` às `15:00`) provou que quase todos estavam carregados no gráfico 5M por trás da sobreposição.

| # | Indicador | 1. Visível no Profit? | 2. Localiza Nome? | 3. Extrai Valor da Tela? | 4. Série Histórica? | 5. Tempo Real? | 6. Identifica Timeframe? | 7. Bate com o Profit? | 8. Método Atual | 9. Frequência / 10. Latência | Status |
| :-: | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :---: |
| 1 | **VWAP Diária (`VWAP D`)** | Sim (`178.376` às 14:58; `178.366` às 15:00) | Sim (`VWAP D`) | **Não** (`vwapDaily = 0`; OCR falha no fundo laranja e `vwap` lê `A 176.447`) | Não (`volume=0` nos candles live) | Não | Não (assume ativo) | **Não** (`176.447` vs `178.376`, erro `-1.929 pts`) | `PrintWindow` + OCR regex | ~2,5s / `2,18s–5,35s` | **VERMELHO** |
| 2 | **VWAP Ancorada (`09:00:00`)** | Sim (`178.376`) | Sim (`VWAP - A partir de...`) | **Falso-positivo** (`176.210` / `176.235` / `0` — pegou preço do DOM!) | Cálculo interno só se houver candles desde 09h | Não | Não | **Não** (`176.235` vs `178.376`, erro `-2.141 pts`) | `PrintWindow` + OCR regex | ~2,5s / `2,18s–5,35s` | **VERMELHO** |
| 3 | **SampleVWAP `[0,60]`** | Sim (`178.376 \| 177.306 \| 179.446`) | Sim (`SampleVWAP`) | **Não** (pílulas laranjas ignoradas pelo OCR -> `0`) | Não | Não | Não | **Não** (`0` vs `178.376`) | Regex em `toro-live-extractor.ps1` | ~2,5s / `2,18s–5,35s` | **VERMELHO** |
| 4 | **Bandas VWAP (`VWAP Band`)** | Sim em `TKoTMDIForm` (`178.960..176.582`; rótulo coberto na tela composta) | Não (rótulo coberto; sem parser dedicado) | **Não** (5 números soltos no `rawText`, não extraídos) | Cálculo interno falha em live (`volume=0`) | Não | Não | **Não** (`DADOS_INSUFICIENTES` no motor) | Inexistente no extrator; cálculo interno s/ vol | N/A | **VERMELHO** |
| 5 | **EMA 9 (`Média Móvel A [9]`)** | Sim em `TKoTMDIForm` (`176.381`), **oculto na tela principal** por `TBookMapForm` | Não (coberto na tela principal) | **Não da tela** (`ema9 = 0` nos 3 ciclos); **recalculado internamente** | Sim (`live-candles.json` -> `22` barras 5M) | Sim (via close 1M) | Sim (recalcula 15M/5M/2M) | **Parcial** (contaminado por salto OCR `+236 pts` no `Fch`) | Recálculo matemático JS sobre OCR de preço | ~2,5s / `2,18s–5,35s` | **AMARELO** |
| 6 | **EMA 21 (`Média Móvel A [21]`)** | Sim em `TKoTMDIForm` (`176.930`), **oculto na tela principal** | Não (coberto na tela principal) | **Não da tela** (`ema21 = 0`); **recalculado em 2M e 5M** (insuficiente em 15M: `9/21` barras) | Parcial (`22` barras 5M; só `9` em 15M) | Sim (via close 1M) | Sim (2M/5M; 15M incompleto) | **Parcial** (sujeito a gaps e erro OCR no `Fch`) | Recálculo matemático JS sobre OCR de preço | ~2,5s / `2,18s–5,35s` | **AMARELO** |
| 7 | **Frasson ATR** | Sim em `TKoTMDIForm` (`177.471 \| 176.044`), **oculto na tela principal** | Não (coberto na tela principal) | **Não da tela** (`atrUpper=0, atrLower=0`); **ATR(14) recalculado em 5M** | Sim (`22` barras 5M >= 15 mínimas) | Sim (recalculado) | Sim (5M) | **Parcial** (`high` inflado em `+126 pts` pelo erro `Fch/A`) | Recálculo matemático JS (`technical-matrix.js`) | ~2,5s / `2,18s–5,35s` | **AMARELO** |
| 8 | **Volume Profile (`Automático 64%`)** | Sim (histograma cinza + painel UIA `Volume Profile Automático (64%)`) | Apenas via árvore UIA (`Name`), não usado pelo extrator | **Não** | Em replay usa `candles-1m-win-real.json`; em live **`volume = 0`** | Não em live | Não da tela | **Não** (live sem volume por barra) | Sem extrator; cálculo JS exige volume > 0 | N/A | **VERMELHO** |
| 9 | **POC (Point of Control)** | Sim visualmente no gráfico (`179.780` no eixo Y, sem texto `"POC"`) | Não | **Não** | Não em live (`volume = 0`) | Não em live | Não | **Não** (motor cai em fallback `currentPrice` ou bloqueia) | Sem extrator da tela | N/A | **VERMELHO** |
| 10 | **VAH (Value Area High)** | Sim visualmente (`180.588` no eixo Y, sem texto `"VAH"`) | Não | **Não** | Não em live (`volume = 0`) | Não em live | Não | **Não** | Sem extrator da tela | N/A | **VERMELHO** |
| 11 | **VAL (Value Area Low)** | Sim visualmente (`177.012` no eixo Y, sem texto `"VAL"`) | Não | **Não** | Não em live (`volume = 0`) | Não em live | Não | **Não** | Sem extrator da tela | N/A | **VERMELHO** |
| 12 | **TPO Profile (`30 minutos`)** | Sim em `TKoTMDIForm` (letras `A..L` + legenda oculta na tela composta) | Não | **Não** | Não | Não | Não | **Não** (inexistente no código) | Não implementado | N/A | **VERMELHO** |
| 13 | **Cumulative Delta** | Sim em `TKoTMDIForm` (`-228.329,00`), **totalmente coberto** na tela principal | Não (subgráfico coberto por `TBookMapForm`) | **Não** (`cumulativeDeltaNumeric = 0` nos 3 ciclos) | Não em live (`cumDelta = 0`) | Não na disposição atual | Não | **Não** (`0` vs `-228.329,00`) | OCR regex (bloqueado por sobreposição) | N/A (0 lido) | **VERMELHO** |
| 14 | **Vol. Agressão Compradora (`TR Compra`)** | Parcial na tela principal (`...são - Compra 27.245,00`; prefixo coberto por `TPowerMetersForm`) | Falhou nos 3 ciclos (`Agre` coberto -> OCR leu `são - Çompiá`) | **Não nos 3 ciclos atuais** (`candleBuyAggression = 0`) | `buyerVolume = 0` em `live-candles.json` | Intermitente (só se nada cobrir o rótulo) | Apenas do gráfico visível | **Não** (`0` vs `27.245`) | OCR regex frágil a sobreposição parcial | ~2,5s / falhou 3/3 | **VERMELHO** |
| 15 | **Vol. Agressão Vendedora (`TR Venda`)** | Sim em `TKoTMDIForm` (`8.699,00`), **totalmente coberto** por `TBookMapForm` | Não (coberto) | **Não** (`candleSellAggression = 0`) | `sellerVolume = 0` em `live-candles.json` | Não na disposição atual | Não | **Não** (`0` vs `8.699`) | OCR regex + identidade algébrica (bloqueada) | N/A (0 lido) | **VERMELHO** |
| 16 | **Saldo de Agressão (`TR Saldo`)** | Parcial (`...são - Saldo -3.505,00`; prefixo coberto por `TPowerMetersForm`) | Falhou nos 3 ciclos (`Agre` coberto -> OCR leu `são - Salda`) | **Não nos 3 ciclos atuais** (`candleDeltaSaldo = 0`) | `candleDelta = 0` em `live-candles.json` | Intermitente | Apenas do gráfico visível | **Não** (`0` vs `-3.505`) | OCR regex frágil a sobreposição | ~2,5s / falhou 3/3 | **VERMELHO** |
| 17 | **Volume Financeiro** | Sim em `TKoTMDIForm` (`1.649.083.931,00` / `1,70B`), **coberto** na tela principal | Não (subgráfico coberto por `TBookMapForm`) | **Não** (`financialVolume = 0` nos 3 ciclos) | `openFinVol = 0`, `volume = 0` nos candles live | Não na disposição atual | Não | **Não** (`0` vs `R$ 1,649B`) | OCR regex (bloqueado por sobreposição) | N/A (0 lido) | **VERMELHO** |
| 18 | **IFR / RSI** | Na tela há `IFR (RSI) Estocástico` (não IFR 9 puro), coberto por `TBookMapForm` | Não | **Não da tela** (`rsi = 0`); **IFR(9) Wilder recalculado internamente** | Sim (`22` barras 5M) | Sim (recalculado sobre candles 5M) | Sim (5M interno) | **Parcial** (indicador interno difere do Estocástico RSI da tela e sofre erro OCR no `Fch`) | Recálculo matemático JS (`technical-matrix.js`) | ~2,5s / `2,18s–5,35s` | **AMARELO** |
| 19 | **Estocástico (`IFR Estocástico`)** | Sim em `TKoTMDIForm` (`0,97`, bandas `0,80/0,20`), **coberto** na tela principal | Não | **Não** | Não | Não | Não | **Não** (inexistente no extrator e no motor) | Não implementado | N/A | **VERMELHO** |

---

### B.2. Auditoria Completa do Times & Trades (`TTimesTradesForm` — Seção 3)

A janela `TTimesTradesForm` (`HWND 27068202`) está aberta no ProfitPro com **7 abas inferiores**: `Negócios | Ordem Original | Compradores | Vendedores | Total | Saldo | Evolução no Tempo`. No momento da auditoria, **apenas a aba `Evolução no Tempo` está selecionada**, e a janela está **90% encoberta** na tela principal por `Mapa de Fluxo` e `Medidores de Agressão`.

| # | Aba / Informação do Times & Trades | Visível na Tela Principal? | Visível via `PrintWindow(TTimesTradesForm)`? | Capturado pelo Extrator? | Chega ao Motor / IA? | Simultâneo sem Trocar Aba? | Status |
| :-: | :--- | :--- | :--- | :--- | :--- | :--- | :---: |
| 20 | **Aba `Negócios`** (Horário, Preço, Qtd, Vol. Fin., Agressor Comprador/Vendedor, Corretoras de cada trade) | Não (aba inativa + janela coberta) | **Não** (aba inativa; `PrintWindow` só renderiza a aba ativa) | **Não** (`timesAndTradesRows: []`) | Não (`INDISPONIVEL_JANELA_COBERTA`) | **Não via tela/OCR** (exige janela separada ou `ProfitDLL` `SetTradeCallback`) | **VERMELHO** |
| 21 | **Aba `Ordem Original`** (Lotes institucionais agregados por ordem mãe) | Não (aba inativa) | **Não** (aba inativa) | **Não** | Não (sem modelo de Ordem Original) | **Não** | **VERMELHO** |
| 22 | **Aba `Compradores`** (Participação compradora por corretora) | Não (aba inativa) | **Não** (aba inativa) | **Não** | Não | **Não** | **VERMELHO** |
| 23 | **Aba `Vendedores`** (Participação vendedora por corretora) | Não (aba inativa) | **Não** (aba inativa) | **Não** | Não | **Não** | **VERMELHO** |
| 24 | **Aba `Total`** (Concentração total de volume por intermediário) | Não (aba inativa) | **Não** (aba inativa) | **Não** | Não | **Não** | **VERMELHO** |
| 25 | **Aba `Saldo`** (Saldo líquido e preço médio por corretora) | Apenas 1 linha vazando no canto inferior (`CM Capital`) | **Parcial** (a aba ativa `Evolução no Tempo` exibe à direita a grade `Corretora \| % \| Vol. Fin. \| Vol. Qtd \| Média`: `XP 16,12% +39.886`, `UBS 11,93% +29.534`, `Safra 6,42% -15.893`, `Ideal 5,90% -14.605`, `BTG 3,48% +8.606`) | **Não** (extrator não captura `TTimesTradesForm` nem possui parser de corretoras) | Não (nenhum núcleo consome saldo de corretoras hoje) | Parcial (top 6 corretoras aparecem junto com `Evolução no Tempo`, mas não capturadas hoje) | **VERMELHO** |
| 26 | **Aba `Evolução no Tempo`** (Curva temporal do saldo das corretoras + cabeçalho diário `5.381.447` negócios) | Apenas eixo X vazando (`09:03..13:35`) | **Sim, 100% nítida** em `audit_mdi_TTimesTradesForm.png` | **Não** | Não | Não com as abas `Negócios`/`Ordem Original` na mesma janela | **VERMELHO** |

---

### B.3. Auditoria do Livro de Ofertas, Fluxo e Microestrutura (Seção 4)

| # | Fonte / Métrica de Microestrutura | Visível no Profit? | Capturado pelo Extrator? | Recebido pelo Motor / IA? | Validado Contra a Fonte? | Método Atual / Limitação Real | Status |
| :-: | :--- | :--- | :--- | :--- | :--- | :--- | :---: |
| 27 | **SuperDOM — Níveis de Preço e Quantidade (`Bid / Ask / Spread / Profundidade L1–L10`)** | Sim (`TBookMDIForm`, desobstruído à esquerda) | **Sim, parcial via OCR 2x** (`5 a 10` níveis por ciclo) | **Sim** (`market-perception-engine.js` -> `decision-engine.js`) | **Parcial**: na Amostra 3 (`14:58:17`), a tela exibia `Bid 176.205 (65), 176.200 (214)` e `Ask 176.210 (56), 176.215 (149)` (spread real = `5 pts`), mas o OCR perdeu `176.205`/`176.210` e leu `176.200 x 1` vs `176.215 x 149` (spread aparente = `15 pts`!) | **Leitura de imagem do book (OCR 2x)** — não é feed estruturado L2; perde linhas em destaque cinza/verde na transição do preço | **AMARELO** |
| 28 | **SuperDOM — Preço Último (`domLastPrice`)** | Sim (`176.180` -> `176.205`) | **Sim (`176.180`, `176.205`, `176.205`)** | **Parcial** (só usado se `closeVal == 0`; não impediu `closeVal = 176.446`!) | **Sim (100% exato nos 3 ciclos no extrator, `0 pts` de erro)**, mas dependente de OCR | OCR 2x no topo do SuperDOM | **AMARELO** |
| 29 | **SuperDOM — Agressão da Sessão & Nº de Negócios (`55,38k 40% \| 60% 81,91k`, `53.588` neg.)** | Sim | **Falhou nos 3 ciclos** (`sessionTradesCount = 0`, `sessionBuyAggressionContracts = 0`) | Não recebeu (`0`) | **Não** (OCR leu `584sB 53588` e `(81.910`, quebrando a regex) | OCR 2x | **VERMELHO** |
| 30 | **Livro de Ofertas — Abas `Profundidade` e `Ofertas` (ordens individuais / corretoras na fila)** | Não (abas inativas no rodapé do SuperDOM) | **Não** | Não (sem inserções/cancelamentos por ordem individual; fila é inferida apenas por variação agregada de quantidade OCR) | Não comprovado (aba fechada) | Exigiria aba `Ofertas` dedicada ou `ProfitDLL` (`SetOfferBookCallback`) | **CINZA** |
| 31 | **Mapa de Fluxo / Livro Visual (`TBookMapForm`)** | Sim (janela central aberta, `176.205,00`) | **Não** | Não | **Não** (renderização puramente gráfica de faixas de calor sem tabela numérica) | Inviável por OCR para histórico denso | **VERMELHO** |
| 32 | **Volume at Price / Volume At Market (`TVolumeAtPriceForm`)** | 85% coberto na tela principal; **100% visível em `PrintWindow(TVolumeAtPriceForm)`** (`176.375: 12,95k`) | **Não** (extrator não lê `TVolumeAtPriceForm`) | Não (`volumeByPrice` ficou `INDISPONIVEL`) | **Não** | Corrigível parcialmente lendo HWND `TVolumeAtPriceForm`, ou via `ProfitDLL` | **VERMELHO** |
| 33 | **Gráfico Tape Reading / Footprint (Cluster)** | **Não carregado na plataforma** (gráfico está em Candles 5M) | **Não** | Motor possui matriz `footprintCluster`, mas sem fluxo incremental ficou `INDISPONIVEL` | Não aplicável à tela atual | Recurso não aberto no ProfitPro | **CINZA** |
| 34 | **Medidores de Pressão (`TPowerMetersForm` — `15 minutos`: `21,30k` vs `251,48k`)** | Sim (janela flutuante aberta) | **Não** (texto `21,30k` / `251,48k` cai no `rawText`, mas sem parser) | Não | **Não** | Sem parser em `toro-live-extractor.ps1` | **VERMELHO** |
| 35 | **Métricas Derivadas (OFI, Microprice, Imbalance, Sweeps, Replenishment, Velocity, Absorção, Exaustão)** | Calculadas pelo agente | **7 de 20 ativas** (`dom`, `bidAskImbalance`, `orderFlowImbalanceOFI`, `microprice`, `liquiditySweeps`, `exhaustion`, `spreadDynamics`, `queueDynamics`); **12 indisponíveis** (`absorption`, `replenishment`, `tradeVelocity`, etc.) por falta de agressão incremental | **Sim** (`decision-engine.js` aplica veto de spread >= 3 ticks e veto de absorção) | **Parcial** — matematicamente corretas, mas **derivadas de OCR de imagem do SuperDOM ( ~2,5s )** e **não de eventos tick-a-tick reais do book**; quando o OCR perdeu o nível `176.205`/`176.210`, inflou o spread para `3 ticks`! | Cálculo sobre snapshots OCR (~0,3–0,4 Hz), não evento L2 nativo | **AMARELO** |

---

### B.4. Auditoria de Conta, Boleta, Ordens, Posição e Multitemporal (Seções 1 e 5)

| # | Item Operacional / Multitemporal | Visível no Profit? | Capturado pelo Extrator? | Recebido pelo Motor / IA? | Validado Contra a Fonte? | Método Atual / Observação | Status |
| :-: | :--- | :--- | :--- | :--- | :--- | :--- | :---: |
| 36 | **Ativo e Contrato (`WINZ26`)** | Sim | **Sim (`WINZ26` em 3/3 ciclos)** | **Sim** (normalizado `WIN`, trava contra operação em ativo trocado) | **Sim (100% nos 3 ciclos)**, porém via OCR | OCR de cabeçalho | **AMARELO** |
| 37 | **Candles OHLC 5M e Preço Atual (`Abr / Máx / Mín / Fch`)** | Sim (`Abr 176.315 Máx 176.320 Mín 176.115 Fch 176.210 A 176.446`) | **Parcial**: Amostra 2 leu `176.205` exato; **Amostras 1 e 3 leram `A 176.446` como `Fch` (`+236 pts` de erro!)** | **Sim** (`live-market-feed.js` -> todos os módulos) | **Divergência crítica detectada (`+236 pts` em 2/3 amostras)** | Regex fallback `$mAfterMin` / `$mFch` capturou o valor após `"A "` quando `"Fch 176.210"` falhou no OCR | **AMARELO** |
| 38 | **Conta Selecionada (`Simulador 103042061`)** | Sim | **Sim para tipo (`SIMULADOR` 3/3)**; código numérico lido com ruído (`1m42061`) | **Sim** (`environment-manager.js` -> Core 6 Risco) | **Sim para distinção Simulador vs Real**, via OCR | OCR regex `\bSim(?:ulador)?` | **AMARELO** |
| 39 | **Quantidade Configurada na Boleta (`Qtd 1`)** | Sim (`Qtd 1` nas 3 boletas) | **Não** (extrator não lê o campo `Qtd` de envio da boleta) | Motor usa `approvedContracts = 1` de `operational-environment.json` (se o usuário mudar `Qtd` na boleta do Profit para `2` ou `5`, o agente **não detecta** antes de clicar `C Mercado`!) | **Não validado contra a boleta** | Risco operacional real se o lote da boleta no Profit divergir de `1` | **VERMELHO** |
| 40 | **Posição Aberta (`Qtd -`, `Médio R$ 0,00`)** | Sim (Zerado) | **Sim (`hasOpenPosition: false, openPositionQty: 0` em 3/3 ciclos)** | **Sim** (`engine.js`, `execution-router.js`, `safety-watchdog.js`) | **Sim no estado zerado**, via recorte OCR 2x `live_boleta_2x.png` | OCR 2x da boleta lateral | **AMARELO** |
| 41 | **Stops, Alvos OCO e Ordens Pendentes (`Estrat. WIN`, `Stop Of. 150`)** | Sim (`Stop Of. 150` e `Estrat. WIN` visíveis) | **Falhou nos 3 ciclos** (`hasStopProtection: false, stopOffsetPts: 0`); Lista de Ordens não capturada | Código existe em `engine.js`, mas recebeu `false / 0` | **Não** (`false / 0` vs `Stop Of. 150` visível na boleta, pois OCR separou `Stop Of.` e `150` em linhas distantes) | OCR regex falhou no layout multi-coluna da boleta | **VERMELHO** |
| 42 | **Resultado Financeiro (`Res. Aberto 0,00` / `Res. do Dia R$ 7,00`)** | Sim (`R$ 7,00`) | **Falhou nos 3 ciclos** (`dayPnlText: ""` mesmo com `R$ 7,00` no final do `rawText`) | **Não** (`riskManager` calcula PnL apenas internamente e ignora `dayPnlText`) | **Não** (`""` vs `R$ 7,00`) | Regex exige adjacência imediata `Res. do Dia <valor>`; não integrado ao Risco | **VERMELHO** |
| 43 | **Construção Multitemporal (`15M` contexto / `5M` decisão / `2M` gatilho)** | Independente do timeframe visual (resampling interno de `1M`) | **Parcial**: `99` barras `1M` acumuladas -> `9` barras `15M`, `22` barras `5M`, `51` barras `2M` (`0` duplicatas, `0` inversões, `isClosed` correto) | **Sim** (`decision-engine.js`, `contextual-technical-analyzer.js`, `strategy-manager.js`) | **Parcial**: possui **3 lacunas intradiárias** (períodos em que o coletor não rodou), **`volume = 0`** em 100% das barras live, histórico `15M` curto (`9 < 28` barras p/ ADX) e contaminação pelo salto OCR de `+236 pts` | Acúmulo local em `data/live-candles.json` sem backfill histórico do dia | **AMARELO** |

---

## C. EVIDÊNCIAS VERIFICÁVEIS E TESTE EM TEMPO REAL (SEÇÕES 5, 6 E 7)

### C.1. Comparação Direta: Valores Exibidos no ProfitPro vs Recebidos pelo Agente (3 Ciclos Consecutivos)

Durante o acompanhamento ao vivo (`17:57:57Z` a `17:58:19Z` / relógio ProfitPro `14:57:55` a `14:58:17`), com o **Antigravity IDE sobreposto em primeiro plano** (`foregroundWindow: "trader-agent-b3 - Antigravity IDE"`, `isProfitForeground: false`), foram registradas as seguintes leituras reais:

| Ciclo | Horário Captura (UTC) | Horário Fonte (Profit DOM) | Campo Auditado | Valor Exibido no ProfitPro (`live_snapshot.png`) | Valor Recebido pelo Agente (`marketData`) | Diferença Encontrada | Latência Extrator / Ciclo Node |
| :-: | :--- | :--- | :--- | :---: | :---: | :---: | :---: |
| **#1** | `17:57:57.691Z` | `14:57:55` | Preço Último (DOM) | `176.180` | `176.180` (`domLastPrice`) | **`0 pts` (Exato)** | `2.182 ms` / `3.654 ms` |
| **#1** | `17:57:57.691Z` | `14:57:55` | Candle 5M `Fch` (`close`) | `176.180` (com `A 176.456`) | **`176.456`** (`candle.close`) | **`+276 pts` (ERRO OCR: leu `A` como `Fch`)** | `2.182 ms` / `3.654 ms` |
| **#1** | `17:57:57.691Z` | `14:57:55` | `VWAP Ancorada 09:00` | `178.385` | **`176.210`** | **`-2.175 pts` (ERRO OCR: leu preço do DOM)** | `2.182 ms` / `3.654 ms` |
| **#2** | `17:58:12.961Z` | `14:58:07` | Preço Último / Candle `Fch` | `176.205` | `176.205` (`close` e `domLastPrice`) | **`0 pts` (Exato)** | `5.347 ms` / `13.213 ms` |
| **#2** | `17:58:12.961Z` | `14:58:07` | `VWAP` (`marketData.vwap`) | `VWAP D 178.376` / `VWAP S 178.609` | **`176.447`** (leu `A 176.447` do candle) | **`-1.929 pts` (Confundiu `A` do cabeçalho com VWAP)** | `5.347 ms` / `13.213 ms` |
| **#3** | `17:58:19.941Z` | `14:58:17` | Preço Último (DOM) | `176.205` | `176.205` (`domLastPrice`) | **`0 pts` (Exato)** | `2.968 ms` / `4.965 ms` |
| **#3** | `17:58:19.941Z` | `14:58:17` | Candle 5M `Fch` (`close`) | `176.210` (com `A 176.446`) | **`176.446`** (`candle.close`) | **`+236 pts` (ERRO OCR: leu `A` como `Fch`)** | `2.968 ms` / `4.965 ms` |
| **#3** | `17:58:19.941Z` | `14:58:17` | Melhor Bid × Melhor Ask | `176.205 (65)` × `176.210 (56)` (spread `5 pts`) | `176.200 (1)` × `176.215 (149)` (spread `15 pts`) | **Perdeu L1 Bid e L1 Ask; erro de fila `1` vs `214`** | `2.968 ms` / `4.965 ms` |
| **#3** | `17:58:19.941Z` | `14:58:17` | `TR Compra / Saldo / Venda` | `27.245` / `-3.505` / `30.750` (oculta) | `0` / `0` / `0` | **Perda de 100% dos dados de agressão** | `2.968 ms` / `4.965 ms` |
| **#3** | `17:58:19.941Z` | `14:58:17` | `Stop Of.` / `Res. do Dia` | `150 pts` / `R$ 7,00` | `0 pts` / `""` | **Perda de 100% do Stop Offset e PnL diário** | `2.968 ms` / `4.965 ms` |

### C.2. Comportamento Sob Sobreposição Externa vs Sobreposição Interna vs Janela Minimizada

1. **Outras aplicações sobrepostas ao ProfitPro (ex.: navegador ou IDE em primeiro plano):**
   - **FUNCIONA para `PrintWindow`:** Comprovado ao vivo com `isProfitForeground: false` (`Chrome_WidgetWin_1` em primeiro plano). A API `PrintWindow(hWnd, hdc, PW_RENDERFULLCONTENT=2)` captura o buffer DWM do ProfitPro sem trazê-lo para frente.
2. **Janelas internas (MDI) do próprio ProfitPro sobrepostas umas às outras:**
   - **FALHA no extrator atual (`toro-live-extractor.ps1`)**, pois ele captura apenas o `HWND` raiz `TProfitChartForm` (`1920×1020`), onde `TBookMapForm` e `TPowerMetersForm` tapam o gráfico `5M`, o `Times & Trades` e o `Volume at Price`.
   - **DESCOBERTA TÉCNICA COMPROVADA NESTA AUDITORIA:** Ao executar `PrintWindow(childHwnd, hdc, 2)` diretamente nos HWNDs filhos (`TKoTMDIForm`, `TTimesTradesForm`, `TVolumeAtPriceForm`, `TBookMDIForm`), o Windows renderizou **100% de cada janela interna completamente limpa e sem qualquer obstrução das janelas que estavam por cima** (`screenshots/audit_mdi_*.png`)!
3. **Quando o ProfitPro está minimizado (`IsIconic(hWnd) == true`):**
   - `PrintWindow` **NÃO atualiza superfícies GDI minimizadas** no Windows. Hoje `toro-live-extractor.ps1` (linha 56) contorna isso chamando `ShowWindow(hWnd, 3)` (forçando a restauração/maximização da janela na tela do usuário). Apenas uma interface programática (`RTD` / `ProfitDLL`) funciona genuinamente com o ProfitPro minimizado sem restaurar janela.

### C.3. Auditoria das Interfaces Técnicas Investigadas (Seção 6)

| Mecanismo Investigado | Resultado Empírico no Computador Auditado |
| :--- | :--- |
| **1. COM RTD Oficial (`RTDTrading.RtdServer`)** | **Registrado no Windows** (`CLSID {272D2E65-05FB-4500-BD7B-5905D5B0A1B8}` -> `profitchart.exe`), **porém inoperante no teste direto (`HRESULT 0x80080005 CO_E_SERVER_EXEC_FAILURE`)**. Isso ocorre quando a exportação RTD/DDE não está ativa/habilitada na sessão do ProfitPro ou há bloqueio de fábrica COM entre níveis de integridade/instância única do `profitchart.exe`. Quando ativado via Excel/RTD ou ponte compatível, fornece `ULT, ABE, MAX, MIN, FEC, VOL, FIN, NEG, OCP, OVD, QCP, QVD, HOR` em tempo real sem depender da tela — mas **não fornece** indicadores do gráfico, corretoras, todas as abas do T&T nem profundidade completa. |
| **2. `ProfitDLL.dll` / `ProfitDLL64.dll` (API Oficial Nelogica)** | **Ausente no disco** (`profitDllFilesFound: []` em `AppData\Roaming\Nelogica\Profit`). É a **única interface oficial da Nelogica** que entrega via callbacks C/nativos em sub-milissegundo: *Times & Trades completo negócio a negócio com corretoras compradora/vendedora (`SetTradeCallback`), Livro de Preços L2 (`SetPriceBookCallback`), Livro de Ofertas por ordem (`SetOfferBookCallback`), Candles históricos e tempo real (`GetHistoryTrades`), Conta, Posição, Ordens e Roteamento*, 100% imune a janelas minimizadas ou abas inativas. Exige download/contratação da chave de API no ProfitPro. |
| **3. Windows UI Automation (`System.Windows.Automation`)** | Testado ao vivo: retornou **`374` elementos**, mas **0 valores de mercado (`valueElements: []`)**. Expõe apenas nomes de janelas/painéis Delphi (`TKoTMDIForm`, `TTimesTradesForm`, `TVolumeAtPriceForm`, `TBookMDIForm`, `Volume Profile Automático (64%)`) e botões de barra de ferramentas. Os preços, livro, T&T e indicadores são desenhados via *custom paint* GDI/Direct2D sem expor células de texto à acessibilidade. |
| **4. NTSL (Nelogica Trading System Language)** | Pasta `strategy/` existe na instalação do ProfitPro, mas NTSL nativo no Profit não possui função oficial de escrita livre em socket/arquivo arbitrário externo em tempo real (apenas plotagem/coloração/automação interna Nelogica). |
| **5. `PrintWindow` por Janela Filha MDI + OCR Regional** | **Comprovado funcional nesta auditoria** para eliminar 100% do problema de sobreposição entre janelas internas abertas, embora continue limitado a `~2–5s` de latência, sensível a cores de pílulas (ex.: fundo laranja da VWAP) e incapaz de ler abas inativas da mesma janela. |

---

## 8. RASTREAMENTO NOS 6 NÚCLEOS DE INTELIGÊNCIA DO TRADER AGENT B3

Auditoria real do objeto `sixCoresAudit` gerado em `data/audit-profitpro-complete-evidence.json`:

| Núcleo de Inteligência | Módulos Responsáveis | Variáveis que Efetivamente Recebe Hoje (em modo `LIVE`/`SIMULATION`) | Variáveis Ausentes / Degradadas Hoje |
| :--- | :--- | :--- | :--- |
| **1. Quantitativo** | `statistical-engine.js`, `technical-matrix.js`, `contextual-technical-analyzer.js`, `strategy-manager.js`, `decision-engine.js` | `currentPrice`, séries `15M` (`9` barras), `5M` (`22` barras), `2M` (`51` barras) derivadas de `live-candles.json`; `EMA 9/21` (2M/5M), `ATR(14)` (5M), `IFR/RSI(9)` (5M). Bloqueou entrada corretamente (`52% < 55%`). | **Sem `Volume`, `POC`, `VAH`, `VAL` e `VWAP Bands` reais** em candles live (`volume=0`); `STRAT_WIN_BREAKOUT_VAH_VAL` cai em `vah = currentPrice` ou fica cego para o perfil real; `ADX 15M` e `RAVI(65,7)` em `DADOS_INSUFICIENTES` por falta de backfill histórico do dia (`9/28` e `22/65` barras); `close` contaminado pelo erro OCR `Fch/A` (`+236 pts`). |
| **2. Machine Learning** | `ai-governance-registry.js`, `probability-filter-manager.js` | `vwapDistNorm`, `emaSpreadNorm`, `rsiDirectional`, `raviStrength`, `flowAlignment` via `predictWithExplanation()`. | Modelo `B3_5M_DIRECTIONAL` retornou `available: false, calibratedProbabilityPct: null` na sessão live por aguardar retreinamento/promoção OOS; além disso `flowAlignment` entrou neutro (`50%`) porque a agressão da tela veio `0`. |
| **3. Reinforcement Learning** | `rl-policy-agent.js`, `agent-learning-memory.js` | `stateKey` (`WIN\|STRAT_CONFLUENCIA_TECNICA\|CONSOLIDACAO_LATERAL\|BUY\|ATR_NORMAL`), `qExecute: 0.9875`, `visits: 2`. | Recebe `volRange: 'ATR_NORMAL'` fixo em `decision-engine.js` (linha 307) em vez do `atrPercentile` real, e não recebe desequilíbrio do DOM nem saldo de corretoras no estado RL. |
| **4. Microestrutura** | `market-perception-engine.js`, `capacity-scaler.js` | **Recebe `7/20` métricas ativas**: `dom`, `bidAskImbalance`, `orderFlowImbalanceOFI`, `microprice`, `liquiditySweeps`, `exhaustion`, `spreadDynamics`, `queueDynamics` + `realizedVolatility` e `keltnerChannels`. Aplica veto em `decision-engine.js`. | **`13/20` métricas `INDISPONIVEL`** (`timesAndTrades`, `aggression`, `delta`, `footprintCluster`, `volumeByPrice`, `tradeVelocity`, `tradeSizeDistribution`, `largeTradeDetection`, `replenishment`, `absorption`, `volumeProfileReal`) porque T&T está em aba inativa/coberta e `TR Agressão` zerou por sobreposição; `8/10` complementares `INDISPONIVEL` (`openingRange`, `initialBalance`, `PDH/PDL`, `overnightGap`, `RVOL`) por ausência de backfill intradiário desde `09:00` e dia anterior em `live-candles.json`. |
| **5. Macro e Notícias** | `macro-radar.js`, `intermarket-intelligence.js` | `macroLockout: false`, `winBias: 58`, `wdoBias: 0`, correlação móvel `WIN×WDO` quando há candles de ambos. | Na sessão live, `liveMarketFeed` só acumula o ativo visível (`WIN`), deixando `WDO` vazio (`0` barras live), de modo que a correlação `WIN×WDO` em tempo real não tem par `WDO` simultâneo! |
| **6. Gestão de Risco e Vigilância** | `risk-manager.js`, `safety-watchdog.js`, `environment-manager.js`, `institutional-oms-ems.js`, `execution-router.js` | `environmentValidation: CONFIRMADO (SIMULATION)`, `hasOpenPosition: false`, `cooldownActive`, `circuitBreakerTripped`, `userStopConfig (200 pts)`. | **Não recebe `Qtd` configurada na boleta**, **não recebeu `Stop Of. 150`** (`hasStopProtection: false` por falha de regex multi-coluna — enquanto o agente assume `200 pts` fixos mas a boleta do usuário está em **`Stop Of. 150`**!), e **não recebe `Res. do Dia R$ 7,00`** do ProfitPro para reconciliar o limite diário de perda com o saldo real da corretora. |

---

## D. SÍNTESE DAS FALHAS CRÍTICAS DESCOBERTAS NA AUDITORIA

1. **Divergência Grave de Preço (`+236 pts` a `+276 pts`) entre `Fch` e `A` no Cabeçalho 5M:** Em 2 dos 3 ciclos auditados, o OCR falhou ao ler `Fch 176.210` e capturou o número após `A ` (`176.446` / `176.456`), corrompendo o `close` e o `high` dos candles `1M`, `2M`, `5M` e `15M` em `live-candles.json`, apesar de o SuperDOM ao lado informar `176.205` cravado.
2. **Cegueira por Sobreposição Interna de Janelas MDI (`16` itens perdidos):** `toro-live-extractor.ps1` captura apenas `TProfitChartForm`. Como `Mapa de Fluxo` e `Medidores de Agressão` sobrepõem o gráfico `5M`, o `Times & Trades` e o `Volume at Price`, o extrator zerou `EMA 9`, `EMA 21`, `Frasson ATR`, `Cumulative Delta (-228.329)`, `Volume Financeiro (1,65B)`, `TR Compra/Venda/Saldo`, `IFR Estocástico (0,97)`, `Volume at Price` e `Evolução no Tempo / Corretoras`.
3. **Falha de OCR em Pílulas Coloridas de VWAP (`-1.929 pts` a `-2.175 pts` de erro):** Os valores de `VWAP D (178.376)`, `VWAP Ancorada (178.376)`, `VWAP M`, `VWAP S (178.609)` e `SampleVWAP` são renderizados em caixas laranjas; o OCR do Windows ignorou o número dentro da pílula laranja e capturou o próximo número vertical da tela (um nível de preço do SuperDOM!), gerando valores falsos ou zero.
4. **Divergência Silenciosa de Stop (`150 pts` na Boleta do Profit vs `200 pts` Assumidos no Agente) e Lote Não Auditado:** As duas boletas abertas no ProfitPro estão configuradas com **`Stop Of. 150`**, mas o extrator retornou `stopOffsetPts: 0` (`hasStopProtection: false`) e o motor assume `defaultLossPts: 200`. Além disso, o campo `Qtd` da boleta não é lido antes do envio da ordem.
5. **Perda Ocasional do Topo do Livro (L1 Bid/Ask) no SuperDOM OCR:** Na Amostra 3, a faixa destacada do preço atual (`176.205` / `176.210`) não foi reconhecida pelo OCR, fazendo o spread calculado saltar artificialmente de `1 tick (5 pts)` para `3 ticks (15 pts)` — suficiente para acionar indevidamente o `VETO_MICROESTRUTURA_SPREAD` em `decision-engine.js`!
6. **Ausência de Volume nos Candles Ao Vivo (`volume: 0` em todas as 99 barras `1M`) e Sem Backfill da Sessão (`09:00`):** Sem `financialVolume` / `TR Agressão` lidos, todos os candles live ficam com `volume: 0`, inviabilizando `VWAP Bands`, `Volume Profile (POC/VAH/VAL)` e `RVOL`, enquanto a falta de histórico desde `09:00` e do pregão anterior inviabiliza `Opening Range`, `Initial Balance`, `PDH/PDL`, `Overnight Gap`, `ADX 15M` e `RAVI(65,7)`.
7. **Incapacidade Completa de Ler Corretoras, Volume at Price e as 7 Abas do Times & Trades.**

---

## E. LIMITAÇÕES TÉCNICAS REAIS (PLATAFORMA × LICENÇA × ARQUITETURA)

| Escopo | O que é Limitação do Método Atual (Corrigível no Código) | O que é Limitação Estrutural da Plataforma / Exige API Externa |
| :--- | :--- | :--- |
| **Janelas Internas Sobrepostas** | Corrigível imediatamente capturando cada HWND MDI filho (`TKoTMDIForm`, `TBookMDIForm`, `TTimesTradesForm`, `TVolumeAtPriceForm`, `TPowerMetersForm`) via `PrintWindow` individual — já comprovado funcional nesta auditoria. | Se uma janela estiver **fechada** ou **minimizada**, `PrintWindow` não consegue renderizá-la. |
| **Múltiplas Abas do Times & Trades (`7` abas) e `WIN` + `WDO` Simultâneos** | Não é possível ler via `PrintWindow`/OCR abas **inativas** que não estão desenhadas em nenhum HWND. | Para receber simultaneamente `Negócios`, `Compradores`, `Vendedores`, `Saldo por Corretora`, `Livro de Ofertas L2/Ordens` e `WIN + WDO` em background (mesmo minimizado), **é indispensável ativar o `RTDTrading.RtdServer` (cotações/topo do livro/volume) e/ou contratar/integrar a `ProfitDLL64.dll` oficial da Nelogica**. |
| **Latência e Frequência** | Processo PowerShell recriado a cada ciclo custa `2.180 ms – 5.350 ms` (`~0,2 a 0,4 Hz`), perdendo dezenas de eventos de book por segundo no mini-índice. | Mesmo um daemon C# persistente com `PrintWindow` + OCR ficará na faixa de `150–400 ms`; resolução real de eventos sub-milissegundo (`OFI`, `Sweeps`, `Queue Pull`, `Times & Trades` integral) exige `ProfitDLL64.dll` via FFI/addon C++ ou bridge C# Named Pipe. |

---

## F. ARQUIVOS ENVOLVIDOS NA CAPTURA E PROCESSAMENTO

- `scripts/toro-live-extractor.ps1` — Captura `PrintWindow` da janela principal e extração OCR/regex de preços, indicadores, DOM e boleta.
- `scripts/win32-worker.ps1` & `core/win32-bridge.js` — Descoberta de HWND do ProfitPro, mapeamento de botões `C Mercado` / `V Mercado` / `Zerar` e cliques Win32.
- `core/live-market-feed.js` — Polling assíncrono do extrator, validação anti-salto de delta/volume, construção e persistência de candles `1M` (`data/live-candles.json`) e disparo de `marketPerceptionEngine.processOrderFlowEvent()`.
- `core/market-perception-engine.js` — Cálculo das 20 métricas de fluxo/microestrutura por evento e dos 10 indicadores complementares com envelope de proveniência.
- `core/statistical-engine.js` & `core/technical-matrix.js` — Resampling multitemporal (`15M`, `5M`, `2M`), cálculo de `EMA 9/21`, `IFR/RSI 9`, `Frasson ATR`, `RAVI`, `ADX`, `VWAP Bands` e `Volume Profile`.
- `core/contextual-technical-analyzer.js`, `core/strategy-manager.js` & `core/decision-engine.js` — Hierarquia multitemporal `15M -> 5M -> 2M`, avaliação dos setups, vetos de microestrutura/RL/probabilidade (`>= 55%`) e registro de hipóteses.
- `core/ai-governance-registry.js`, `core/rl-policy-agent.js` & `core/agent-learning-memory.js` — Governança ML, calibração OOS, política RL contextual e aprendizado empírico de atribuição.
- `core/macro-radar.js` & `core/intermarket-intelligence.js` — Calendário/viés macroeconômico e correlações dinâmicas intermercados.
- `core/environment-manager.js`, `core/risk-manager.js`, `core/safety-watchdog.js`, `core/institutional-oms-ems.js` & `core/execution-router.js` — Validação de conta `SIMULATION`/`REAL`, reconciliação de posição, controles pré/pós-trade OMS/EMS e roteamento seguro.

---

## G. PLANO DE CORREÇÃO PRIORIZADO RUMO AO NÍVEL INSTITUCIONAL

1. **Prioridade P0 — Integração Estruturada Oficial (`ProfitDLL64.dll` + Ativação `RTDTrading.RtdServer`):**
   - Habilitar no ProfitPro a exportação `RTD` (e diagnosticar/alinhar nível de privilégio COM para eliminar `0x80080005`) para obter imediatamente em classificação **VERDE** (mesmo minimizado e para `WINZ26` + `WDOZ26` simultaneamente): `ULT, ABE, MAX, MIN, FEC, VOL, FIN, NEG, OCP, OVD, QCP, QVD, HOR`.
   - Integrar a **`ProfitDLL64.dll`** oficial da Nelogica via daemon C# / Named Pipe para receber em **VERDE** e resolução real de eventos (`< 5 ms`): `Times & Trades` completo com corretoras (`Negócios`, `Compradores`, `Vendedores`, `Saldo`, `Evolução`), `PriceBook` L2 completo, `OfferBook` fila a fila, `Volume at Price` exato, `Posição`, `Ordens`, `Stop/Alvo` e `PnL Diário`.
2. **Prioridade P1 — Correção Imediata dos Erros Críticos do Extrator Multi-HWND (Enquanto `ProfitDLL` Não Estiver Ativa):**
   - Migrar a captura de `TProfitChartForm` único para **captura individual por HWND filho MDI** (`TKoTMDIForm`, `TBookMDIForm`, `TTimesTradesForm`, `TVolumeAtPriceForm`, `TPowerMetersForm`) em um worker C# persistente (reduzindo latência de `~3,5s` para `~300ms` e eliminando 100% da cegueira por sobreposição interna!).
   - Corrigir o bug crítico `Fch` vs `A` no cabeçalho 5M: validar obrigatoriamente `|candle.close - domLastPrice| <= 50 pts` quando `domLastPrice > 0`, impedindo que `A 176.446` contamine os candles como `close`.
   - Pré-processar canais de cor (inversão/contraste nas pílulas laranjas e verdes) antes do OCR em `TKoTMDIForm` para extrair com precisão `VWAP D`, `VWAP Ancorada`, `VWAP Band`, `EMA 9/21`, `Frasson ATR`, `Cumulative Delta`, `Volume Financeiro` e `TR Compra/Saldo/Venda`.
   - Adicionar parsers dedicados para `TVolumeAtPriceForm` (Volume por Preço real), `TTimesTradesForm` (tabela de corretoras `XP`, `UBS`, `Safra`, `Ideal`, `BTG`...), `TPowerMetersForm` (pressão 15m) e leitura por coordenadas X/Y da Boleta (`Qtd` configurada, `Stop Of. 150` e `Res. do Dia R$ 7,00`).
3. **Prioridade P2 — Backfill Intradiário + Sessão Anterior para os Timeframes `15M / 5M / 2M`:**
   - Garantir carga histórica do pregão atual desde `09:00` e do pregão anterior (`PDH/PDL/PDC`), habilitando imediatamente `Opening Range`, `Initial Balance`, `ADX 15M`, `EMA 21 (15M)`, `RAVI(65,7)` e `ATR Percentile` desde o primeiro minuto de execução do agente.

---

## H. CONCLUSÃO OBJETIVA (RESPOSTAS DIRETAS ÀS 8 PERGUNTAS)

1. **O agente consegue visualizar todos os indicadores?**  
   **Não na arquitetura atual de captura única.** Dos 19 indicadores auditados, 18 estão abertos/desenhados no gráfico 5M (`TKoTMDIForm`), mas metade está coberta pelas janelas `Mapa de Fluxo` e `Medidores de Agressão` na tela principal. Provamos nesta auditoria que capturar o HWND `TKoTMDIForm` isoladamente torna todos visíveis sem mexer no layout do usuário, mas o extrator atual ainda não faz isso.
2. **Consegue extrair os valores?**  
   **Não para a grande maioria.** Nos 3 ciclos ao vivo auditados, o extrator falhou ou trouxe zero/falso-positivo em **19 de 19 indicadores da tela** (lendo apenas OHLC do cabeçalho — com erro de `+236 pts` no `Fch` em 2/3 amostras — e níveis do SuperDOM). Apenas `EMA 9`, `EMA 21`, `ATR 14` e `IFR/RSI 9` existem internamente por recálculo matemático sobre candles de fechamento, sem volume real.
3. **Consegue acompanhar as atualizações em tempo real?**  
   **Apenas parcialmente e em baixa frequência (`~2,5s a 5,3s` por ciclo).** Acompanhou a mudança real do preço no SuperDOM (`176.180 -> 176.205`) mesmo com o ProfitPro atrás de outra janela, mas perde micro-eventos intrasegundo, falha se o ProfitPro for minimizado (forçando restauração da janela) e sofreu ruído de OCR em 2 de 3 ciclos.
4. **Consegue analisar todas as abas do Times & Trades?**  
   **Não (0 de 7 abas capturadas hoje).** Na janela `TTimesTradesForm` apenas uma aba fica ativa por vez (`Evolução no Tempo`), encoberta na tela principal, e o extrator não lê `TTimesTradesForm` nem possui integração `ProfitDLL` para receber as 7 visões simultaneamente em background.
5. **Consegue acessar o book e o Footprint?**  
   **Acessa o Book parcialmente via imagem/OCR do SuperDOM (não estruturado) e NÃO acessa o Footprint.** O SuperDOM entrega `5 a 10` níveis de compra/venda por ciclo via OCR 2x (com perda ocasional da linha L1 destacada), mas não enxerga ordens individuais/cancelamentos reais; o gráfico Footprint/Cluster não está aberto na tela nem integrado via feed tick-a-tick.
6. **Consegue analisar todas essas informações simultaneamente?**  
   **Não.** Hoje analisa apenas o ativo visível no gráfico (`WINZ26`), não acompanha `WDO` em paralelo, não lê janelas internas sobrepostas e não acessa abas inativas sem alternância visual.
7. **Quais informações ainda faltam?**  
   Faltam em captura confiável ao vivo: `VWAP D / Ancorada / SampleVWAP / Bandas` reais da tela, `Volume Profile (POC, VAH, VAL)`, `TPO Profile`, `Cumulative Delta` real, `TR Agressão Compra/Venda/Saldo` imune a sobreposição, `Volume Financeiro` real por barra, `Estocástico`, **todas as 7 abas do Times & Trades e participação/saldo por corretora**, `Volume at Price / Volume At Market`, `Livro Visual / Mapa de Fluxo`, `Medidores de Pressão`, `Ordens Individuais do Book (Ofertas)`, `Quantidade configurada na boleta`, `Stop Offset real (150 pts)` reconciliado, `Resultado do Dia (R$ 7,00)` e cotação simultânea de `WDO`.
8. **O que precisa ser corrigido para alcançar uma integração completa?**  
   Em duas frentes complementares: **(1) Curto prazo imediato no coletor local:** substituir o print único da tela por captura multi-HWND (`TKoTMDIForm`, `TBookMDIForm`, `TTimesTradesForm`, `TVolumeAtPriceForm`, `TPowerMetersForm`) em daemon C# persistente, travar `close` contra `domLastPrice`, corrigir OCR de pílulas coloridas e ler `Qtd`/`Stop Of.`/`Res. do Dia` da boleta; **(2) Padrão institucional definitivo (VERDE):** ativar o servidor `RTDTrading.RtdServer` no ProfitPro e acoplar a **`ProfitDLL64.dll` oficial da Nelogica**, eliminando 100% da dependência de OCR, abas ativas e organização visual da tela.
