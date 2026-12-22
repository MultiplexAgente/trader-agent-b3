/**
 * live-market-feed.js
 * Feed de Mercado ATUAL e Validado — Agente Trader B3
 *
 * - Lê a janela do Toro Trader via extrator OCR (scripts/toro-live-extractor.ps1).
 * - Valida cada leitura (preço > 0, coerência OHLC, saltos implausíveis, ativo identificado).
 * - Agrega leituras em candles de 1 minuto ATUAIS por ativo (WIN / WDO), marcando o candle
 *   em formação (isClosed=false) separadamente dos candles fechados.
 * - Registra Cumulative Delta, Volume Financeiro, indicadores da tela e latência de captura.
 * - NUNCA mistura candles históricos de arquivo com o feed atual.
 */

const { execFile, spawn } = require('child_process');
const path = require('path');
const EventEmitter = require('events');

const EXTRACTOR_SCRIPT = path.join(__dirname, '..', 'scripts', 'toro-live-extractor.ps1');
const PERSISTENT_WORKER_SCRIPT = path.join(__dirname, '..', 'scripts', 'profit-persistent-worker.ps1');

let persistentWorkerProc = null;
let persistentWorkerReady = false;
let persistentBuffer = '';
let pendingQueue = [];
let inFlightCapture = null;

function flushWorkerError(errMsg) {
  if (inFlightCapture) {
    clearTimeout(inFlightCapture.timer);
    inFlightCapture.resolve({ success: false, error: errMsg });
    inFlightCapture = null;
  }
  while (pendingQueue.length > 0) {
    const item = pendingQueue.shift();
    clearTimeout(item.timer);
    item.resolve({ success: false, error: errMsg });
  }
}

function processNextWorkerRequest() {
  if (inFlightCapture || !persistentWorkerReady || !persistentWorkerProc || pendingQueue.length === 0) return;
  inFlightCapture = pendingQueue.shift();
  const tgt = (inFlightCapture && inFlightCapture.targetAsset === 'WDO') ? 'WDO' : 'WIN';
  try {
    persistentWorkerProc.stdin.write(`CAPTURE ${tgt}\n`);
  } catch (err) {
    flushWorkerError(`Falha ao escrever no worker persistente: ${err.message}`);
  }
}

function ensurePersistentWorker() {
  if (persistentWorkerProc && !persistentWorkerProc.killed) return;
  persistentWorkerReady = false;
  persistentBuffer = '';
  persistentWorkerProc = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', PERSISTENT_WORKER_SCRIPT], {
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe']
  });

  persistentWorkerProc.stdout.setEncoding('utf8');
  persistentWorkerProc.stdout.on('data', chunk => {
    persistentBuffer += chunk;
    let idx;
    while ((idx = persistentBuffer.indexOf('\n')) !== -1) {
      const line = persistentBuffer.slice(0, idx).trim();
      persistentBuffer = persistentBuffer.slice(idx + 1);
      if (!line) continue;
      let parsed = null;
      try { parsed = JSON.parse(line); } catch { continue; }
      if (parsed && parsed.ready === true) {
        persistentWorkerReady = true;
        processNextWorkerRequest();
        continue;
      }
      if (inFlightCapture) {
        clearTimeout(inFlightCapture.timer);
        inFlightCapture.resolve(parsed);
        inFlightCapture = null;
        processNextWorkerRequest();
      }
    }
  });

  persistentWorkerProc.on('exit', code => {
    persistentWorkerProc = null;
    persistentWorkerReady = false;
    flushWorkerError(`Worker persistente encerrado (exit ${code}).`);
  });

  persistentWorkerProc.on('error', err => {
    persistentWorkerProc = null;
    persistentWorkerReady = false;
    flushWorkerError(`Erro no worker persistente: ${err.message}`);
  });
}

function shutdownPersistentWorker() {
  if (persistentWorkerProc) {
    try { persistentWorkerProc.stdin.write('QUIT\n'); } catch {}
    try { persistentWorkerProc.kill(); } catch {}
    persistentWorkerProc = null;
    persistentWorkerReady = false;
  }
}

function normalizeAsset(code) {
  const c = String(code || '').toUpperCase();
  if (c.startsWith('WDO') || c.startsWith('DOL')) return 'WDO';
  if (c.startsWith('WIN') || c.startsWith('IND')) return 'WIN';
  return null;
}

function fallbackSingleShotExtractor(targetAsset = 'WIN') {
  const tgt = targetAsset === 'WDO' ? 'WDO' : 'WIN';
  return new Promise(resolve => {
    execFile('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', EXTRACTOR_SCRIPT, '-TargetAsset', tgt],
      { windowsHide: true, timeout: 15000, maxBuffer: 4 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) return resolve({ success: false, error: stderr || error.message });
        try {
          resolve(JSON.parse(stdout.trim()));
        } catch (e) {
          resolve({ success: false, error: `Saída do extrator inválida: ${e.message}` });
        }
      });
  });
}

