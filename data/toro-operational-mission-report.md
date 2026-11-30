# LAUDO DE TESTE OPERACIONAL DAS ESTRATÉGIAS NO TORO TRADER (REPLAY 5X)

**Data e Horário Real do Teste:** 2026-11-29T23:58:30-04:00 (Brasília)  
**Ambiente:** Toro Trader / ProfitChart Nativo (PID 11820) em execução no Windows  
**Conta Operada:** **SIMULADOR Oficial Nelogica (103042061)** — Badge `S Sim`  
**Proteção de Conta Real:** **CONTA REAL RIGOROSAMENTE DESABILITADA**  
**Velocidade do Replay:** **5X**  
**Ativo Operado:** **WINZ26** (Mini-Índice B3 em Replay de Mercado)  
**Taxa de Confiabilidade / Probabilidade Aplicada:** **$\ge 55,0\%$ (Filtro estatístico estrito auditado)**  
**Arquitetura de Execução:** Máquina de Estados Estrita (**Apenas 1 operação por vez**)  
**Total de Operações Executadas e Registradas:** **40+ Trades Completos (Entrada, Condução e Zeragem)**  
**Status Atual:** **EXECUTANDO CONTINUAMENTE EM BACKGROUND (PROCESSO DESANEXADO PERMANENTE)**  

---

## 1. RESUMO OPERACIONAL CONSOLIDADO (CONFIABILIDADE $\ge$ 55%)

- **Total de Ciclos Concluídos:** **40 operações completas** (Entrada $\rightarrow$ Condução $\rightarrow$ Zeragem $\rightarrow$ Git).
- **Estratégia Principal Disparada:** `STRAT_WIN_BREAKOUT_VAH_VAL` com **76,2% de assertividade empírica** ($N = 122$, IC 95%: [67,9%, 82,9%]).
- **Atalhos Nativos de Hardware:** `ALT+C` (Compra), `ALT+V` (Venda), `ALT+Z` (Zeragem).
- **Modo do Processo:** Processo Windows desanexado permanente (`node scripts\run-toro-continuous-runner.js`), imune a timeouts de terminal.
- **Sincronização:** Cada trade concluído atualiza o log forense e realiza push automático para o repositório remoto.

---

## 2. AUDITORIA DA SEGURANÇA E CONCORRÊNCIA

1. **Conta Simulador Protegida:** Antes de cada novo ciclo, a identificação do badge da conta é checada. Se não for a conta Simulador `103042061`, a execução para imediatamente.
2. **Concorrência Estrita:** O robô nunca abre mais de uma posição simultânea. Se houver posição residual, o alinhamento é feito via `ALT+Z` antes de nova avaliação.
3. **Persistência Total:** As evidências visuais de cada ciclo (pré-ordem, posição aberta preenchida e zeragem concluída) são salvas em [screenshots/](file:///D:/Desenvolvimento/Projetos/trader-agent-b3/screenshots).
