# Shadow Mode V1 / V2 — Documentação Operacional

## 1. Arquivos Alterados / Criados
- **Novo**: `core/shadow-mode-observer.js` (observador isolado V1 vs V2).
- **Alterado**: `core/engine.js` (linhas 644–658: passa o mesmo `engineSnapshot` para `decisionEngine.evaluateOpportunity` e `shadowModeObserver.observe` dentro de `try/catch`).
- **Novo**: `scripts/test-shadow-mode-v1-v2.js` (6/6 testes de isolamento).

## 2. Evidência de Isolamento & Responsabilidade do V1
- `DECISION_ENGINE_V2_ENABLED` permanece `false` (`core/decision-engine-v2.js`).
- `core/shadow-mode-observer.js` não importa `execution-router`, `win32-bridge` nem `institutional-oms-ems`.
- Qualquer exceção em `decisionEngineV2.evaluate` é capturada em `observe()`, incrementando `engineFailures` sem afetar o V1.
- O V1 (`core/decision-engine.js`) continua sendo o único responsável por autorizar ou bloquear ordens em `SIMULATION`.

## 3. Comandos para Iniciar / Interromper Shadow Mode
- **Iniciar**: `DECISION_ENGINE_MODE=shadow` (ou `"shadowMode": true` em `config/decision-engine-v2.json`).
- **Interromper**: `DECISION_ENGINE_MODE=off` (ou `"shadowMode": false` em `config/decision-engine-v2.json`).

## 4. Localização dos Logs
- `data/shadow-mode-v1-v2.json` (resumo da sessão + últimas 50 comparações + contagem de divergências e motivos de bloqueio).