function defaultExtractor(targetAsset = 'WIN') {
  const tgt = targetAsset === 'WDO' ? 'WDO' : 'WIN';
  return new Promise(resolve => {
    try {
      ensurePersistentWorker();
      const timer = setTimeout(() => {
        if (inFlightCapture && inFlightCapture.resolve === resolve) {
          inFlightCapture = null;
          shutdownPersistentWorker();
          fallbackSingleShotExtractor(tgt).then(resolve);
        } else {
          pendingQueue = pendingQueue.filter(p => p.resolve !== resolve);
          fallbackSingleShotExtractor(tgt).then(resolve);
        }
      }, 15000);
      pendingQueue.push({ resolve, timer, targetAsset: tgt });
      processNextWorkerRequest();
    } catch {
      fallbackSingleShotExtractor(tgt).then(resolve);
    }
  });
}

class LiveMarketFeed extends EventEmitter {
  constructor(options = {}) {
    super();
    this.extractor = options.extractor || defaultExtractor;
    this.now = options.now || (() => Date.now());
    this.maxAgeMs = options.maxAgeMs || 12000;
    this.maxJumpPct = options.maxJumpPct || 2.5; // salto > 2,5% entre leituras = erro de OCR
    this.maxDeltaJump = options.maxDeltaJump || 6000; // contratos de delta acumulado entre duas leituras (~5s)
    this.maxCandles = options.maxCandles || 600;
    this.persistFile = options.persistFile || null;
    this.enableNelogicaBinarySync = Boolean(options.enableNelogicaBinarySync);
    this.lastBinarySyncAt = { WIN: 0, WDO: 0 };
    this.lastSavedAt = 0;
    this.reset();
    this.loadPersisted();
  }

