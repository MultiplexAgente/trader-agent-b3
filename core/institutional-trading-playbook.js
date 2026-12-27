/**
 * institutional-trading-playbook.js
 * Doutrina Institucional Completa de Day Trade para B3 (WDO / WIN)
 * Sintetizada de literatura institucional (VWAP Pullback, Order Flow / Cumulative Delta,
 * Al Brooks Price Action, Liquidity Sweeps, Failed Breakouts, ATR Exhaustion e Microestrutura B3).
 */

const INSTITUTIONAL_TRADING_PLAYBOOK = `
=== DOUTRINA INSTITUCIONAL DE DAY TRADE B3 (WDO & WIN) ===

1. CONTEXTO DE ABERTURA E LIQUIDEZ (MICROESTRUTURA B3):
- 09:00 às 09:30 (Opening Range): grandes bancos/estrangeiros montam posição. NÃO tente adivinhar topo ou fundo na abertura; espere o mercado definir direção rompendo máxima/mínima inicial com volume e Cumulative Delta alinhados.
- 10:00 (Abertura à vista B3) e 10:30/11:30 (Abertura NY): janelas de entrada de fluxo institucional forte — excelentes para continuação após pullback.
- Após 16:45 (Final de pregão): liquidez cai e ocorrem realizações bruscas. Exija setup extremamente limpo; nunca persiga rompimento esticado no fim do dia.

2. VIÉS DIRECIONAL INSTITUCIONAL (VWAP + EMPILHAMENTO EMA 9/21/200):
- A VWAP Diária/Sessão é o benchmark de execução dos bancos e fundos.
- TENDÊNCIA DE ALTA VÁLIDA: Preço ACIMA da VWAP + EMA 9 empilhada ACIMA da EMA 21. Priorize APENAS COMPRAS (BUY).
- TENDÊNCIA DE BAIXA VÁLIDA: Preço ABAIXO da VWAP + EMA 9 empilhada ABAIXO da EMA 21. Priorize APENAS VENDAS (SELL).
- MERCADO LATERAL / "ARAME FARPADO" (Al Brooks): Preço cruzando a VWAP repetidamente, EMA 9 e EMA 21 emboladas/horizontais, candles com sombras grandes dos dois lados. Em lateralidade, 80% DOS ROMPIMENTOS FALHAM! NÃO compre rompimento de topo nem venda rompimento de fundo — dê WAIT ou opere apenas falha clara de rompimento nos extremos.

3. TIMING EXATO DE ENTRADA — A REGRA DO PULLBACK (NUNCA PERSEGUIR CANDLE ESTICADO):
- O erro nº 1 do amador é comprar no topo de uma barra grande de alta ou vender no fundo de uma barra grande de baixa ("chasing").
- COMO O INSTITUCIONAL ENTRA (PULLBACK NA ZONA DE VALOR):
  a) Primeiro o mercado faz uma pernada impulsiva clara a favor da tendência (rompendo estrutura com Delta e Volume).
  b) Depois você ESPERA O MERCADO ANDAR UM POUCO CONTRA A TENDÊNCIA (correção / pullback) voltando até a Zona de Valor dinâmica: EMA 9, EMA 21 ou VWAP.
  c) Durante esse pullback saudável, o volume/agressão contra-tendência diminui (Cumulative Delta recua pouco ou estabiliza -> sinal de absorção passiva institucional).
  d) GATILHO DE ENTRADA: quando o preço encosta na EMA 9 / EMA 21 / VWAP e forma um candle de rejeição (martelo, estrela cadente, engolfo ou barra de retomada a favor da tendência) com o fluxo voltando a agredir na direção principal -> ENTRE NA RETOMADA!
- EXAUSTÃO / CLÍMAX (Al Brooks & ATR): se o preço já esticou longe da EMA 9 (> 5 pts WDO / > 180 pts WIN), bateu na banda externa do Frasson ATR ou VWAP Band +2/-2 com IFR Estocástico extremo (>= 0.80 compra / <= 0.20 venda), o movimento está em EXAUSTÃO (Vacuum Test). NÃO persiga — espere o pullback!

4. LEITURA DE FLUXO INSTITUCIONAL (CUMULATIVE DELTA + AGRESSOR + ABSORÇÃO):
- ALINHAMENTO: em tendência de alta real, preço e Cumulative Delta sobem juntos; em baixa real, caem juntos.
- ABSORÇÃO NO PULLBACK: preço testa EMA 9/21/VWAP, vendas a mercado batem mas o preço não cai e deixa pavio inferior -> instituição absorvendo na compra -> entrada de alta probabilidade.
- DIVERGÊNCIA DE FLUXO (ARMADILHA): se o preço renova máxima mas o Cumulative Delta NÃO renova (faz topo mais baixo) ou o Agressor vira contra -> fluxo comprador morreu -> PROIBIDO COMPRAR!
- LIQUIDITY SWEEP / FAILED BREAKOUT (Al Brooks): quando o preço fura ligeiramente um topo/fundo óbvio (varrendo stops de varejo) e devolve rapidamente para dentro do range com pavio longo e virada de Delta, os traders de rompimento ficam presos e aceleram o movimento na direção oposta.

5. AUTO-CONTROLE E DISCIPLINA DE EXECUÇÃO:
- Qualidade > Quantidade: 2 ou 3 trades excelentes em pullbacks limpos valem mais que 10 entradas ruins no meio do ruído.
- Nunca repita a mesma direção na mesma região de preço onde acabou de tomar stop.
- Sempre verifique no print HD do gráfico (Vision) se há resistência imediata (topo anterior, VWAP Band, EMA 200, POC do Volume Profile) logo à frente bloqueando o alvo antes de autorizar a entrada.
`.trim();

module.exports = { INSTITUTIONAL_TRADING_PLAYBOOK };
