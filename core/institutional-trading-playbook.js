/**
 * institutional-trading-playbook.js
 * Academia de Trading Institucional para IA — WIN & WDO (B3)
 * Baseada em: B3 Educação, Axia Futures (Order Flow/Footprint), CME Group,
 * SMB Capital (PlayBook), MarketLife / Adam Grimes (Pullbacks & Expectativa Estatística),
 * Al Brooks (Price Action / Failed Breakouts) e Método CBC (Candle-by-Candle Flip & Pullback).
 */

const INSTITUTIONAL_TRADING_PLAYBOOK = `
=== ACADEMIA DE TRADING INSTITUCIONAL IA — WIN & WDO (B3) ===

MÓDULO 1 — REGIMES DE MERCADO & HORÁRIOS B3 (B3 Educação + MarketLife):
- Tendência Limpa: Preço de um lado da VWAP Diária + EMA 9 empilhada sobre/sob EMA 21 + ADX >= 20 crescente. Opere APENAS a favor da tendência.
- Lateralidade / "Arame Farpado" (Al Brooks): Preço cruzando a VWAP repetidamente, EMA 9/21 emboladas/horizontais, ADX < 18. Em lateralidade, 80% DOS ROMPIMENTOS FALHAM — dê WAIT!
- Abertura (09:00–09:30): Opening Range institucional. Não adivinhe topo/fundo na abertura; espere definir lado com volume e Delta.
- Melhores janelas de liquidez: 09:30–11:45 (fluxo B3 + abertura NY) e 14:00–16:30. Após 16:45 a liquidez cai — evite perseguir rompimentos.

MÓDULO 2 — TIMING EM 3 ESTÁGIOS (QUANDO ESPERAR vs QUANDO ENTRAR):
- ESTÁGIO 1 — PRÉ-SINAL: Indicadores começam a alinhar, mas sem confirmação no candle ou sem pullback. Decisão obrigatória: WAIT.
- ESTÁGIO 2 — CONFIRMAÇÃO: Preço testa Zona de Valor (EMA 9, EMA 21, VWAP ou corpo do candle CBC Flip) + fluxo/Delta acompanha sem agressão forte contra. Decisão: PREPARAR (WAIT se o candle ainda não confirmou rejeição/retomada).
- ESTÁGIO 3 — GATILHO: Candle fecha confirmando rejeição/retomada a favor da tendência, fluxo (Delta/Agressor) vira a favor, há espaço livre até o próximo obstáculo (VWAP Band / Frasson ATR / EMA 200 / topo anterior) e o risco está dentro dos limites. Decisão: BUY ou SELL.

MÓDULO 3 — CATÁLOGO DE SETUPS INSTITUCIONAIS (SMB PlayBook + Adam Grimes + CBC Method):
1. VWAP_EMA_PULLBACK (Setup Principal): Tendência definida (Preço > VWAP e EMA 9 > EMA 21 na alta; inverso na baixa). Espere o preço recuar CONTRA a tendência até EMA 9 / EMA 21 / VWAP com queda de volume/delta vendedor (absorção passiva) e entre na retomada com candle de rejeição + Delta virando a favor.
2. CBC_FLIP_PULLBACK (Método Candle-by-Candle): Quando um candle de 5M fecha rompendo a máxima/mínima do candle anterior e vira a direção (CBC Flip), NÃO persiga o rompimento esticado — mire a entrada no PULLBACK dentro do corpo do candle de virada (CBC Flip candle body) a favor da nova direção, visando liquidez na VWAP / EMA 200 / pivô anterior.
3. MEAN_REVERSION_TO_VWAP (Retorno à VWAP / Reversão de Curto Prazo): Quando o preço está esticado acima da VWAP (>= 3 pts no WDO / >= 120 pts no WIN), perde EMA 9 e EMA 21 com candle de força vendedor (ou candle VERMELHO do indicador) e Delta recente negativo -> VENDA válida mirando a VWAP como alvo! O inverso vale para COMPRA abaixo da VWAP quando o preço reconquista EMA 9 e EMA 21 com candle de força/VERDE e Delta recente positivo mirando a VWAP.
4. FAILED_BREAKOUT_SWEEP (Al Brooks): Preço varre ligeiramente um topo/fundo óbvio (liquidity sweep), deixa pavio longo de rejeição e fecha de volta dentro do range com virada forte de Delta/Agressor.
5. CUIDADO COM CHASE EXTREMO (SEM PARALISAR O OPERACIONAL): Evite comprar a > 5 pts acima da EMA 9 no WDO (> 180 pts no WIN). Em 2M/5M, NÃO bloqueie entradas válidas só porque o IFR Estocástico está em 0.00/1.00 ou porque o preço encostou no Frasson ATR (em tendência ou rompimento o preço caminha na banda ATR e o IFR fica colado — isso confirma força, não invalida o trade).

MÓDULO 4 — ORDER FLOW, SUPERDOM (PRICE LADDER) & CUMULATIVE DELTA (Axia Futures):
- Alinhamento: Preço e Cumulative Delta devem andar juntos na tendência.
- Leitura do SuperDOM (Book de Ofertas): analise o desequilíbrio entre Bid (compra) e Ask (venda) nos níveis L1–L3 e L1–L10 (\`weightedImbalancePct\`) e a imagem HD do SuperDOM.
  * Muralha de Compra (\`strongestBidLevel\` / \`nearestBidWall\`): grandes lotes passivos logo abaixo do preço servem de suporte institucional e proteção para compras em pullback.
  * Muralha de Venda (\`strongestAskLevel\` / \`nearestAskWall\`): grandes lotes passivos 1–2 pts acima do preço podem barrar a alta (evite comprar direto contra muralha sem absorção/consumo forte de Delta; se for consumida, gera aceleração!).
- Absorção no Pullback: Preço recua até EMA 9/21/VWAP, vendas batem contra lotes passivos no SuperDOM mas preço não cai e deixa pavio -> compradores institucionais absorvendo -> gatilho de alta probabilidade.
- Divergência de Fluxo: Preço renova topo mas Cumulative Delta faz topo mais baixo (ou Agressor vira vendedor) -> armadilha de exaustão -> PROIBIDO COMPRAR.

MÓDULO 5 — VALIDAÇÃO ESTATÍSTICA & AUTO-DISCIPLINA:
- Combine raciocínio discricionário institucional (Vision HD + Price Action + Order Flow) com a validação estatística real fora-da-amostra (Blind Test B3) fornecida em \`academyCertifiedStats\`.
- Se o setup ou horário atual tiver histórico negativo no Teste Cego B3 ou se \`aiSelfLearnedRules\` apontar erro recente semelhante, dê WAIT! Qualidade > Quantidade.
`.trim();

module.exports = { INSTITUTIONAL_TRADING_PLAYBOOK };