  /**
   * Sincroniza candles reais de 1 minuto (com volume comprador/vendedor exato da B3)
   * diretamente do banco binário atualizado em tempo real pelo ProfitPro no disco local.
   */
  syncNelogicaBinaryCandles(asset, requireFreshPeer = false) {
    if (!this.enableNelogicaBinarySync) return;
    const now = this.now();
    if (now - (this.lastBinarySyncAt[asset] || 0) < 15000) return;
    this.lastBinarySyncAt[asset] = now;
    try {
      const fs = require('fs');
      const baseDirs = [
        'C:\\Users\\antho\\AppData\\Roaming\\Nelogica\\Profit\\database\\assets',
        'C:\\Users\\antho\\AppData\\Roaming\\Nelogica\\ToroTrader\\database\\assets'
      ];
      const prefix = asset === 'WDO' ? 'WDO' : 'WIN';
      let bestFile = null;
      let bestMtime = 0;
      for (const bDir of baseDirs) {
        if (!fs.existsSync(bDir)) continue;
        const subDirs = fs.readdirSync(bDir).filter(d => d.toUpperCase().startsWith(prefix) && d.endsWith('_F_0'));
        for (const sd of subDirs) {
          const fullSub = path.join(bDir, sd);
          const minFiles = fs.readdirSync(fullSub).filter(f => f.includes('_1_1_1_1_0_') && f.endsWith('.min'));
          for (const mf of minFiles) {
            const fp = path.join(fullSub, mf);
            const st = fs.statSync(fp);
            if (st.size >= 1280 && st.mtimeMs > bestMtime) {
              bestMtime = st.mtimeMs;
              bestFile = { path: fp, size: st.size };
            }
          }
        }
      }
      if (!bestFile) {
        if (requireFreshPeer) this.simultaneousFeedStatus[asset] = 'INDISPONIVEL_SEM_ARQUIVO_ATUAL';
        return;
      }
      if (requireFreshPeer && (now - bestMtime) > 15 * 60 * 1000) {
        this.simultaneousFeedStatus[asset] = 'INDISPONIVEL_SEM_FEED_ATUAL';
        return;
      }
      if (requireFreshPeer) this.simultaneousFeedStatus[asset] = 'DISPONIVEL_BINARIO_ATUAL';

      const recSize = 128;
      const totalRecs = Math.floor(bestFile.size / recSize);
      const tailCount = Math.min(360, totalRecs);
      const fd = fs.openSync(bestFile.path, 'r');
      const buf = Buffer.alloc(tailCount * recSize);
      fs.readSync(fd, buf, 0, buf.length, (totalRecs - tailCount) * recSize);
      fs.closeSync(fd);

      const currentMinute = Math.floor(now / 60000) * 60000;
      const maxAgeWindowMs = 72 * 3600 * 1000; // Últimas 72h reais (inclui sessão atual + pregão anterior p/ PDH/PDL)
      const byMinute = new Map();
      for (const existing of (this.candles[asset] || [])) {
        if (existing && existing.minuteStart) byMinute.set(existing.minuteStart, existing);
      }

      let dayStrCurr = '';
      let dayCumDelta = 0;
      for (let i = 0; i < tailCount; i++) {
        const o = i * recSize;
        const rawDate = buf.readDoubleLE(o);
        if (!(rawDate > 45000 && rawDate < 58000)) continue;
        const msLocal = Math.round((rawDate - 25569) * 86400 * 1000);
        const dLocal = new Date(msLocal);
        const yyyy = dLocal.getUTCFullYear();
        const mm = String(dLocal.getUTCMonth() + 1).padStart(2, '0');
        const dd = String(dLocal.getUTCDate()).padStart(2, '0');
        const hh = String(dLocal.getUTCHours()).padStart(2, '0');
        const min = String(dLocal.getUTCMinutes()).padStart(2, '0');
        const isoBrt = `${yyyy}-${mm}-${dd}T${hh}:${min}:00-03:00`;
        const epochUtc = Math.floor((msLocal + 3 * 3600 * 1000) / 60000) * 60000;
        if (now - epochUtc > maxAgeWindowMs || epochUtc > currentMinute + 60000) continue;

        const open = buf.readDoubleLE(o + 16);
        const high = buf.readDoubleLE(o + 24);
        const low = buf.readDoubleLE(o + 32);
        const close = buf.readDoubleLE(o + 40);
        const finVol = buf.readDoubleLE(o + 48);
        const trades = Number(buf.readBigInt64LE(o + 56));
        const buyFin = buf.readDoubleLE(o + 72);
        const sellFin = buf.readDoubleLE(o + 80);
        if (!(open > 0 && high >= low && close > 0)) continue;

        const ptVal = asset === 'WIN' ? 0.2 : 10.0;
        const denom = Math.max(1, close * ptVal);
        const buyContracts = Math.round(buyFin / denom);
        const sellContracts = Math.round(sellFin / denom);
        const totContracts = Math.max(buyContracts + sellContracts, Math.round(finVol / denom));
        const deltaContracts = buyContracts - sellContracts;

        const dayKey = `${yyyy}-${mm}-${dd}`;
        if (dayKey !== dayStrCurr) { dayStrCurr = dayKey; dayCumDelta = 0; }
        dayCumDelta += deltaContracts;

        byMinute.set(epochUtc, {
          minuteStart: epochUtc,
          time: isoBrt,
          timestamp: epochUtc,
          open,
          high,
          low,
          close,
          volume: totContracts,
          buyerVolume: buyContracts,
          sellerVolume: sellContracts,
          trades,
          candleDelta: deltaContracts,
          cumDelta: dayCumDelta,
          volumeAvailable: totContracts > 0,
          isClosed: epochUtc < currentMinute,
          source: 'LIVE_FEED_PROFIT_BINARY'
        });
      }

      if (byMinute.size > 0) {
        const merged = Array.from(byMinute.values()).sort((a, b) => a.minuteStart - b.minuteStart);
        this.candles[asset] = merged.slice(-this.maxCandles);
      }
    } catch { /* fallback silencioso se arquivo estiver em lock momentaneo */ }
  }

  /** Candles ao vivo sobrevivem a reinício: só candles recentes (<6h) do próprio feed ao vivo. */
  loadPersisted() {
    if (!this.persistFile) return;
    try {
      const fs = require('fs');
      if (!fs.existsSync(this.persistFile)) return;
      const data = JSON.parse(fs.readFileSync(this.persistFile, 'utf8'));
      const now = this.now();
      for (const asset of ['WIN', 'WDO']) {
        const list = Array.isArray(data[asset]) ? data[asset] : [];
        const fresh = list.filter(c => c && c.source === 'LIVE_FEED_TORO_OCR' && now - c.minuteStart <= 6 * 3600 * 1000);
        if (fresh.length > 0 && now - fresh[fresh.length - 1].minuteStart <= 6 * 3600 * 1000) {
          fresh.forEach(c => { c.isClosed = true; });
          this.candles[asset] = fresh.slice(-this.maxCandles);
        }
      }
    } catch { /* arquivo corrompido: começa vazio */ }
  }

  savePersisted(force = false) {
    if (!this.persistFile) return;
    const now = this.now();
    if (!force && now - this.lastSavedAt < 30000) return;
    this.lastSavedAt = now;
    try {
      require('fs').writeFileSync(this.persistFile, JSON.stringify({ savedAt: new Date(now).toISOString(), WIN: this.candles.WIN, WDO: this.candles.WDO }), 'utf8');
    } catch { /* defensivo */ }
  }

