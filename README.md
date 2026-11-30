# AGENTE TRADER AUTÔNOMO B3 — TORO TRADER (PROFITCHART)

Agente autônomo de alta precisão para operações em **Mini-Índice (WIN)** e **Mini-Dólar (WDO)** integrado silenciosamente ao **Toro Trader (Nelogica ProfitChart)** via Win32 nativo (`hug-win32`).

---

## 1. Regras Operacionais e Confluência
- **Intervalo Mínimo Obrigatório de 2 Minutos (Cooldown Anti-Ordens Aleatórias)**:
  - É **OBRIGATÓRIO** aguardar no mínimo **2 minutos (120 segundos)** entre uma operação e outra.
  - O agente é bloqueado por software de gerar qualquer sinal ou abrir qualquer ordem enquanto o intervalo de 2 minutos não tiver sido totalmente cumprido.
- **Análise Rigorosa de Indicadores Antes de Qualquer Entrada**:
  - Antes de qualquer entrada, o agente executa uma análise técnica matemática completa da matriz de 6 indicadores (VWAP Bands, Médias Móveis EMA 9/21, Frasson ATR, IFR 9, RAVI / Cumulative Delta e Volume de Agressão Institucional).
  - Ordens aleatórias são terminantemente proibidas.
- **Regra de Posição Única (Anti-Sobreposição)**:
  - O agente **SEMPRE** verifica se já existe uma posição aberta antes de qualquer análise ou tomada de decisão.
  - **SE HOUVER POSIÇÃO ABERTA, É TERMINANTEMENTE PROIBIDO ABRIR UMA NOVA**.
  - O robô só pode avaliar novas entradas após a posição atual ter sido 100% encerrada manualmente pelo usuário.
- **Autorização Exclusiva de Abertura**:
  - O agente possui autorização **apenas para abrir operações** (quando acionado e sem posição ativa).
  - O agente **NÃO TEM PERMISSÃO DE ENCERRAR OU ZERAR OPERAÇÕES**.
  - O momento e a decisão de encerramento pertencem 100% ao usuário.
- **Ordens Estritamente a Mercado**:
  - Compra: Disparada exclusivamente no botão `C Mercado` da boleta lateral (`TChartTradingPanel`).
  - Venda: Disparada exclusivamente no botão `V Mercado` da boleta lateral.
  - Zeragem e Proteção: Exclusiva do usuário pelo botão manual `Cancelar ordens + Zerar`.
  - Zero ordens pregadas limitadas no livro soltas no gráfico.
- **Filtro de Probabilidade de Acerto Configurado pelo Usuário (>= 25%)**:
  - A I.A analisa a matriz de 6 indicadores técnicos e calcula a probabilidade real de acerto da indicação de compra ou venda (0% a 100%).
  - **O usuário é quem decide a partir de qual probabilidade a entrada é autorizada** (definido pelo usuário para >= **25%**).
  - Se a probabilidade calculada for >= ao filtro do usuário (>= 25%), a ordem é disparada imediatamente.
  - Se a probabilidade calculada for menor que o filtro, o agente permanece em **AGUARDAR (Observação Técnica)**.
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

## 3. Gestão e Monitoramento de Posição
- **Controle Manual Exclusivo do Usuário**: O agente não encerra, não estopa e não zera nenhuma operação aberta. Toda saída é realizada pelo operador humano.
- **Telemetria Contínua**: O painel exibe pontos auferidos, PnL não realizado, máxima e mínima atingidas durante a operação.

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
