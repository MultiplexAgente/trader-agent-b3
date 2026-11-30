/**
 * app.js
 * Frontend Telemetry & Macro Radar Client para o Agente Trader B3
 * Comunicação reativa via WebSocket (sem loops de polling descontrolados no navegador)
 */

let ws = null;
let currentEngineState = null;

document.addEventListener('DOMContentLoaded', () => {
  initTabs();
  initWebSocket();
  bindUIEvents();
  lucide.createIcons();
});

function initTabs() {
  const tabs = document.querySelectorAll('.nav-tab');
  tabs.forEach(tab => {
    tab.addEventListener('click', () => {
      const targetId = tab.getAttribute('data-tab');
      tabs.forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.tab-pane').forEach(p => p.classList.remove('active'));

      tab.classList.add('active');
      const targetPane = document.getElementById(targetId);
      if (targetPane) {
        targetPane.classList.add('active');
      }
      lucide.createIcons();
    });
  });
}

function initWebSocket() {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${protocol}//${window.location.host}`;

  ws = new WebSocket(wsUrl);

  ws.onopen = () => {
    console.log('[WS] Conectado ao servidor de telemetria do Agente B3');
    document.getElementById('badge-win32').classList.add('active');
  };

  ws.onmessage = (event) => {
    try {
      const msg = JSON.parse(event.data);
      if (msg.type === 'INIT_STATE' || msg.type === 'TELEMETRY_UPDATE') {
        renderState(msg.payload);
      } else if (msg.type === 'LOG_ENTRY') {
        appendLogEntry(msg.payload);
      }
    } catch (err) {
      console.error('[WS] Erro ao processar mensagem:', err);
    }
  };

  ws.onclose = () => {
    console.warn('[WS] Conexão fechada. Reconectando em 3s...');
    document.getElementById('badge-win32').classList.remove('active');
    setTimeout(initWebSocket, 3000);
  };
}

