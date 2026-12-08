# Auditoria Pós-Implementação — Decision Engine V2 (`2678d4a`)

## 1. Evidências de Integração Real
- **Instanciação**: `core/decision-engine-v2.js` (linhas 52, 335–336) exporta `new DecisionEngineV2()` e a classe `DecisionEngineV2`.
- **Chamada no fluxo ao vivo**: Busca completa em `core/*.js` e `server.js` mostrou **0 referências** a `decision-engine-v2`, `DecisionEngineV2` ou `DECISION_ENGINE_V2_ENABLED` fora de `core/decision-engine-v2.js`.
- **Controle de ordem**: O V2 **ainda não controla** a autorização de ordens no ciclo ao vivo; `core/engine.js` continua chamando exclusivamente o V1 (`core/decision-engine.js`).
- **Feature flag & Config JSON**: `isEnabled()` (linhas 64–68) lê `process.env.DECISION_ENGINE_V2_ENABLED` e `config/decision-engine-v2.json` (`"enabled": false`).
- **V1 e Rollback**: V1 permanece 100% funcional e ativo em `SIMULATION` na porta `3333`; rollback é imediato porque o V2 está desligado por padrão.

## 2. Problemas Encontrados
1. **V2 ainda não conectado ao `core/engine.js` em Shadow Mode**: não há execução paralela V1 vs V2 no ciclo de `2500ms`.
2. **Dados históricos de replay**: `data/candles-1m-win-real.json` (9,3 MB) contém OHLCV 1M, mas não contém todos os indicadores exclusivos do ProfitPro (`stochRsi`, `vwapBands`, `cumulativeDelta` de sessão, `financialVolume` em tempo real) necessários para replay fiel do V2 sem aproximação.
3. **Ausência de `RISK_GATE` completo no V2**: o V2 atual delega limites diários, posição aberta e ordem duplicada ao V1 (`engine.js` / `safety-watchdog.js` / `institutional-oms-ems.js`).

## 3. Testes Adicionais Executados
Criado e executado `scripts/test-audit-v2-edge-cases.js`: **10/10 PASS (100.0%)**:
- OCR incorreto (`NaN` -> `NO_TRADE` / `INVALID_CURRENT_PRICE`)
- RSI Estocástico em escala inesperada (`75` em modo `0-1` -> `STOCH_RSI_SCALE_MISMATCH_0_1`)
- VWAP ausente (`MISSING_VWAP`)
- Mercado lateral / médias cruzando (`RANGE` -> `NO_TRADE`)
- Tendência forte de alta + pullback válido (`TREND_UP` -> `BUY`)
- Entrada extremamente estendida (`EXTENSION_RISK`)
- Divergência de delta (`NO_TRADE`)
- Expectativa não calibrada (`EXPECTANCY_UNCALIBRATED`)
- Feature flag desligada e rollback via env (`isEnabled() === false`)
- Configuração default segura (`minConfluenceScore === 75`)

## 4. Resultado Shadow Mode
- **Não executado em produção/simulação** ainda porque `core/engine.js` não invoca `decision-engine-v2.js` em paralelo.

## 5. Resultado Replay
- **Limitação declarada**: não foi executado replay comparativo V1 vs V2 com fabricação de indicadores. Os dados em `data/candles-1m-win-real.json` não possuem série histórica completa de OCR/DOM/StochRSI do ProfitPro.

## 6. Comparação V1 vs V2
- Sem dados de replay/shadow pareados, não é metodologicamente válido afirmar melhora de win rate, profit factor ou expectativa líquida.

## 7. Falsos Bloqueios & 8. Falsos Sinais
- Pendente de coleta de logs reais em **Shadow Mode** após integração não-intrusiva em `core/engine.js`.

## 9. Riscos Remanescentes
- Ativar V2 sem shadow mode prévio e sem integração explícita com `safety-watchdog.js` e `institutional-oms-ems.js`.

## 10. Recomendação
**NÃO ATIVAR** em produção/real. **Próximo passo**: integrar `decision-engine-v2.js` em **Shadow Mode** (somente leitura/log) dentro de `core/engine.js` mantendo `DECISION_ENGINE_V2_ENABLED=false` para coletar comparação real V1 vs V2 sem risco financeiro.
