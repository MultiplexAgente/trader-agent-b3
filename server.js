/**
 * server.js
 * Servidor de Telemetria e API em Tempo Real para o Agente Trader B3
 */

const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const path = require('path');
const cors = require('cors');

const engine = require('./core/engine');
const win32Bridge = require('./core/win32-bridge');
const macroRadar = require('./core/macro-radar');
const riskManager = require('./core/risk-manager');
const statisticalEngine = require('./core/statistical-engine');
const probabilityFilterManager = require('./core/probability-filter-manager');
const agentLearningMemory = require('./core/agent-learning-memory');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

const PORT = process.env.PORT || 3333;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.use('/screenshots', express.static(path.join(__dirname, 'screenshots')));

// --- REST API ENDPOINTS ---

app.get('/api/state', (req, res) => {
  res.json(engine.getState());
});

app.post('/api/start', (req, res) => {
  engine.start();
  res.json({ success: true, message: 'Motor iniciado' });
});

app.post('/api/stop', (req, res) => {
  engine.stop();
  res.json({ success: true, message: 'Motor pausado' });
});

app.post('/api/emergency', async (req, res) => {
  const trigger = req.body.trigger || 'STOP';
  const result = await engine.emergencyStop(trigger);
  broadcastTelemetry();
  res.json({ success: true, message: 'Emergência executada', result });
});

app.post('/api/resume-emergency', (req, res) => {
  const result = win32Bridge.resumeFromEmergency();
  require('./core/safety-watchdog').resetCircuitBreaker('Retomada via /api/resume-emergency');
  broadcastTelemetry();
  res.json(result);
});

app.post('/api/asset', (req, res) => {
  const { ativo } = req.body;
  engine.setAsset(ativo);
  res.json({ success: true, ativo: engine.ativo });
});

app.post('/api/mode', (req, res) => {
  const { mode } = req.body;
  engine.setMode(mode);
  res.json({ success: true, mode: engine.mode });
});

app.post('/api/replay-speed', (req, res) => {
  const { speed } = req.body;
  const result = engine.setReplaySpeed(speed);
  broadcastTelemetry();
  res.json({ success: true, ...result });
});

app.post('/api/contracts', (req, res) => {
  const { contracts } = req.body;
  engine.setContracts(contracts);
  res.json({ success: true, contracts: engine.contracts });
});