function bindUIEvents() {
  // 1. Botão de Emergência Principal
  const btnEmergency = document.getElementById('btn-emergency-halt');
  btnEmergency.addEventListener('click', () => triggerEmergency('STOP'));

  // 2. Input de Emergência (Comandos "PARA", "PARE", "STOP")
  const emergencyInput = document.getElementById('emergency-input');
  const btnEmergencySend = document.getElementById('btn-emergency-send');

  const checkEmergencyCommand = () => {
    const text = emergencyInput.value.trim().toUpperCase();
    if (['PARA', 'PARE', 'STOP'].includes(text)) {
      triggerEmergency(text);
      emergencyInput.value = '';
    }
  };

  emergencyInput.addEventListener('keyup', (e) => {
    if (e.key === 'Enter') checkEmergencyCommand();
  });
  btnEmergencySend.addEventListener('click', checkEmergencyCommand);

  // 3. Botão de Destravar Emergência
  document.getElementById('btn-resume-emergency').addEventListener('click', async () => {
    await fetch('/api/resume-emergency', { method: 'POST' });
    document.getElementById('banner-emergency').classList.add('hidden');
  });

  // 4. Toggle Motor (Start / Stop)
  const btnToggle = document.getElementById('btn-toggle-engine');
  btnToggle.addEventListener('click', async () => {
    const isRunning = currentEngineState && currentEngineState.isRunning;
    const endpoint = isRunning ? '/api/stop' : '/api/start';
    await fetch(endpoint, { method: 'POST' });
  });

  // 5. Troca de Ativo e Modo
  document.getElementById('select-asset').addEventListener('change', async (e) => {
    await fetch('/api/asset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ativo: e.target.value })
    });
  });

  document.getElementById('select-mode').addEventListener('change', async (e) => {
    await fetch('/api/mode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: e.target.value })
    });
  });

  document.getElementById('input-contracts').addEventListener('change', async (e) => {
    await fetch('/api/contracts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contracts: e.target.value })
    });
  });

  // 6. Botões Manuais da Boleta Lateral Toro Trader
  document.getElementById('btn-manual-buy').addEventListener('click', async () => {
    await fetch('/api/manual/buy', { method: 'POST' });
  });

  document.getElementById('btn-manual-sell').addEventListener('click', async () => {
    await fetch('/api/manual/sell', { method: 'POST' });
  });

  document.getElementById('btn-manual-zerar').addEventListener('click', async () => {
    await fetch('/api/manual/zerar', { method: 'POST' });
  });

  // 7. Calibrar / Capturar Tela
  document.getElementById('btn-scan-toro').addEventListener('click', async () => {
    const res = await fetch('/api/capture', { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      refreshScreenPreview();
    }
  });

  document.getElementById('btn-refresh-screen').addEventListener('click', async () => {
    await fetch('/api/capture', { method: 'POST' });
    refreshScreenPreview();
  });

  document.getElementById('btn-refresh-macro').addEventListener('click', async () => {
    await fetch('/api/macro/refresh', { method: 'POST' });
  });

  // 8. Controles do Filtro de Probabilidade Mínima
  const chkAssetSpecific = document.getElementById('chk-asset-specific');
  const panelGeneral = document.getElementById('filter-controls-general');
  const panelAssets = document.getElementById('filter-controls-assets');
  const selectPreset = document.getElementById('select-prob-preset');
  const inputCustom = document.getElementById('input-prob-custom');
  const inputWin = document.getElementById('input-prob-win');
  const inputWdo = document.getElementById('input-prob-wdo');

  if (chkAssetSpecific) {
    chkAssetSpecific.addEventListener('change', (e) => {
      const isSpecific = e.target.checked;
      panelGeneral.style.display = isSpecific ? 'none' : 'flex';
      panelAssets.style.display = isSpecific ? 'flex' : 'none';
      panelAssets.classList.toggle('hidden', !isSpecific);
      lucide.createIcons();
    });
  }

  if (selectPreset) {
    selectPreset.addEventListener('change', (e) => {
      if (e.target.value) {
        inputCustom.value = parseFloat(e.target.value).toFixed(1);
      }
    });
  }

  const saveProbFilter = async (payload) => {
    try {
      const res = await fetch('/api/probability-filter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!data.success) {
        alert(`Erro ao salvar filtro: ${data.error}`);
      } else {
        console.log('[Filtro] Configuração atualizada:', data.config);
      }
    } catch (err) {
      alert(`Falha na requisição: ${err.message}`);
    }
  };

  const btnSaveGeneral = document.getElementById('btn-save-prob-filter');
  if (btnSaveGeneral) {
    btnSaveGeneral.addEventListener('click', () => {
      saveProbFilter({
        generalThreshold: parseFloat(inputCustom.value),
        useAssetSpecific: false
      });
    });
  }

  const btnSaveAssets = document.getElementById('btn-save-prob-filter-assets');
  if (btnSaveAssets) {
    btnSaveAssets.addEventListener('click', () => {
      saveProbFilter({
        winThreshold: parseFloat(inputWin.value),
        wdoThreshold: parseFloat(inputWdo.value),
        useAssetSpecific: true
      });
    });
  }

  // Carrega configuração salva inicialmente
  fetch('/api/probability-filter')
    .then(r => r.json())
    .then(data => {
      if (data && data.config) {
        const c = data.config;
        if (inputCustom) inputCustom.value = c.generalThreshold.toFixed(1);
        if (inputWin) inputWin.value = c.winThreshold.toFixed(1);
        if (inputWdo) inputWdo.value = c.wdoThreshold.toFixed(1);
        if (chkAssetSpecific) {
          chkAssetSpecific.checked = c.useAssetSpecific;
          panelGeneral.style.display = c.useAssetSpecific ? 'none' : 'flex';
          panelAssets.style.display = c.useAssetSpecific ? 'flex' : 'none';
          panelAssets.classList.toggle('hidden', !c.useAssetSpecific);
        }
        lucide.createIcons();
      }
    })
    .catch(() => {});

  // 8. Botão de Reset da Memória Cognitiva do Agente
  const btnResetMem = document.getElementById('btn-reset-memory');
  if (btnResetMem) {
    btnResetMem.addEventListener('click', async () => {
      if (confirm('Deseja realmente reinicializar a memória de mercado e aprendizado do agente?')) {
        await fetch('/api/agent/learning/reset', { method: 'POST' });
      }
    });
  }
}

function refreshScreenPreview() {
  const img = document.getElementById('img-toro-screen');
  img.src = `/screenshots/current_toro.png?t=${Date.now()}`;
}

