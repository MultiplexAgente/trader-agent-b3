/**
 * infrastructure-resilience.js
 * Camada Institucional de Persistência Confiável, Backup Rotativo, Disaster Recovery e Observabilidade
 *
 * CAPACIDADES:
 * 1. Persistência Atômica Write-Ahead (.tmp -> fsync -> rename) com manifesto SHA-256.
 * 2. Backups rotativos automáticos em D:\Desenvolvimento\Projetos\trader-agent-b3\data\backups.
 * 3. Disaster Recovery (auto-restauração verificada por SHA-256 se o arquivo principal corromper/truncar).
 * 4. Telemetria de latência com percentis p50 / p95 / p99 (feed OCR, ciclo decisório, envio de ordem).
 * 5. Monitoramento de recursos do processo (Heap, RSS, Event-Loop Lag, Uptime).
 * 6. Teste automatizado de continuidade de negócios (Chaos / Continuity Drill).
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const EventEmitter = require('events');

const DATA_DIR = path.join(__dirname, '..', 'data');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');

function sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function percentile(sortedArr, p) {
  if (!sortedArr || sortedArr.length === 0) return 0;
  const idx = Math.min(sortedArr.length - 1, Math.max(0, Math.ceil((p / 100) * sortedArr.length) - 1));
  return sortedArr[idx];
}

class InfrastructureResilience extends EventEmitter {
  constructor(options = {}) {
    super();
    this.dataDir = options.dataDir || DATA_DIR;
    this.backupDir = options.backupDir || BACKUP_DIR;
    this.maxBackupsPerFile = options.maxBackupsPerFile || 5;
    this.maxLatencySamples = options.maxLatencySamples || 300;
    this.bootTime = Date.now();

    this.latencySamples = {
      feedPollMs: [],
      decisionCycleMs: [],
      orderDispatchMs: []
    };

    this.eventLoopLagMs = 0;
    this.recoveryEvents = [];
    this.ensureDirectories();
    this.startEventLoopMonitor();
  }

  ensureDirectories() {
    if (!fs.existsSync(this.dataDir)) fs.mkdirSync(this.dataDir, { recursive: true });
    if (!fs.existsSync(this.backupDir)) fs.mkdirSync(this.backupDir, { recursive: true });
  }

  startEventLoopMonitor() {
    let last = process.hrtime.bigint();
    this.loopTimer = setInterval(() => {
      const now = process.hrtime.bigint();
      const elapsedMs = Number(now - last) / 1e6;
      this.eventLoopLagMs = Math.max(0, Math.round((elapsedMs - 2000) * 100) / 100);
      last = now;
    }, 2000);
    if (this.loopTimer.unref) this.loopTimer.unref();
  }

  stopMonitors() {
    if (this.loopTimer) {
      clearInterval(this.loopTimer);
      this.loopTimer = null;
    }
  }

  /**
   * Gravação atômica com verificação SHA-256 e backup rotativo.
   */
  writeAtomicJson(filePath, data, createBackup = true) {
    this.ensureDirectories();
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    const serialized = JSON.stringify(data, null, 2);
    const digest = sha256(serialized);
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    const checksumPath = `${filePath}.sha256`;

    const fd = fs.openSync(tmpPath, 'w');
    try {
      fs.writeFileSync(fd, serialized, 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }

    if (createBackup && fs.existsSync(filePath)) {
      this.rotateBackup(filePath);
    }

    fs.renameSync(tmpPath, filePath);
    fs.writeFileSync(checksumPath, JSON.stringify({ sha256: digest, updatedAt: new Date().toISOString(), bytes: Buffer.byteLength(serialized, 'utf8') }), 'utf8');
    return { success: true, sha256: digest };
  }

  rotateBackup(filePath) {
    try {
      const raw = fs.readFileSync(filePath, 'utf8');
      JSON.parse(raw); // Só faz backup de arquivo íntegro
      const base = path.basename(filePath);
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const bkpFile = path.join(this.backupDir, `${base}.${stamp}.bkp`);
      const bkpMeta = `${bkpFile}.sha256`;
      fs.writeFileSync(bkpFile, raw, 'utf8');
      fs.writeFileSync(bkpMeta, sha256(raw), 'utf8');

      const allBkps = fs.readdirSync(this.backupDir)
        .filter(f => f.startsWith(`${base}.`) && f.endsWith('.bkp'))
        .sort();
      while (allBkps.length > this.maxBackupsPerFile) {
        const oldest = allBkps.shift();
        const p = path.join(this.backupDir, oldest);
        try { fs.unlinkSync(p); } catch { /* ok */ }
        try { fs.unlinkSync(`${p}.sha256`); } catch { /* ok */ }
      }
    } catch {
      // Se o arquivo atual já estava corrompido, preserva os backups bons anteriores
    }
  }

  /**
   * Leitura verificada com Disaster Recovery automático a partir do último backup íntegro.
   */
  readVerifiedJson(filePath, fallback = null) {
    const checksumPath = `${filePath}.sha256`;
    if (fs.existsSync(filePath)) {
      try {
        const raw = fs.readFileSync(filePath, 'utf8');
        const parsed = JSON.parse(raw);
        if (fs.existsSync(checksumPath)) {
          const meta = JSON.parse(fs.readFileSync(checksumPath, 'utf8'));
          if (meta.sha256 && meta.sha256 !== sha256(raw)) {
            throw new Error('Divergência de checksum SHA-256 detectada no arquivo principal.');
          }
        }
        return { data: parsed, recovered: false, status: 'INTEGRO' };
      } catch (err) {
        return this.recoverFromBackup(filePath, err.message, fallback);
      }
    }
    return this.recoverFromBackup(filePath, 'Arquivo principal ausente', fallback);
  }

  recoverFromBackup(filePath, failureReason, fallback) {
    this.ensureDirectories();
    const base = path.basename(filePath);
    const candidates = fs.existsSync(this.backupDir)
      ? fs.readdirSync(this.backupDir).filter(f => f.startsWith(`${base}.`) && f.endsWith('.bkp')).sort().reverse()
      : [];

    for (const candidate of candidates) {
      const fullBkp = path.join(this.backupDir, candidate);
      const metaPath = `${fullBkp}.sha256`;
      try {
        const raw = fs.readFileSync(fullBkp, 'utf8');
        if (fs.existsSync(metaPath)) {
          const expected = fs.readFileSync(metaPath, 'utf8').trim();
          if (expected && expected !== sha256(raw)) continue;
        }
        const parsed = JSON.parse(raw);
        // Restaura atomicamente o arquivo principal
        this.writeAtomicJson(filePath, parsed, false);
        const evt = {
          at: new Date().toISOString(),
          file: base,
          failureReason,
          restoredFrom: candidate,
          status: 'RECUPERADO_COM_SUCESSO'
        };
        this.recoveryEvents.push(evt);
        this.emit('disaster_recovery_executed', evt);
        return { data: parsed, recovered: true, restoredFrom: candidate, status: 'RECUPERADO_DE_BACKUP' };
      } catch {
        // tenta backup anterior
      }
    }

    return { data: fallback, recovered: false, status: 'FALLBACK_INICIAL', failureReason };
  }

  recordLatency(channel, ms) {
    if (!this.latencySamples[channel] || !Number.isFinite(ms) || ms < 0) return;
    const arr = this.latencySamples[channel];
    arr.push(Math.round(ms * 100) / 100);
    if (arr.length > this.maxLatencySamples) arr.shift();
  }

  getLatencyStats(channel) {
    const arr = (this.latencySamples[channel] || []).slice().sort((a, b) => a - b);
    if (arr.length === 0) return { count: 0, p50: 0, p95: 0, p99: 0, max: 0, last: 0 };
    const raw = this.latencySamples[channel];
    return {
      count: arr.length,
      p50: percentile(arr, 50),
      p95: percentile(arr, 95),
      p99: percentile(arr, 99),
      max: arr[arr.length - 1],
      last: raw[raw.length - 1]
    };
  }

  /**
   * Teste automatizado de continuidade e recuperação de desastres (DR Drill)
   */
  runContinuityDrill() {
    const drillFile = path.join(this.backupDir, '_continuity_drill.json');
    const payloadV1 = { drillId: 1, status: 'OK_V1', records: [10, 20, 30] };
    const payloadV2 = { drillId: 2, status: 'OK_V2', records: [10, 20, 30, 40] };

    this.writeAtomicJson(drillFile, payloadV1, true);
    this.writeAtomicJson(drillFile, payloadV2, true); // Gera backup rotativo de V1
    this.rotateBackup(drillFile); // Garante backup íntegro de V2

    // Simula corrupção severa (truncamento por queda de energia)
    fs.writeFileSync(drillFile, '{"drillId": 2, "corrupted": ', 'utf8');

    const recovered = this.readVerifiedJson(drillFile, null);
    const passed = recovered.recovered === true && recovered.data && recovered.data.drillId === 2;

    // Limpeza dos artefatos de drill
    try { fs.unlinkSync(drillFile); } catch { /* ok */ }
    try { fs.unlinkSync(`${drillFile}.sha256`); } catch { /* ok */ }
    fs.readdirSync(this.backupDir)
      .filter(f => f.startsWith('_continuity_drill.json'))
      .forEach(f => { try { fs.unlinkSync(path.join(this.backupDir, f)); } catch { /* ok */ } });

    return {
      passed,
      recoveredStatus: recovered.status,
      restoredVersion: recovered.data ? recovered.data.drillId : null
    };
  }

  getObservabilityReport() {
    const mem = process.memoryUsage();
    return {
      uptimeSeconds: Math.round((Date.now() - this.bootTime) / 1000),
      resources: {
        rssMB: Math.round((mem.rss / (1024 * 1024)) * 10) / 10,
        heapUsedMB: Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10,
        heapTotalMB: Math.round((mem.heapTotal / (1024 * 1024)) * 10) / 10,
        eventLoopLagMs: this.eventLoopLagMs
      },
      latency: {
        feedPoll: this.getLatencyStats('feedPollMs'),
        decisionCycle: this.getLatencyStats('decisionCycleMs'),
        orderDispatch: this.getLatencyStats('orderDispatchMs')
      },
      disasterRecovery: {
        backupDirectory: this.backupDir,
        totalRecoveries: this.recoveryEvents.length,
        recentRecoveries: this.recoveryEvents.slice(-5)
      }
    };
  }
}

module.exports = new InfrastructureResilience();
module.exports.InfrastructureResilience = InfrastructureResilience;
