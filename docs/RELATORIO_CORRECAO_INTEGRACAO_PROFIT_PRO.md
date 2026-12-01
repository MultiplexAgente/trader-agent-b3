# RELATÓRIO DE CORREÇÃO DA INTEGRAÇÃO PROFIT PRO (FASES 1–9) — ANTES vs DEPOIS

**Data da Validação:** `01/12/2026` (`100` ciclos consecutivos reais contra `ProfitPro 5.0.4.42`, `PID 14556`)  
**Evidências Brutas dos 100 Ciclos:** [validation-100-cycles-profitpro.json](file:///d:/Desenvolvimento/Projetos/trader-agent-b3/data/validation-100-cycles-profitpro.json)  
**Comparação de Referência (Antes):** [AUDITORIA_VISIBILIDADE_CAPTURA_PROFIT_PRO.md](file:///d:/Desenvolvimento/Projetos/trader-agent-b3/docs/AUDITORIA_VISIBILIDADE_CAPTURA_PROFIT_PRO.md)

---

## 1. QUADRO COMPARATIVO ANTES × DEPOIS (COMPROVAÇÃO EM 100 CICLOS REAIS)

| Indicador / Capacidade Auditada | ANTES (`AUDITORIA_VISIBILIDADE_...`) | DEPOIS (Worker Persistente Multi-HWND — 100 Ciclos Reais) | Status Atual |
| :--- | :--- | :--- | :--- |
| **Precisão do `close` 5M e Validação Cruzada** | `+236` a `+276 pts` de erro em 2/3 ciclos (confundia `A` com `Fch`) | **`100/100` (`100%`) válidos**; divergência média **`4,2 pts`** (`máx 25 pts <= 60 pts`). Qualquer divergência futura é **rejeitada sem correção silenciosa** | **VERDE (Validado Cruzado)** |
| **Integridade do SuperDOM (`L1–L10`)** | Promovia L2 para L1 silenciosamente quando L1 sumia (spread falso de `15 pts`) | **`86/100` com L1 legível**; nos `14/100` ciclos em transição rápida de L1, marcou `domL1Readable: false` e **jamais promoveu L2 para L1** | **AMARELO (OCR L2 com trava L1 estrita)** |
| **Latência de Captura (`ms`)** | `2.182 ms` a `5.347 ms` (processo PS recriado por ciclo) | **`min 932 ms \| p50 1.083 ms \| avg 1.171 ms \| p95 1.717 ms`** (worker PowerShell persistente em stdin/stdout) | **AMARELO (~1,1s)** |
| **VWAP Diária (`VWAP D`)** | `0/3` lidos (`-1.929 pts` de erro; confusão com linha `A`) | **`100/100` (`100%`) extraídos** (`ex.: 167.673` exact match com legenda) | **AMARELO (OCR legenda binarizada)** |
| **Agressão (`TR Compra / Saldo / Venda`)** | `0/3` lidos por sobreposição interna | **`99/100` (`99%`) extraídos** (`Compra`, `Saldo`, `Venda`) com identidade exata | **AMARELO** |
| **Volume Financeiro** | `0/3` lidos (`0` vs `1,65B`) | **`100/100` (`100%`) extraídos** (`1.811.590.158`) | **AMARELO** |
| **IFR (RSI) Estocástico** | `0/3` lidos | **`100/100` (`100%`) extraídos** (`0,11..0,12`) | **AMARELO** |
| **Bandas VWAP & Médias (EMA 9/21 / ATR)** | `0/3` da tela | **`vwapBands: 55/100`**, **`ema21: 25/100`**, `ema9: 0/100`, `atr: 0/100` na legenda quando candles escuros passam sob a pílula; **suprido internamente com cálculo matemático exato sobre candles `.min` sincronizados** | **AMARELO** |
| **Boleta: `Stop Of.` & `Qtd` Configurada** | `0/3` lidos (`Stop Of. 150` ignorado, motor assumia `200`) | **`100/100` (`100%`) lidos** (`Stop Of. = 150 pts`, `configuredOrderQty = 1`). `engine.js` reconhece dinamicamente `150 pts` **sem alterar o stop do usuário** | **AMARELO** |
| **Janela Minimizada (`IsIconic`)** | Forçava `ShowWindow(3)` restaurando a janela na tela | Detecta `windowMinimized: true` e suspende captura **sem restaurar nem alterar layout** | **CONFORME** |
| **WIN e WDO Simultâneos** | Apenas ativo visível | `WIN: DISPONIVEL_AO_VIVO` \| `WDO: INDISPONIVEL_SEM_FEED_ATUAL` (sem histórico antigo como substituto) | **HONESTAMENTE BLOQUEADO P/ WDO SEM FEED** |

---

## 2. INVESTIGAÇÃO OFICIAL DE INTEGRAÇÃO PROGRAMÁTICA (FASE 8)

1. **`RTDTrading.RtdServer` (COM LocalServer32 -> `profitchart.exe`):**
   - Está registrado no registro do usuário (`CLSID {272D2E65-05FB-4500-BD7B-5905D5B0A1B8}`), porém retorna `0x80080005 (CO_E_SERVER_EXEC_FAILURE)` ao ser instanciado fora do Excel quando a opção **Ferramentas → Configurações → Exportar em Tempo Real (RTD/DDE)** está desabilitada ou bloqueada pelo perfil de conta da corretora.
   - Mesmo habilitado, o servidor RTD entrega apenas campos de cotação/topo de livro (`ULT, ABE, MAX, MIN, FEC, VOL, FIN, NEG, OCP, OVD, QCP, QVD, HOR`), **não** fornecendo as 7 abas do Times & Trades, saldo por corretora nem estudos internos.
2. **`ProfitDLL64.dll` (API Oficial Nelogica para Parceiros / Automatizadores):**
   - Não está instalada na pasta `AppData\Roaming\Nelogica\Profit\`.
   - Requer contratação/liberação de **Chave de Ativação da ProfitDLL** junto à **Toro Corretora / Nelogica** (módulo ProfitDLL Roteamento + Market Data).
   - Callbacks oficiais necessários para classificação **VERDE (100% independente da tela, foco, sobreposição, minimização ou abas inativas)**:
     - `SetTradeCallback` / `GetHistoryTrades` -> Times & Trades negócio a negócio (todas as corretoras compradoras/vendedoras, agregando simultaneamente as 7 visões: *Negócios, Ordem Original, Compradores, Vendedores, Total, Saldo, Evolução no Tempo*);
     - `SetPriceBookCallback` e `SetOfferBookCallback` -> Livro de Ofertas L1–L100 completo com inserções, alterações e cancelamentos em sub-milissegundo;
     - `SetDailyCallback` & `SetPositionCallback` / `SetOrderCallback` -> Cotações simultâneas de `WIN` e `WDO`, posições abertas, ordens, stop OCO real e resultado financeiro oficial.

---

## 3. ARQUIVOS ALTERADOS / CRIADOS NESTA CORREÇÃO

- [profit-persistent-worker.ps1](file:///d:/Desenvolvimento/Projetos/trader-agent-b3/scripts/profit-persistent-worker.ps1) — Worker persistente multi-HWND MDI com validação cruzada de preço, trava estrita de L1 do DOM, extração binarizada da legenda 5M e leitura completa da boleta (`Stop Of.`, `Qtd`, `Res. do Dia`).
- [live-market-feed.js](file:///d:/Desenvolvimento/Projetos/trader-agent-b3/core/live-market-feed.js) — Integração do worker persistente com auto-restart, rejeição e log de divergências de preço (`divergenceLog`), e status simultâneo honesto `WIN` / `WDO`.
- [engine.js](file:///d:/Desenvolvimento/Projetos/trader-agent-b3/core/engine.js) — Reconhecimento dinâmico de `detectedPlatformStopPts` (ex.: `150 pts`) mantendo 100% o controle exclusivo do usuário no ProfitPro.
- [run-100-cycle-profitpro-validation.js](file:///d:/Desenvolvimento/Projetos/trader-agent-b3/scripts/run-100-cycle-profitpro-validation.js) — Script reproduzível dos 100 ciclos reais.