async function triggerEmergency(keyword) {
  try {
    await fetch('/api/emergency', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trigger: keyword })
    });
    document.getElementById('banner-emergency').classList.remove('hidden');
  } catch (err) {
    console.error('Falha ao acionar emergência:', err);
  }
}

function renderState(state) {
  if (!state) return;
  currentEngineState = state;

  // 1. Status Geral e Badges
  const badgeEngine = document.getElementById('badge-engine');
  const txtEngineStatus = document.getElementById('txt-engine-status');
  const btnToggle = document.getElementById('btn-toggle-engine');
  const txtBtnEngine = document.getElementById('txt-btn-engine');

  if (state.isRunning) {
    badgeEngine.className = 'badge active';
    txtEngineStatus.textContent = 'EXECUTANDO';
    btnToggle.className = 'btn-primary running';
    txtBtnEngine.textContent = 'PAUSAR AGENTE';
  } else {
    badgeEngine.className = 'badge';
    txtEngineStatus.textContent = 'PARADO';
    btnToggle.className = 'btn-primary';
    txtBtnEngine.textContent = 'INICIAR AGENTE';
  }

  const badgeWin32 = document.getElementById('badge-win32');
  const txtWin32 = document.getElementById('txt-win32-status');
  if (state.win32Status && state.win32Status.connected) {
    badgeWin32.className = 'badge active';
    txtWin32.textContent = 'TORO CONECTADO';
  } else {
    badgeWin32.className = 'badge danger';
    txtWin32.textContent = 'TORO DESCONECTADO';
  }

  document.getElementById('txt-asset-display').textContent = `${state.ativo} • ${state.mode}`;
  document.getElementById('val-asset-label').textContent = state.ativo === 'WIN' ? 'WIN MINI-ÍNDICE' : 'WDO MINI-DÓLAR';

  const bannerEmergency = document.getElementById('banner-emergency');
  if (state.win32Status && state.win32Status.emergencyHalt) {
    bannerEmergency.classList.remove('hidden');
  } else {
    bannerEmergency.classList.add('hidden');
  }

  // 2. Telemetria Financeira
  const risk = state.riskStats || {};
  const pnlEl = document.getElementById('val-pnl');
  const pnl = risk.dailyPnl || 0;
  pnlEl.textContent = `R$ ${pnl.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`;
  pnlEl.style.color = pnl > 0 ? '#10b981' : pnl < 0 ? '#ef4444' : '#f1f5f9';

  document.getElementById('val-winrate').textContent = `${risk.winRate || 0}%`;
  document.getElementById('val-win-loss').textContent = `${risk.winCount || 0}V - ${risk.lossCount || 0}D (${risk.totalTrades || 0} trades)`;
  document.getElementById('val-price').textContent = state.currentPrice ? state.currentPrice.toLocaleString('pt-BR') : '--';

  const posEl = document.getElementById('val-position');
  const unrealizedEl = document.getElementById('val-unrealized-pnl');
  if (risk.currentPosition) {
    const pos = risk.currentPosition;
    posEl.textContent = `${pos.side === 'BUY' ? 'COMPRADO' : 'VENDIDO'} (${pos.contracts} cts)`;
    posEl.style.color = pos.side === 'BUY' ? '#10b981' : '#ef4444';
    const uPnl = pos.unrealizedPnl || 0;
    unrealizedEl.textContent = `R$ ${uPnl.toFixed(2)} (${pos.points > 0 ? '+' : ''}${pos.points} pts)`;
    unrealizedEl.style.color = uPnl >= 0 ? '#10b981' : '#ef4444';
  } else {
    posEl.textContent = 'ZERADO';
    posEl.style.color = '#94a3b8';
    unrealizedEl.textContent = 'R$ 0,00';
    unrealizedEl.style.color = '#64748b';
  }

  // 3. Matriz Técnica & Medidor de Confluência
  const evalData = state.lastEvaluation;
  const probFilter = state.probabilityFilter;
  const activeThreshold = probFilter ? (probFilter.activeThresholds[state.ativo] || probFilter.config.generalThreshold) : 85.0;

  const badgeThresh = document.getElementById('badge-active-threshold');
  if (badgeThresh) badgeThresh.textContent = `Filtro Mínimo: ${activeThreshold.toFixed(1)}%`;

  const lineThresh = document.getElementById('line-threshold-marker');
  const tagThresh = document.getElementById('tag-threshold-marker');
  if (lineThresh) lineThresh.style.left = `${Math.min(100, Math.max(0, activeThreshold))}%`;
  if (tagThresh) tagThresh.textContent = `${activeThreshold.toFixed(1)}%`;

  if (evalData) {
    const techScore = evalData.technicalConfluenceScore !== undefined ? evalData.technicalConfluenceScore : (evalData.probability || 0);
    const probEmpirical = evalData.empiricalProbability !== undefined ? evalData.empiricalProbability : 0;
    
    document.getElementById('txt-confluence-pct').textContent = `${techScore}%`;
    const bar = document.getElementById('bar-confluence-fill');
    bar.style.width = `${techScore}%`;

    const decisionEl = document.getElementById('txt-decision');
    const decisionDetailEl = document.getElementById('txt-decision-detail');

    if (evalData.approvedForExecution) {
      if (evalData.finalDecision === 'BUY_MARKET') {
        decisionEl.className = 'status-decision buy';
        decisionEl.textContent = 'COMPRA AUTORIZADA';
        bar.style.background = 'linear-gradient(90deg, #10b981, #059669)';
        decisionDetailEl.textContent = `Probabilidade estatística (${probEmpirical}%) atinge filtro de ${activeThreshold}%.`;
      } else if (evalData.finalDecision === 'SELL_MARKET') {
        decisionEl.className = 'status-decision sell';
        decisionEl.textContent = 'VENDA AUTORIZADA';
        bar.style.background = 'linear-gradient(90deg, #ef4444, #b91c1c)';
        decisionDetailEl.textContent = `Probabilidade estatística (${probEmpirical}%) atinge filtro de ${activeThreshold}%.`;
      }
    } else {
      decisionEl.className = 'status-decision';
      decisionEl.textContent = 'AGUARDAR (BLOQUEADO)';
      bar.style.background = 'linear-gradient(90deg, #3b82f6, #64748b)';
      decisionDetailEl.textContent = evalData.technicalVerdict ? evalData.technicalVerdict.executionStatus : `Filtro mínimo de ${activeThreshold}% ativo.`;
    }

    // Painel de Transparência
    const transDetails = evalData.evaluationDetails;
    if (transDetails) {
      const transProbEl = document.getElementById('trans-prob-val');
      const transThreshEl = document.getElementById('trans-threshold-val');
      const transSampleEl = document.getElementById('trans-sample-n');
      const transWinRateEl = document.getElementById('trans-win-rate');
      const transCiEl = document.getElementById('trans-ci-val');
      const transStatusEl = document.getElementById('trans-status-badge');
      const transReasonEl = document.getElementById('trans-reason-text');

      if (transProbEl) transProbEl.textContent = `${transDetails.estimatedProbability.toFixed(1)}%`;
      if (transThreshEl) transThreshEl.textContent = `${transDetails.thresholdRequired.toFixed(1)}%`;
      if (transSampleEl) transSampleEl.textContent = `${transDetails.sampleSize_N} trades`;
      if (transWinRateEl) transWinRateEl.textContent = `${transDetails.historicalWinRate.toFixed(1)}%`;
      if (transCiEl) {
        const ci = transDetails.confidenceInterval95 || [0, 0];
        transCiEl.textContent = `[${ci[0]}%, ${ci[1]}%]`;
      }
      if (transStatusEl) {
        transStatusEl.textContent = transDetails.status;
        transStatusEl.className = 'trans-status-badge ' + (
          transDetails.status === 'APROVADO' ? 'status-aprovado' :
          transDetails.status === 'DADOS_INSUFICIENTES' ? 'status-insuficiente' : 'status-bloqueado'
        );
      }
      if (transReasonEl) transReasonEl.textContent = transDetails.reason;
    }
      decisionDetailEl.textContent = `Confluência forte de ${pct}% (> 65%). Sinais alinhados com o fluxo.`;
    } else if (evalData.decision === 'SELL_MARKET') {
      decisionEl.className = 'status-decision sell';
      decisionEl.textContent = 'VENDA A MERCADO';
      bar.style.background = 'linear-gradient(90deg, #ef4444, #b91c1c)';
      decisionDetailEl.textContent = `Confluência vendedora de ${pct}% (> 65%). Exaustão/fluxo confirmados.`;
    } else {
      decisionEl.className = 'status-decision';
      decisionEl.textContent = 'AGUARDAR (OBSERVAÇÃO)';
      bar.style.background = 'linear-gradient(90deg, #3b82f6, #64748b)';
      decisionDetailEl.textContent = `Confluência insuficiente (${pct}% <= 65%). Regra estrita de segurança mantida.`;
    }

    if (evalData.indicators) {
      const ind = evalData.indicators;
      document.getElementById('val-vwap-central').textContent = ind.vwap.central;
      document.getElementById('val-vwap-up2').textContent = ind.vwap.upper2;
      document.getElementById('val-vwap-down2').textContent = ind.vwap.lower2;

      document.getElementById('val-ema-values').textContent = `${ind.movingAverages.ema9} / ${ind.movingAverages.ema21}`;
      document.getElementById('val-ema-spread').textContent = `${ind.movingAverages.spread} pts`;
      document.getElementById('val-ema-trend').textContent = ind.movingAverages.trend;

      document.getElementById('val-frasson-atr').textContent = `${ind.frassonATR.atr} pts`;
      document.getElementById('val-frasson-up').textContent = ind.frassonATR.upper;
      document.getElementById('val-frasson-down').textContent = ind.frassonATR.lower;

      document.getElementById('val-rsi').textContent = `${ind.rsi9}`;
      const badgeRsi = document.getElementById('badge-rsi');
      if (ind.rsi9 > 80) {
        badgeRsi.textContent = 'SOBRECOMPRA (>80)';
        badgeRsi.style.color = '#ef4444';
      } else if (ind.rsi9 < 25) {
        badgeRsi.textContent = 'SOBREVENDA (<25)';
        badgeRsi.style.color = '#10b981';
      } else {
        badgeRsi.textContent = 'Neutro';
        badgeRsi.style.color = '#94a3b8';
      }

      document.getElementById('val-delta').textContent = `${ind.cumulativeDelta > 0 ? '+' : ''}${ind.cumulativeDelta}`;
      document.getElementById('val-ravi').textContent = `${ind.ravi.toFixed(3)}`;
      document.getElementById('val-delta-direction').textContent = ind.cumulativeDelta > 0 ? 'Comprador' : 'Vendedor';

      document.getElementById('val-aggression').textContent = `${ind.aggressionRatio}% Compra`;
      document.getElementById('badge-aggression').textContent = `${ind.aggressionRatio}% / ${(100 - ind.aggressionRatio).toFixed(1)}%`;
      const biasEl = document.getElementById('val-aggression-bias');
      if (ind.aggressionRatio >= 60) {
        biasEl.textContent = 'Institucional Forte Comprador';
        biasEl.style.color = '#10b981';
      } else if (ind.aggressionRatio <= 40) {
        biasEl.textContent = 'Institucional Forte Vendedor';
        biasEl.style.color = '#ef4444';
      } else {
        biasEl.textContent = 'Institucional Equilibrado';
        biasEl.style.color = '#94a3b8';
      }
    }
  }

  // 4. Histórico de Trades
  renderTradesTable(risk.recentTrades || []);

  // 5. Radar Macroeconômico e Abas Dedicadas
  if (state.macroReport) {
    const macro = state.macroReport;

    // Badges rápidos na navbar e overview
    const pillWin = document.getElementById('pill-bias-win');
    pillWin.textContent = `WIN: ${macro.winBias > 0 ? '+' : ''}${macro.winBias}`;
    pillWin.className = `tab-bias-pill ${macro.winBias > 10 ? 'positive' : macro.winBias < -10 ? 'negative' : ''}`;

    const pillWdo = document.getElementById('pill-bias-wdo');
    pillWdo.textContent = `WDO: ${macro.wdoBias > 0 ? '+' : ''}${macro.wdoBias}`;
    pillWdo.className = `tab-bias-pill ${macro.wdoBias > 10 ? 'positive' : macro.wdoBias < -10 ? 'negative' : ''}`;

    if (macro.officialData) {
      document.getElementById('quick-selic').textContent = macro.officialData.bcbSelic;
      document.getElementById('quick-ptax').textContent = macro.officialData.bcbPtax;
      document.getElementById('quick-dxy').textContent = macro.officialData.dxyIndex;
      document.getElementById('quick-us10y').textContent = macro.officialData.us10yYield;
    }

    const currentBias = state.ativo === 'WIN' ? macro.winBias : macro.wdoBias;
    const sentEl = document.getElementById('txt-macro-sentiment');
    sentEl.textContent = `${state.ativo}: ${currentBias > 15 ? 'APETITE A RISCO' : currentBias < -15 ? 'AVERSÃO A RISCO' : 'NEUTRO'} (${currentBias > 0 ? '+' : ''}${currentBias})`;
    sentEl.style.color = currentBias > 0 ? '#10b981' : currentBias < 0 ? '#ef4444' : '#f1f5f9';

    // Renders especializados
    renderWinNews(macro.latestNews || []);
    renderWdoNews(macro.latestNews || []);
    renderCalendarTable(macro.upcomingEvents || []);
    renderChecklist(macro.preMarketChecklist || []);
  }

  // 6. Logs de Auditoria
  if (state.auditLogs) {
    renderAuditLogs(state.auditLogs);
  }

  // 7. Memória & Aprendizado Cognitivo do Agente
  if (state.learningState) {
    renderLearningState(state.learningState);
  }

  lucide.createIcons();
}