  /** Reancora delta/volume acumulados sem perder candles (troca de conta não muda o mercado). */
  reanchor() {
    this.hasInitializedDelta = { WIN: false, WDO: false };
    this.deltaRejects = { WIN: 0, WDO: 0 };
    this.lastFinVol = { WIN: 0, WDO: 0 };
    this.lastPrice = { WIN: null, WDO: null };
    this.lastValidAt = { WIN: null, WDO: null };
    this.consecutiveFailures = 0;
  }

  reset() {
    this.candles = { WIN: [], WDO: [] };
    this.lastPrice = { WIN: null, WDO: null };
    this.lastValidAt = { WIN: null, WDO: null };
    this.lastDelta = { WIN: 0, WDO: 0 };
    this.lastCandleDelta = { WIN: 0, WDO: 0 };
    this.lastFinVol = { WIN: 0, WDO: 0 };
    this.deltaRejects = { WIN: 0, WDO: 0 };
    this.hasInitializedDelta = { WIN: false, WDO: false };
    this.lastAggressionRatio = { WIN: 50.0, WDO: 50.0 };
    this.lastSnapshot = null;
    this.lastValidSnapshot = null;
    this.cachedIndicators = {};
    this.lastError = null;
    this.lastLatencyMs = 0;
    this.consecutiveFailures = 0;
    this.divergenceLog = [];
    this.simultaneousFeedStatus = { WIN: 'INDISPONIVEL', WDO: 'INDISPONIVEL' };
    this.stats = { polls: 0, valid: 0, rejected: 0, recoveries: 0 };
  }

  validateSnapshot(snap) {
    if (!snap || !snap.success) return { valid: false, reason: (snap && snap.error) || 'Leitura da plataforma falhou.' };
    const md = snap.marketData || {};
    const c = md.candle || {};
    const asset = normalizeAsset(snap.platformState && snap.platformState.asset);
    if (!asset) return { valid: false, reason: 'Ativo do gráfico não identificado (WIN/WDO).' };
    if (snap.priceValidation && snap.priceValidation.valid === false) {
      const pv = snap.priceValidation;
      const entry = {
        at: new Date(this.now()).toISOString(),
        asset,
        status: pv.status || 'DIVERGENCIA_PRECO',
        candleClose: pv.candleClose,
        domLastPrice: pv.domLastPrice,
        divergencePts: pv.divergencePts,
        origin: pv.origin || 'EXTRACTOR'
      };
      this.divergenceLog = (this.divergenceLog || []).concat(entry).slice(-100);
      return {
        valid: false,
        reason: `Preço rejeitado por divergência cruzada (${pv.status}: candle=${pv.candleClose}, dom=${pv.domLastPrice}, diff=${pv.divergencePts} pts).`
      };
    }
    if (!(c.close > 0)) return { valid: false, reason: 'Preço atual não lido na tela (OCR sem cotação).' };
    if (c.high > 0 && c.low > 0) {
      if (c.high < c.low) return { valid: false, reason: `OHLC incoerente (máx ${c.high} < mín ${c.low}).` };
      if (c.close > c.high || c.close < c.low) return { valid: false, reason: `Fechamento ${c.close} fora da faixa ${c.low}-${c.high}.` };
    }
    const prev = this.lastPrice[asset];
    if (prev) {
      const jump = Math.abs(c.close - prev) / prev * 100;
      const isReplaySnap = Boolean(snap && snap.platformState && snap.platformState.isReplay);
      const maxAllowedJump = isReplaySnap ? 8.0 : this.maxJumpPct;
      if (jump > maxAllowedJump) return { valid: false, reason: `Salto implausível de ${jump.toFixed(2)}% entre leituras (provável erro de OCR).` };
    }
    return { valid: true, asset, price: c.close, candle: c, marketData: md };
  }

