# AGENTE TRADER AUTÔNOMO B3 — TORO TRADER (PROFITCHART)

Agente autônomo de alta precisão para operações em **Mini-Índice (WIN)** e **Mini-Dólar (WDO)** integrado silenciosamente ao **Toro Trader (Nelogica ProfitChart)** via Win32 nativo (`hug-win32`).

---

## 1. Regras Operacionais e Confluência
- **Ordens Estritamente a Mercado**:
  - Compra: Disparada exclusivamente no botão `C Mercado` da boleta lateral (`TChartTradingPanel`).
  - Venda: Disparada exclusivamente no botão `V Mercado` da boleta lateral.
  - Zeragem e Proteção: Disparada no botão `Cancelar ordens + Zerar`.
  - Zero ordens pregadas limitadas no livro soltas no gráfico.
- **Filtro Mínimo de Confluência (> 65%)**:
  - Compras ou vendas são acionadas **apenas se a probabilidade calculada for superior a 65%**.
  - Se a probabilidade for menor ou igual a 65%, o agente permanece em **AGUARDAR (Observação)**.
- **Comandos de Emergência**:
  - Digitar `PARA`, `PARE` ou `STOP` na interface ou via WebSocket aciona interrupção instantânea, trava o motor e zera posições abertas.

---

## 2. Matriz Técnica de 6 Indicadores
1. **VWAP Bands**: Linha central e 3 bandas de desvio padrão (Superior +1, +2, +3 e Inferior -1, -2, -3).
2. **Médias Móveis**: EMA 9 e EMA 21 (cruzamentos, alinhamento e distanciamento).
3. **Frasson ATR**: Bandas extremas de volatilidade para identificar rompimento ou teto/fundo.
4. **IFR (RSI) [9]**: Identificação de exaustão (> 80 sobrecompra / < 25 sobrevenda) e divergências.
5. **RAVI (65,7) & Cumulative Delta**: Força de tendência vs consolidação com fluxo agressor acumulado.
6. **Histograma e Volume de Agressão**: Aceleração ou desaceleração institucional na ponta compradora ou vendedora.

---

## 3. Gestão Dinâmica de Posição
- **Breakeven Automático**: Ao abrir lucro de +20 a +50 pontos no WIN (ou +1 a +3 pts no WDO), o Stop Loss é automaticamente ajustado para o preço de entrada (0 a 0).
- **Trailing Stop / Esticar Alvo**: Com o fluxo institucional favorável confirmado, o alvo é esticado na direção da VWAP Band.
- **Zerar Imediato**: Se houver reversão abrupta do fluxo institucional com agressão contrária violenta (> 68% contra), o robô executa cancelamento e zeragem imediatos.

---

## 4. Radar Macroeconômico e Notícias
- **Calendário Econômico**: Monitoramento de Payroll, Decisões de Juros (Copom e FOMC), CPI, IPCA e PIB.
- **Trava de Volatilidade Pré-Evento**: Bloqueio de novas entradas 7 minutos antes e 5 minutos depois de eventos de alto impacto.
- **Fontes Oficiais**: Banco Central do Brasil (Copom, Selic, Focus) e Federal Reserve (FOMC).
- **Notícias em Tempo Real**: InfoMoney, Reuters Markets, Bloomberg Línea e Valor Econômico.

---

## 5. Como Executar

```bash
# Navegar até o diretório no disco D:
cd D:\Desenvolvimento\Projetos\trader-agent-b3

# Iniciar servidor e telemetria
npm start
```

Acesse o painel operacional no navegador:
`http://localhost:3333`