function renderTradesTable(trades) {
  const tbody = document.getElementById('trades-list');
  if (trades.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" class="empty-state">Nenhum trade executado ainda no pregão.</td></tr>';
    return;
  }

  tbody.innerHTML = trades.map(t => {
    const time = new Date(t.closeTime || t.openTime).toLocaleTimeString('pt-BR');
    const sideClass = t.side === 'BUY' ? 'text-green' : 'text-red';
    const pnlColor = t.closedPnl >= 0 ? '#10b981' : '#ef4444';
    const pts = t.closedPoints > 0 ? `+${t.closedPoints}` : `${t.closedPoints}`;
    return `
      <tr>
        <td>${time}</td>
        <td class="${sideClass}">${t.side === 'BUY' ? 'C' : 'V'}</td>
        <td>${t.entryPrice}</td>
        <td>${t.exitPrice || '--'}</td>
        <td>${pts}</td>
        <td style="color:${pnlColor}; font-weight:700;">R$ ${t.closedPnl.toFixed(2)}</td>
      </tr>
    `;
  }).join('');
}

function renderWinNews(news) {
  const container = document.getElementById('win-news-grid');
  const winNews = news.filter(n => n.targetAsset === 'WIN' || n.targetAsset === 'BOTH');
  container.innerHTML = winNews.map(n => `
    <div class="news-card">
      <div class="news-card-top">
        <span class="news-source-badge">${n.source}</span>
        <span class="news-time">${new Date(n.time).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>
      </div>
      <div class="news-headline">${n.headline}</div>
      <div class="news-desc">${n.summary || ''}</div>
    </div>
  `).join('');
}