  /**
   * Agrega leituras ao vivo em candles de 1 minuto.
   * - Volume e delta do candle = VARIAÇÃO dentro do minuto (nunca o acumulado do dia).
   * - Delta acumulado lido por OCR passa por filtro de plausibilidade (salto absurdo = erro de leitura).
   * - Primeiro tick após conectar apenas ancora os acumulados: fluxo anterior à conexão é desconhecido.
   */
  ingestTick(asset, price, ts, candleData = {}, marketData = {}) {
    const minuteStart = Math.floor(ts / 60000) * 60000;
    const list = this.candles[asset];
    const last = list[list.length - 1];
    const pointValue = asset === 'WIN' ? 0.2 : 10;

    // ---- Delta acumulado (contratos) com filtro de plausibilidade ----
    const rawDelta = Number(marketData.cumulativeDeltaNumeric);
    const deltaReadable = Number.isFinite(rawDelta) && (marketData.cumulativeDelta !== '' && marketData.cumulativeDelta !== undefined);
    let cumDelta = this.lastDelta[asset];
    if (deltaReadable) {
      if (!this.hasInitializedDelta[asset]) {
        this.hasInitializedDelta[asset] = true;
        cumDelta = rawDelta;
        this.deltaRejects[asset] = 0;
      } else if (Math.abs(rawDelta - this.lastDelta[asset]) <= this.maxDeltaJump) {
        cumDelta = rawDelta;
        this.deltaRejects[asset] = 0;
      } else {
        this.deltaRejects[asset] = (this.deltaRejects[asset] || 0) + 1;
        if (this.deltaRejects[asset] >= 3) {
          // Três leituras consistentes no novo patamar: reancora sem gerar fluxo artificial
          cumDelta = rawDelta;
          this.deltaRejects[asset] = 0;
          if (last) last.openCumDelta = cumDelta;
        }
      }
    }
    this.lastDelta[asset] = cumDelta;

    // ---- Volume financeiro acumulado (R$) com filtro de monotonicidade ----
    const rawFin = Number(marketData.financialVolume);
    let cumFin = this.lastFinVol[asset] || 0;
    if (rawFin > 0) {
      if (!cumFin || (rawFin >= cumFin && rawFin <= cumFin * 1.05)) cumFin = rawFin;
    }
    this.lastFinVol[asset] = cumFin;

    const startNew = !(last && last.minuteStart === minuteStart);
    if (startNew) {
      if (last) last.isClosed = true;
      const openPx = last ? price : (candleData.open > 0 ? candleData.open : price);
      const highPx = last ? price : (candleData.high > 0 ? Math.max(candleData.high, price) : price);
      const lowPx  = last ? price : (candleData.low > 0 ? Math.min(candleData.low, price) : price);
      list.push({
        minuteStart,
        time: new Date(minuteStart).toISOString(),
        timestamp: minuteStart,
        open: openPx,
        high: highPx,
        low: lowPx,
        close: price,
        volume: 0,
        buyerVolume: 0,
        sellerVolume: 0,
        volumeAvailable: false,
        openCumDelta: cumDelta,
        openFinVol: cumFin,
        cumDelta,
        ticks: 1,
        isClosed: false,
        source: 'LIVE_FEED_TORO_OCR'
      });
      if (list.length > this.maxCandles) list.shift();
    } else {
      last.high = Math.max(last.high, price);
      last.low = Math.min(last.low, price);
      last.close = price;
      last.cumDelta = cumDelta;
      last.ticks++;
    }

    const cur = list[list.length - 1];
    let candleDelta = cumDelta - (cur.openCumDelta || 0);
    const finStep = Math.max(0, cumFin - (cur.openFinVol || 0));
    const contractsFromFin = price > 0 ? Math.round(finStep / (price * pointValue)) : 0;
    let volContracts = Math.max(Math.abs(candleDelta), contractsFromFin);

    // Se o indicador 'TR - Volume de Agressao' do grafico estiver visivel, incorpora agressao real se variacao incremental ainda for 0
    const trBuy = Number(marketData.candleBuyAggression) || 0;
    const trSell = Number(marketData.candleSellAggression) || 0;
    if (volContracts === 0 && (trBuy > 0 || trSell > 0)) {
      cur.buyerVolume = Math.round(trBuy);
      cur.sellerVolume = Math.round(trSell);
      cur.volume = cur.buyerVolume + cur.sellerVolume;
      cur.volumeAvailable = cur.volume > 0;
      candleDelta = cur.buyerVolume - cur.sellerVolume;
      cur.candleDelta = candleDelta;
    } else if (volContracts > 0 || cur.source === 'LIVE_FEED_TORO_OCR') {
      cur.volume = volContracts;
      cur.buyerVolume = Math.max(0, Math.round((volContracts + candleDelta) / 2));
      cur.sellerVolume = Math.max(0, Math.round((volContracts - candleDelta) / 2));
      cur.volumeAvailable = volContracts > 0;
      cur.candleDelta = candleDelta;
    }

    const tot = (cur.buyerVolume || 0) + (cur.sellerVolume || 0);
    const pmBuyPct = marketData.powerMeters && Number(marketData.powerMeters.aggressionBuyPct) > 0
      ? Number(marketData.powerMeters.aggressionBuyPct)
      : null;
    const domBuyPct = marketData.orderFlow && Number(marketData.orderFlow.sessionBuyAggressionPct) > 0
      ? Number(marketData.orderFlow.sessionBuyAggressionPct)
      : null;
    this.lastAggressionRatio[asset] = tot > 0
      ? Math.round((cur.buyerVolume / tot) * 1000) / 10
      : (pmBuyPct !== null ? pmBuyPct : (domBuyPct !== null ? domBuyPct : 50.0));
    this.lastCandleDelta[asset] = cur.candleDelta || candleDelta;
  }

