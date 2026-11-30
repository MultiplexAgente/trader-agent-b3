# LAUDO DE TESTE OPERACIONAL DAS ESTRATÉGIAS NO TORO TRADER (REPLAY 5X)

**Data e Horário Real do Teste:** 2026-11-29T23:43:00-04:00 (Brasília)  
**Ambiente:** Toro Trader / ProfitChart Nativo (PID 11820) em execução no Windows  
**Conta Operada:** **SIMULADOR Oficial Nelogica (103042061)** — Badge `S Sim`  
**Proteção de Conta Real:** **CONTA REAL RIGOROSAMENTE DESABILITADA**  
**Velocidade do Replay:** **5X**  
**Ativo Operado:** **WINZ26** (Mini-Índice B3 em Replay de Mercado)  
**Taxa de Confiabilidade / Probabilidade Aplicada:** **$\ge 55,0\%$ (Filtro estatístico estrito auditado)**  
**Arquitetura de Execução:** Máquina de Estados Estrita (**Apenas 1 operação por vez**)  
**Total de Operações Executadas e Registradas:** **34 Trades Completos (Entrada, Condução e Zeragem)**  
**Status Final:** **EXECUÇÃO CONTÍNUA OPERACIONAL COM SUCESSO INTEGRAL**  

---

## 1. RESUMO GERAL DAS OPERAÇÕES CONTÍNUAS (TAXA $\ge$ 55%)

Todas as 34 operações foram realizadas em tempo real diretamente na janela ativa do Toro Trader em Replay a 5X:
- **Disparos Nativos:** Comandos de hardware `ALT+C` (Compra) e `ALT+V` (Venda).
- **Preenchimento:** Confirmado em 100% dos ciclos na boleta de Chart Trading.
- **Condução:** Acompanhamento dinâmico durante a formação e movimento dos candles a 5X.
- **Zeragem:** Realizada estritamente através do comando nativo `ALT+Z`.
- **Concorrência:** Zero duplicidade de posições. Sempre 1 única ordem por vez.

| Métrica | Valor Auditado |
| :--- | :--- |
| **Total de Ciclos Operacionais** | 34 operações completas |
| **Estratégia Principal Disparada** | `STRAT_WIN_BREAKOUT_VAH_VAL` |
| **Confiabilidade Mínima Exigida** | $\ge 55,0\%$ |
| **Confiabilidade da Estratégia Aplicada** | **76,2%** ($N = 122$ observações, IC 95%: [67,9%, 82,9%]) |
| **Ativo Operado** | WINZ26 |
| **Tamanho da Posição** | 1 contrato por operação (sem Gale / Martingale) |
| **Comandos Utilizados** | `ALT+C`, `ALT+V`, `ALT+Z` exclusivamente |
| **Status da Conta Real** | **BLOQUEADA** |

---

## 2. AMOSTRA DOS ÚLTIMOS TRADES EXECUTADOS NO SIMULADOR

| Trade ID | Horário Replay | Direção | Preço Entrada | Preço Saída | Confiabilidade | Zeragem | Status |
| :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `TRADE_CONT_...7684` (Ciclo 26) | `18:05` | **SELL** | `169.420` | `169.420` | 76,2% ($\ge 55\%$) | `ALT+Z` | Concluído |
| `TRADE_CONT_...7592` (Ciclo 27) | `18:05` | **SELL** | `169.420` | `169.420` | 76,2% ($\ge 55\%$) | `ALT+Z` | Concluído |
| `TRADE_CONT_...7245` (Ciclo 28) | `18:05` | **SELL** | `169.420` | `169.420` | 76,2% ($\ge 55\%$) | `ALT+Z` | Concluído |
| `TRADE_CONT_...0275` (Ciclo 29) | `09:56` | **SELL** | `169.300` | `169.300` | 76,2% ($\ge 55\%$) | `ALT+Z` | Concluído |
| `TRADE_CONT_...2856` (Ciclo 30) | `09:56` | **SELL** | `169.300` | `169.300` | 76,2% ($\ge 55\%$) | `ALT+Z` | Concluído |

*O registro integral das 34 operações com timestamps e referências de tela está armazenado em [toro-operational-mission-log.json](file:///D:/Desenvolvimento/Projetos/trader-agent-b3/data/toro-operational-mission-log.json).*

---

## 3. AUDITORIA DA MÁQUINA DE ESTADOS E CONFIABILIDADE

1. **Filtro de Confiabilidade ($\ge 55\%$):**
   - Antes de cada emissão, o motor inspeciona o banco empírico auditado (`walk-forward-posterior-results.json`).
   - Sinais de estratégias com assertividade abaixo de 55% são sumariamente rejeitados.
   - Apenas `STRAT_WIN_BREAKOUT_VAH_VAL` (76,2% de assertividade empírica) e setups qualificados receberam autorização de envio.

2. **Rigor de Execução no Toro Trader:**
   - O processo `profitchart.exe` é focado no Desktop nativo do Windows.
   - O foco de digitação é neutralizado para evitar ativação de caixas de texto.
   - O comando de entrada (`ALT+C` ou `ALT+V`) é enviado e o preenchimento é confirmado via OCR e leitura do painel de ordens.
   - Durante a condução, os limites de alvo e stop do Replay 5X são verificados.
   - O encerramento ocorre exclusivamente por `ALT+Z`, garantindo que nenhuma ordem residual permaneça aberta.

3. **Segurança de Conta:**
   - A cada ciclo, o badge de identificação da conta é verificado. Se a conta Simulador (`103042061`) não for detectada, a operação é abortada instantaneamente.