function renderWdoNews(news) {
  const container = document.getElementById('wdo-news-grid');
  const wdoNews = news.filter(n => n.targetAsset === 'WDO' || n.targetAsset === 'BOTH');
  container.innerHTML = wdoNews.map(n => `
    <div class="news-card">
      <div class="news-card-top">
        <span class="news-source-badge">${n.source}</span>
        <span class="news-time">${new Date(n.time).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>
      </div>
      <div class="news-headline">${n.headline}</div>
      <div class="news-desc">${n.summary || ''}</div>
    </div>
  `).join('');
}

function renderCalendarTable(events) {
  const tbody = document.getElementById('calendar-table-body');
  tbody.innerHTML = events.map(ev => {
    const timeStr = new Date(ev.scheduledTime).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    const dirClass = (ev.surpriseDirection || 'PENDING').toLowerCase();
    return `
      <tr>
        <td class="time-col">${timeStr}</td>
        <td><strong>${ev.country}</strong></td>
        <td>${ev.title}</td>
        <td><span class="news-source-badge">${ev.target}</span></td>
        <td>${ev.forecast !== null ? `${ev.forecast}${ev.unit || ''}` : '--'}</td>
        <td>${ev.previous !== null ? `${ev.previous}${ev.unit || ''}` : '--'}</td>
        <td style="font-weight:700; color:#fff;">${ev.actual !== null ? `${ev.actual}${ev.unit || ''}` : '<span style="color:#64748b;">Aguardando</span>'}</td>
        <td><span class="surprise-badge ${dirClass}">${ev.surprise || 'Em aberto'}</span></td>
      </tr>
    `;
  }).join('');
}