  async poll(targetAsset = 'WIN') {
    this.stats.polls++;
    let snap;
    try {
      snap = await this.extractor(targetAsset);
    } catch (err) {
      snap = { success: false, error: err.message };
    }
    const ts = this.now();
    this.lastLatencyMs = Number(snap && snap.latencyMs) || 0;
    this.lastSnapshot = { ...snap, receivedAt: ts };
    const v = this.validateSnapshot(snap);
    if (!v.valid) {
      this.stats.rejected++;
      this.consecutiveFailures++;
      this.lastError = v.reason;
      return { valid: false, reason: v.reason, snapshot: this.lastSnapshot, consecutiveFailures: this.consecutiveFailures };
    }
    if (this.consecutiveFailures > 0) {
      this.stats.recoveries++;
    }
    this.consecutiveFailures = 0;
    this.stats.valid++;
    this.lastError = null;
    this.lastPrice[v.asset] = v.price;
    this.lastValidAt[v.asset] = ts;
    this.lastValidSnapshot = this.lastSnapshot;
    this.lastValidSnapshotByAsset = this.lastValidSnapshotByAsset || {};
    this.lastValidSnapshotByAsset[v.asset] = this.lastSnapshot;
    this.syncNelogicaBinaryCandles(v.asset);
    const peerAsset = v.asset === 'WIN' ? 'WDO' : 'WIN';
    this.syncNelogicaBinaryCandles(peerAsset, true);
    this.simultaneousFeedStatus[v.asset] = 'DISPONIVEL_AO_VIVO';
    this.ingestTick(v.asset, v.price, ts, v.candle, v.marketData);
    try {
      const perceptionEngine = require('./market-perception-engine');
      this.lastEventPerception = perceptionEngine.processOrderFlowEvent({
        ativo: v.asset,
        timestampMs: ts,
        price: v.price,
        marketData: v.marketData
      });
    } catch { /* isolamento defensivo */ }
    this.savePersisted();
    this.emit('tick', {
      asset: v.asset,
      price: v.price,
      cumulativeDelta: this.lastDelta[v.asset],
      aggressionRatio: this.lastAggressionRatio[v.asset],
      latencyMs: this.lastLatencyMs,
      ts
    });
    return {
      valid: true,
      asset: v.asset,
      price: v.price,
      cumulativeDelta: this.lastDelta[v.asset],
      aggressionRatio: this.lastAggressionRatio[v.asset],
      latencyMs: this.lastLatencyMs,
      snapshot: this.lastSnapshot
    };
  }

  isFresh(asset) {
    const t = this.lastValidAt[asset];
    return !!t && (this.now() - t) <= this.maxAgeMs;
  }

  getCandles(asset) {
    return (this.candles[asset] || []).slice();
  }