app.post('/api/manual/buy', async (req, res) => {
  try {
    if (riskManager.currentPosition) {
      return res.status(400).json({ error: 'REGRA DE SEGURANÇA: Já existe uma posição aberta! É proibido abrir nova operação antes de encerrar a atual.' });
    }
    if (riskManager.isCooldownActive()) {
      const remainingSec = Math.ceil(riskManager.getCooldownRemainingMs() / 1000);
      return res.status(400).json({ error: `REGRA DE COOLDOWN: Intervalo obrigatório de 2 minutos entre operações ativo. Aguarde mais ${remainingSec}s.` });
    }
    const result = await win32Bridge.buyMarket(engine.contracts, engine.ativo);
    riskManager.openPosition({
      side: 'BUY',
      ativo: engine.ativo,
      entryPrice: engine.currentPrice,
      contracts: engine.contracts
    });
    engine.log('MANUAL_COMPRA', `Ordem manual disparada em 'C Mercado'.`, 'SUCCESS');
    broadcastTelemetry();
    res.json({ success: true, result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/manual/sell', async (req, res) => {
  try {
    if (riskManager.currentPosition) {
      return res.status(400).json({ error: 'REGRA DE SEGURANÇA: Já existe uma posição aberta! É proibido abrir nova operação antes de encerrar a atual.' });
    }
    if (riskManager.isCooldownActive()) {
      const remainingSec = Math.ceil(riskManager.getCooldownRemainingMs() / 1000);
      return res.status(400).json({ error: `REGRA DE COOLDOWN: Intervalo obrigatório de 2 minutos entre operações ativo. Aguarde mais ${remainingSec}s.` });
    }
    const result = await win32Bridge.sellMarket(engine.contracts, engine.ativo);
    riskManager.openPosition({
      side: 'SELL',
      ativo: engine.ativo,
      entryPrice: engine.currentPrice,
      contracts: engine.contracts
    });
    engine.log('MANUAL_VENDA', `Ordem manual disparada em 'V Mercado'.`, 'SUCCESS');
    broadcastTelemetry();
    res.json({ success: true, result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/manual/zerar', async (req, res) => {
  try {
    const result = await win32Bridge.closePositionAndCancelOrders('Disparo Manual');
    if (riskManager.currentPosition) {
      riskManager.closePosition(engine.currentPrice, 'Zeragem Manual');
    }
    engine.log('MANUAL_ZERAR', `Posição zerada e ordens canceladas no Toro Trader.`, 'WARNING');
    broadcastTelemetry();
    res.json({ success: true, result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/capture', async (req, res) => {
  try {
    const result = await win32Bridge.captureScreenshot();
    res.json({ success: true, result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/macro/refresh', async (req, res) => {
  const report = await macroRadar.fetchLiveExternalFeeds();
  broadcastTelemetry();
  res.json({ success: true, report });
});

app.post('/api/macro/checklist', (req, res) => {
  const { stepId, done } = req.body;
  const checklist = macroRadar.toggleChecklistStep(stepId, done);
  broadcastTelemetry();
  res.json({ success: true, checklist });
});

app.get('/api/macro/summary', (req, res) => {
  const ativo = req.query.ativo || engine.ativo;
  res.json(macroRadar.getAssetSummary(ativo));
});

// --- FILTRO DE PROBABILIDADE CONFIGURÁVEL ---
app.get('/api/probability-filter', (req, res) => {
  res.json(probabilityFilterManager.getState());
});

app.post('/api/probability-filter', (req, res) => {
  try {
    const updated = probabilityFilterManager.updateConfig(req.body);
    engine.log('FILTRO_CONFIGURADO', `Filtro de probabilidade atualizado: Geral=${updated.generalThreshold}%, WIN=${updated.winThreshold}%, WDO=${updated.wdoThreshold}%, Específico=${updated.useAssetSpecific}`, 'INFO');
    broadcastTelemetry();
    res.json({ success: true, config: updated, state: probabilityFilterManager.getState() });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// --- APRENDIZADO CONTÍNUO & MEMÓRIA DO AGENTE ---
app.get('/api/agent/learning', (req, res) => {
  res.json(agentLearningMemory.getDashboardData());
});

app.post('/api/agent/learning/reset', (req, res) => {
  agentLearningMemory.state = agentLearningMemory.loadMemory();
  engine.log('MEMORIA_RESET', 'Memória sináptica e diário de aprendizado do agente reinicializados.', 'INFO');
  broadcastTelemetry();
  res.json({ success: true, message: 'Memória reinicializada' });
});

// --- ESTATÍSTICAS E AUDITORIA DE SINAIS ---
app.get('/api/statistics/report', (req, res) => {
  res.json(statisticalEngine.getComprehensiveReport());
});

app.get('/api/statistics/signals', (req, res) => {
  res.json(statisticalEngine.signalsAudit.slice(-100));
});

app.get('/api/statistics/trades', (req, res) => {
  res.json(statisticalEngine.tradesHistory.slice(-100));
});

// --- EVOLUÇÃO MASTER: TELEMETRIA HÍBRIDA & DAILY LEARNING PIPELINE ---
app.get('/api/hybrid-status', (req, res) => {
  try {
    const { ExperienceDatabase } = require('./core/experience-database');
    const { LiveProfitDLLProvider } = require('./core/market-data-providers');
    const { loadRiskConfig } = require('./core/adaptive-risk-exit-engine');
    const db = new ExperienceDatabase();
    const dbSummary = db.getSummary();
    db.close();
    const dll = new LiveProfitDLLProvider();
    dll.connect();
    res.json({
      simulationOnly: true,
      banner: 'SIMULADOR ATIVO',
      experienceDatabase: dbSummary,
      profitDll: dll.getStatus(),
      adaptiveRiskConfig: loadRiskConfig()
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/daily-learning/run', (req, res) => {
  try {
    const { DailyLearningPipeline } = require('./core/daily-learning-pipeline');
    const pipeline = new DailyLearningPipeline();
    const report = pipeline.runPostMarket({ runPythonMl: Boolean(req.body && req.body.runPythonMl) });
    pipeline.db.close();
    res.json({ success: true, report });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// --- WEBSOCKET BROADCAST ---
function broadcastTelemetry() {
  const data = JSON.stringify({
    type: 'TELEMETRY_UPDATE',
    payload: engine.getState()
  });

  wss.clients.forEach(client => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(data);
    }
  });
}

// Emite telemetria em cada tick do engine
engine.on('tick_processed', () => broadcastTelemetry());
engine.on('log', (logEntry) => {
  const data = JSON.stringify({ type: 'LOG_ENTRY', payload: logEntry });
  wss.clients.forEach(client => {
    if (client.readyState === WebSocket.OPEN) client.send(data);
  });
});

wss.on('connection', (ws) => {
  ws.send(JSON.stringify({
    type: 'INIT_STATE',
    payload: engine.getState()
  }));

  ws.on('message', async (message) => {
    try {
      const msg = JSON.parse(message);
      if (msg.action === 'EMERGENCY_STOP' || msg.text === 'PARA' || msg.text === 'PARE' || msg.text === 'STOP') {
        await engine.emergencyStop(msg.text || 'STOP');
        broadcastTelemetry();
      }
    } catch {}
  });
});

// Inicialização com detecção Win32
server.listen(PORT, async () => {
  console.log(`=======================================================`);
  console.log(` AGENTE TRADER AUTONOMO B3 — TORO TRADER / PROFITCHART `);
  console.log(` Servidor de Telemetria rodando na porta ${PORT}`);
  console.log(` Painel Web: http://localhost:${PORT}`);
  console.log(`=======================================================`);

  await engine.initialize();
  engine.start();
});