function renderChecklist(checklist) {
  const container = document.getElementById('checklist-container');
  const doneCount = checklist.filter(s => s.done).length;
  document.getElementById('pill-routine-count').textContent = `${doneCount}/${checklist.length}`;

  container.innerHTML = checklist.map(step => `
    <div class="checklist-item ${step.done ? 'checked' : ''}" onclick="toggleChecklist('${step.id}')">
      <div class="chk-box">
        ${step.done ? '<i data-lucide="check" style="width:12px;height:12px;"></i>' : ''}
      </div>
      <div class="chk-text">${step.text}</div>
    </div>
  `).join('');
  lucide.createIcons();
}

async function toggleChecklist(stepId) {
  try {
    await fetch('/api/macro/checklist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stepId })
    });
  } catch (err) {
    console.error('Erro ao alternar checklist:', err);
  }
}

function renderAuditLogs(logs) {
  const terminal = document.getElementById('audit-log-terminal');
  terminal.innerHTML = logs.map(l => {
    const time = new Date(l.timestamp).toLocaleTimeString('pt-BR');
    return `
      <div class="log-row">
        <span class="log-time">[${time}]</span>
        <span class="log-tag ${l.severity}">${l.category}:</span>
        <span class="log-msg">${l.message}</span>
      </div>
    `;
  }).join('');
}