  getPlatformIndicators(targetAsset = null) {
    const byAsset = this.lastValidSnapshotByAsset || {};
    const s = (targetAsset && byAsset[targetAsset]) ? byAsset[targetAsset] : this.lastValidSnapshot;
    if (!s || !s.marketData) return null;
    const { candle, ...ind } = s.marketData;
    const now = this.now();
    const cacheKey = normalizeAsset(s.platformState && s.platformState.asset) || targetAsset || 'WIN';
    this.cachedIndicatorsByAsset = this.cachedIndicatorsByAsset || {};
    this.cachedIndicators = this.cachedIndicatorsByAsset[cacheKey] = (this.cachedIndicatorsByAsset[cacheKey] || {});
    for (const k of ['vwap', 'vwapDaily', 'anchoredVwap', 'ema9', 'ema21', 'ema200', 'atrUpper', 'atrLower', 'poc', 'vah', 'val', 'rsi', 'stochRsi', 'ravi', 'financialVolume', 'cumulativeDeltaNumeric', 'candleBuyAggression', 'candleSellAggression', 'candleDeltaSaldo']) {
      if (typeof ind[k] === 'number' && ind[k] !== 0 && ind[k] !== -1) {
        this.cachedIndicators[k] = { v: ind[k], ts: now };
      } else if (this.cachedIndicators[k] && (now - this.cachedIndicators[k].ts) <= 15000) {
        ind[k] = this.cachedIndicators[k].v;
      }
    }

    const domSum = ind.superDomSummary || {};
    const of = ind.orderFlow || {};
    const domBidDepth = Number(domSum.bidDepthTotal || of.totalBidDepth || 0);
    const domAskDepth = Number(domSum.askDepthTotal || of.totalAskDepth || 0);
    const domTotalDepth = domBidDepth + domAskDepth;
    const domBookImbalancePct = Number.isFinite(Number(domSum.bookImbalancePct)) && domTotalDepth > 0
      ? Number(domSum.bookImbalancePct)
      : (domTotalDepth > 0 ? Math.round((domBidDepth / domTotalDepth) * 1000) / 10 : 50.0);
    const domSpreadPts = domSum.spreadPts !== undefined && domSum.spreadPts !== null ? domSum.spreadPts : (of.spreadPts !== undefined ? of.spreadPts : null);
    const domSessionBuyPct = Number(domSum.sessionBuyAggressionPct || of.sessionBuyAggressionPct || 0);
    const domSessionSellPct = Number(domSum.sessionSellAggressionPct || of.sessionSellAggressionPct || (domSessionBuyPct > 0 ? Math.round((100 - domSessionBuyPct) * 10) / 10 : 0));

    const pm = ind.powerMeters || {};
    const leftM = pm.leftMeter || {};
    const hasPmAgg = (Number(pm.aggressionBuyPct || 0) + Number(pm.aggressionSellPct || 0)) > 0;
    const hasPmPress = (Number(pm.pressureBuyPct || 0) + Number(pm.pressureSellPct || 0)) > 0;
    const powerMeterBuyPct = hasPmAgg ? Number(pm.aggressionBuyPct || 0) : 0;
    const powerMeterSellPct = hasPmAgg ? Math.round((100 - powerMeterBuyPct) * 10) / 10 : 0;
    const powerMeterPressureBuyPct = hasPmPress ? Number(pm.pressureBuyPct || 0) : 0;
    const powerMeterPressureSellPct = hasPmPress ? Math.round((100 - powerMeterPressureBuyPct) * 10) / 10 : 0;
    const powerMeterLeftBuyVol = Number(leftM.buyVol || 0);
    const powerMeterLeftSellVol = Number(leftM.sellVol || 0);

    const ubsFlow = (of.timesAndTradesTabs && of.timesAndTradesTabs.ubsFlow) || {};
    const ubsFlowDirection = ubsFlow.direction || 'NEUTRAL';
    const ubsQtyBalance = Number(ubsFlow.qtyBalance || 0);

    Object.assign(ind, {
      domBidDepth,
      domAskDepth,
      domBookImbalancePct,
      domSpreadPts,
      domSessionBuyPct,
      domSessionSellPct,
      powerMeterBuyPct,
      powerMeterSellPct,
      powerMeterPressureBuyPct,
      powerMeterPressureSellPct,
      powerMeterLeftBuyVol,
      powerMeterLeftSellVol,
      ubsFlowDirection,
      ubsQtyBalance
    });

    for (const k of ['domBidDepth', 'domAskDepth', 'domBookImbalancePct', 'domSessionBuyPct', 'domSessionSellPct', 'powerMeterLeftBuyVol', 'powerMeterLeftSellVol']) {
      if (typeof ind[k] === 'number' && ind[k] > 0) {
        this.cachedIndicators[k] = { v: ind[k], ts: now };
      } else if (this.cachedIndicators[k] && (now - this.cachedIndicators[k].ts) <= 15000) {
        ind[k] = this.cachedIndicators[k].v;
      }
    }
    // Cache em par (buy + sell sempre somam 100%, nunca mistura 100% de um tick com 48% de outro)
    if (hasPmAgg) {
      this.cachedIndicators.powerMeterAggPair = { buy: powerMeterBuyPct, sell: powerMeterSellPct, ts: now };
    } else if (this.cachedIndicators.powerMeterAggPair && (now - this.cachedIndicators.powerMeterAggPair.ts) <= 15000) {
      ind.powerMeterBuyPct = this.cachedIndicators.powerMeterAggPair.buy;
      ind.powerMeterSellPct = this.cachedIndicators.powerMeterAggPair.sell;
    }
    if (hasPmPress) {
      this.cachedIndicators.powerMeterPressPair = { buy: powerMeterPressureBuyPct, sell: powerMeterPressureSellPct, ts: now };
    } else if (this.cachedIndicators.powerMeterPressPair && (now - this.cachedIndicators.powerMeterPressPair.ts) <= 15000) {
      ind.powerMeterPressureBuyPct = this.cachedIndicators.powerMeterPressPair.buy;
      ind.powerMeterPressureSellPct = this.cachedIndicators.powerMeterPressPair.sell;
    }

    // Análise institucional completa do SuperDOM (níveis L1–L10, paredes de liquidez e desequilíbrio ponderado)
    const bids = Array.isArray(of.bids) ? of.bids.filter(l => l && l.price > 0 && l.qty > 0).slice().sort((a, b) => b.price - a.price).slice(0, 10) : [];
    const asks = Array.isArray(of.asks) ? of.asks.filter(l => l && l.price > 0 && l.qty > 0).slice().sort((a, b) => a.price - b.price).slice(0, 10) : [];
    let domStructure = null;
    if (bids.length > 0 || asks.length > 0) {
      const weights = [3.0, 2.0, 1.5, 1, 1, 1, 1, 1, 1, 1];
      const refPrice = (bids[0] && asks[0])
        ? (bids[0].price + asks[0].price) / 2
        : ((candle && candle.close > 0) ? candle.close : (bids[0]?.price || asks[0]?.price || 0));

      const bidL1L3Total = bids.slice(0, 3).reduce((acc, b) => acc + b.qty, 0);
      const askL1L3Total = asks.slice(0, 3).reduce((acc, a) => acc + a.qty, 0);
      const bidL1L10Total = bids.reduce((acc, b) => acc + b.qty, 0);
      const askL1L10Total = asks.reduce((acc, a) => acc + a.qty, 0);

      let wBid = 0;
      let wAsk = 0;
      bids.forEach((b, i) => { wBid += b.qty * (weights[i] || 1); });
      asks.forEach((a, i) => { wAsk += a.qty * (weights[i] || 1); });
      const weightedImbalancePct = (wBid + wAsk) > 0
        ? Math.round((wBid / (wBid + wAsk)) * 1000) / 10
        : 50.0;

      const avgBidQty = bids.length > 0 ? bidL1L10Total / bids.length : 0;
      const avgAskQty = asks.length > 0 ? askL1L10Total / asks.length : 0;
      const bidWallThresh = Math.max(350, avgBidQty * 2.0);
      const askWallThresh = Math.max(350, avgAskQty * 2.0);

      const bidWallLvl = bids.find(b => b.qty >= bidWallThresh) || null;
      const askWallLvl = asks.find(a => a.qty >= askWallThresh) || null;
      const strongestBidRaw = bids.length > 0 ? bids.slice().sort((a, b) => b.qty - a.qty)[0] : null;
      const strongestAskRaw = asks.length > 0 ? asks.slice().sort((a, b) => b.qty - a.qty)[0] : null;

      const formatLvl = (lvl) => lvl ? ({
        price: lvl.price,
        qty: lvl.qty,
        distPts: Math.round(Math.abs(refPrice - lvl.price) * 10) / 10
      }) : null;

      domStructure = {
        refPrice,
        bidL1L3Total,
        askL1L3Total,
        bidL1L10Total,
        askL1L10Total,
        weightedImbalancePct,
        nearestBidWall: formatLvl(bidWallLvl),
        nearestAskWall: formatLvl(askWallLvl),
        strongestBidLevel: formatLvl(strongestBidRaw),
        strongestAskLevel: formatLvl(strongestAskRaw),
        levelsCaptured: { bids: bids.length, asks: asks.length }
      };
      this.cachedIndicators.domStructure = { v: domStructure, ts: now };
    } else if (this.cachedIndicators.domStructure && (now - this.cachedIndicators.domStructure.ts) <= 15000) {
      domStructure = this.cachedIndicators.domStructure.v;
    }

    const ttTabs = of.timesAndTradesTabs || {};
    const ttVisible = Boolean(of.timesAndTradesVisible);
    const ttActiveTab = ttTabs.activeTab || 'Desconhecida';
    const ttBrokersCount = Array.isArray(ttTabs.brokersExtracted) ? ttTabs.brokersExtracted.length : 0;

    return { ...ind, domStructure, ttVisible, ttActiveTab, ttBrokersCount, provisional: true, source: 'PLATAFORMA_OCR' };
  }

  getStatus() {
    return {
      source: 'LIVE_FEED_TORO_OCR',
      lastPrice: this.lastPrice,
      lastValidAt: this.lastValidAt,
      lastDelta: this.lastDelta,
      lastAggressionRatio: this.lastAggressionRatio,
      lastLatencyMs: this.lastLatencyMs,
      consecutiveFailures: this.consecutiveFailures,
      fresh: { WIN: this.isFresh('WIN'), WDO: this.isFresh('WDO') },
      candlesCount: { WIN: this.candles.WIN.length, WDO: this.candles.WDO.length },
      lastError: this.lastError,
      stats: this.stats
    };
  }
}

module.exports = new LiveMarketFeed({
  persistFile: require('path').join(__dirname, '..', 'data', 'live-candles.json'),
  enableNelogicaBinarySync: true
});
module.exports.LiveMarketFeed = LiveMarketFeed;
module.exports.normalizeAsset = normalizeAsset;
module.exports.shutdownPersistentWorker = shutdownPersistentWorker;
module.exports.fallbackSingleShotExtractor = fallbackSingleShotExtractor;