function appendLogEntry(l) {
  const terminal = document.getElementById('audit-log-terminal');
  const time = new Date(l.timestamp).toLocaleTimeString('pt-BR');
  const row = document.createElement('div');
  row.className = 'log-row';
  row.innerHTML = `
    <span class="log-time">[${time}]</span>
    <span class="log-tag ${l.severity}">${l.category}:</span>
    <span class="log-msg">${l.message}</span>
  `;
  terminal.insertBefore(row, terminal.firstChild);
}

function renderLearningState(learning) {
  if (!learning) return;

  const regimeEl = document.getElementById('learn-active-regime');
  const regimeDescEl = document.getElementById('learn-regime-desc');
  const confEl = document.getElementById('learn-confidence');
  const lessonsEl = document.getElementById('learn-total-lessons');
  const zonesEl = document.getElementById('learn-total-zones');
  const badgeZonesEl = document.getElementById('badge-zones-count');
  const pillStatusEl = document.getElementById('pill-learning-status');

  if (regimeEl) {
    const formattedRegime = (learning.activeRegime || 'CONSOLIDACAO_LATERAL').replace(/_/g, ' ');
    regimeEl.textContent = formattedRegime;
  }

  if (regimeDescEl) {
    const r = learning.activeRegime;
    if (r === 'TENDENCIA_ALTA') regimeDescEl.textContent = 'Fluxo comprador dominante (MM9 > MM21 & ADX forte). Pesos de Delta e Médias ampliados.';
    else if (r === 'TENDENCIA_BAIXA') regimeDescEl.textContent = 'Pressão vendedora institucional ativa. Pesos de Delta e Médias em máxima sensibilidade.';
    else if (r === 'ROMPIMENTO_EXPANSAO') regimeDescEl.textContent = 'Expansão de volatilidade fora de VAH/VAL. Frasson ATR e Delta comandam a leitura.';
    else regimeDescEl.textContent = 'Mercado lateral em equilíbrio. VWAP Bands e RSI têm maior relevância para reversões.';
  }

  if (confEl) confEl.textContent = `${learning.epistemicConfidence ? learning.epistemicConfidence.toFixed(1) : '75.0'}%`;
  if (lessonsEl) lessonsEl.textContent = learning.totalTradesLearned || (learning.learningJournal ? learning.learningJournal.length : 0);
  if (zonesEl) zonesEl.textContent = learning.memorizedPriceZones ? learning.memorizedPriceZones.length : 0;
  if (badgeZonesEl) badgeZonesEl.textContent = `${learning.memorizedPriceZones ? learning.memorizedPriceZones.length : 0} zonas`;
  if (pillStatusEl) pillStatusEl.textContent = learning.cognitiveStatus ? 'Ativo' : 'Calibrando';

  // Renderiza pesos dinâmicos dos 6 indicadores
  const weightsContainer = document.getElementById('dynamic-weights-container');
  if (weightsContainer && learning.indicatorWeights) {
    const w = learning.indicatorWeights;
    const indicatorLabels = {
      vwapBands: 'VWAP Bands (±1, ±2, ±3)',
      movingAverages: 'Médias Móveis (EMA 9 / 21)',
      frassonATR: 'Frasson ATR (Volatilidade)',
      rsi: 'IFR / RSI [9] (Exaustão)',
      ravi: 'RAVI (65,7) (Tendência)',
      deltaVolume: 'Volume Delta & Agressão'
    };

    weightsContainer.innerHTML = Object.keys(indicatorLabels).map(key => {
      const val = w[key] !== undefined ? w[key] : 16.6;
      return `
        <div class="weight-row">
          <div class="weight-row-header">
            <span>${indicatorLabels[key]}</span>
            <span class="weight-val">${val.toFixed(1)}%</span>
          </div>
          <div class="weight-bar-bg">
            <div class="weight-bar-fill" style="width: ${Math.min(100, val * 2.5)}%;"></div>
          </div>
        </div>
      `;
    }).join('');
  }

  // Renderiza zonas de preço memorizadas
  const zonesContainer = document.getElementById('memorized-zones-container');
  if (zonesContainer) {
    const zones = learning.memorizedPriceZones || [];
    if (zones.length === 0) {
      zonesContainer.innerHTML = '<div style="color:#64748b; font-size:12px; padding:10px;">Nenhuma zona extrema absorvida ainda nesta sessão. O agente mapeia absorções conforme ocorrem.</div>';
    } else {
      zonesContainer.innerHTML = zones.map(z => {
        const isCompra = z.type.includes('COMPRA');
        const tagClass = isCompra ? 'compra' : 'venda';
        const tagText = isCompra ? 'Suporte Institucional' : 'Resistência Defendida';
        const timeStr = z.lastSeen ? new Date(z.lastSeen).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '--';
        return `
          <div class="zone-row">
            <div class="zone-left">
              <span class="zone-tag ${tagClass}">${tagText}</span>
              <span class="zone-price">${z.price} pts</span>
            </div>
            <div class="zone-right">
              <span>Testes: <span class="zone-touches">${z.touchCount}x</span></span>
              <span>Último: ${timeStr}</span>
            </div>
          </div>
        `;
      }).join('');
    }
  }

  // Renderiza diário cognitivo de auto-reflexões
  const journalContainer = document.getElementById('learning-journal-container');
  if (journalContainer) {
    const journal = learning.learningJournal || [];
    if (journal.length === 0) {
      journalContainer.innerHTML = '<div style="color:#64748b; font-size:12px; padding:10px;">Nenhuma reflexão pós-trade registrada ainda. As lições são gravadas a cada encerramento.</div>';
    } else {
      journalContainer.innerHTML = journal.map(item => {
        const timeStr = new Date(item.timestamp).toLocaleTimeString('pt-BR');
        const outcomeClass = item.isWin === true ? 'win' : (item.isWin === false ? 'loss' : '');
        return `
          <div class="journal-entry ${outcomeClass}">
            <div class="journal-entry-header">
              <span class="journal-entry-title">${item.title || (item.isWin ? 'Lição Pós-Trade: Ganho Consolidado' : (item.isWin === false ? 'Lição Pós-Trade: Ajuste Defensivo' : 'Registro de Inicialização'))}</span>
              <span class="journal-entry-time">${timeStr}</span>
            </div>
            <div class="journal-reflection">${item.reflection}</div>
            ${item.impact ? `<div class="journal-impact">${item.impact}</div>` : ''}
          </div>
        `;
      }).join('');
    }
  }
}
