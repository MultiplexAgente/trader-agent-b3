/**
 * environment-manager.js
 * Seletor Centralizado de Ambiente Operacional — Agente Trader B3
 *
 * REGRAS (Diretriz Definitiva de Autonomia):
 * - O USUÁRIO escolhe o ambiente: SIMULATION ou REAL. O sistema NUNCA altera essa escolha sozinho.
 * - O agente opera automaticamente no ambiente escolhido, sem confirmação manual por entrada.
 * - Antes e durante a execução, o ambiente detectado na plataforma é comparado com o selecionado
 *   (proteção de integridade, não autorização manual). Divergência ou ausência de evidência
 *   suspende o ENVIO de ordens, mas nunca troca o ambiente selecionado.
 * - Quantidade de contratos é definida pelo usuário (1 a 100). Nunca aumenta automaticamente.
 *
 * LIMITAÇÃO DOCUMENTADA DA PLATAFORMA:
 * - O Toro Trader / ProfitChart não expõe API de conta. A identificação é feita por OCR da janela.
 * - Conta de simulação: há marcadores textuais positivos (ex.: "Simulador", "Sim 1").
 * - Conta real: o Toro não exibe um marcador textual "Conta Real" padronizado. Quando não há
 *   marcador explícito, a evidência é a AUSÊNCIA de marcador de simulador/replay com OCR íntegro
 *   (confiança MEDIA). Isso é sempre informado no resultado da validação.
 */

const fs = require('fs');
const path = require('path');
const EventEmitter = require('events');

const DATA_DIR = path.join(__dirname, '..', 'data');
const CONFIG_FILE = path.join(DATA_DIR, 'operational-environment.json');

const VALID_ENVIRONMENTS = ['SIMULATION']; // RESTRIÇÃO ABSOLUTA: SOMENTE SIMULADOR
const SIMULATION_ONLY_MODE = true;
const MAX_CONTRACTS_ARCHITECTURE = 10; // Limite conservador de exposição em simulador
const MIN_OCR_LINES_FOR_EVIDENCE = 15;

const SIMULATOR_MARKERS = [
  /\bSimulador\b/i,
  /\bSimula[cç][aã]o\b/i,
  /\bConta\s+Simulada\b/i,
  /\bSim\s*[0-9]+\b/
];
const REAL_MARKERS = [
  /\bConta\s+Real\b/i,
  /\bProdu[cç][aã]o\b/i
];
const REPLAY_MARKERS = [/\bReplay\b/i];

class EnvironmentManager extends EventEmitter {
  constructor(configFile = CONFIG_FILE) {
    super();
    this.configFile = configFile;
    this.state = this.load();
    this.lastValidation = null;
  }

  defaultState() {
    return {
      selectedEnvironment: 'SIMULATION',
      engineMode: 'SIMULATION',
      approvedContracts: 1,
      realAccountDevLock: true,
      updatedAt: null,
      updatedBy: null,
      history: []
    };
  }

  load() {
    try {
      if (fs.existsSync(this.configFile)) {
        const parsed = JSON.parse(fs.readFileSync(this.configFile, 'utf8'));
        const base = this.defaultState();
        return {
          ...base,
          ...parsed,
          selectedEnvironment: VALID_ENVIRONMENTS.includes(parsed.selectedEnvironment) ? parsed.selectedEnvironment : base.selectedEnvironment,
          approvedContracts: this.clampContracts(parsed.approvedContracts),
          history: Array.isArray(parsed.history) ? parsed.history.slice(-50) : []
        };
      }
    } catch {
      // leitura defensiva
    }
    return this.defaultState();
  }

  save() {
    try {
      if (!fs.existsSync(path.dirname(this.configFile))) fs.mkdirSync(path.dirname(this.configFile), { recursive: true });
      fs.writeFileSync(this.configFile, JSON.stringify(this.state, null, 2), 'utf8');
    } catch (err) {
      console.error('[EnvironmentManager] Falha ao salvar configuração:', err.message);
    }
  }

  clampContracts(n) {
    const v = parseInt(n, 10);
    if (!Number.isFinite(v) || v < 1) return 1;
    return Math.min(MAX_CONTRACTS_ARCHITECTURE, v);
  }

  getSelectedEnvironment() {
    return this.state.selectedEnvironment;
  }

  getEngineMode() {
    return this.state.engineMode || 'REPLAY';
  }

  setEngineMode(mode, source = 'USUARIO') {
    const m = String(mode || '').toUpperCase();
    if (m === 'LIVE' || m === 'REAL') {
      return { success: false, reason: 'BLOQUEIO_SIMULADOR_EXCLUSIVO: Modo LIVE/REAL permanentemente desabilitado nesta versão. Use SIMULATION ou REPLAY.' };
    }
    if (!['REPLAY', 'SIMULATION'].includes(m)) {
      return { success: false, reason: `Modo inválido: ${mode}. Use SIMULATION ou REPLAY.` };
    }
    this.state.engineMode = m;
    this.state.selectedEnvironment = 'SIMULATION';
    this.state.updatedAt = new Date().toISOString();
    this.state.updatedBy = source;
    this.save();
    return { success: true, engineMode: m };
  }

  getApprovedContracts() {
    return this.state.approvedContracts;
  }

  /**
   * Alteração de ambiente: bloqueada para REAL nesta versão (SIMULATION obrigatório).
   */
  setEnvironment(env, source = 'USUARIO') {
    const target = String(env || '').toUpperCase();
    if (source !== 'USUARIO') {
      return { success: false, reason: 'Somente o usuário pode alterar o ambiente operacional.' };
    }
    if (target !== 'SIMULATION') {
      return { success: false, reason: 'BLOQUEIO_SIMULADOR_EXCLUSIVO: Operações em conta REAL estão permanentemente bloqueadas. Apenas SIMULATION é permitido.' };
    }
    const previous = this.state.selectedEnvironment;
    this.state.selectedEnvironment = 'SIMULATION';
    this.state.updatedAt = new Date().toISOString();
    this.state.updatedBy = source;
    this.state.history.push({ type: 'ENVIRONMENT', from: previous, to: 'SIMULATION', at: this.state.updatedAt });
    this.state.history = this.state.history.slice(-50);
    this.lastValidation = null;
    this.save();
    this.emit('environment_changed', { from: previous, to: 'SIMULATION' });
    return { success: true, selectedEnvironment: 'SIMULATION', previous };
  }

  /**
   * Quantidade de contratos: exclusiva do usuário (1 a 100).
   */
  setApprovedContracts(n, source = 'USUARIO') {
    if (source !== 'USUARIO') {
      return { success: false, reason: 'Somente o usuário pode alterar a quantidade de contratos.' };
    }
    const value = this.clampContracts(n);
    const previous = this.state.approvedContracts;
    this.state.approvedContracts = value;
    this.state.updatedAt = new Date().toISOString();
    this.state.updatedBy = source;
    this.state.history.push({ type: 'CONTRACTS', from: previous, to: value, at: this.state.updatedAt });
    this.state.history = this.state.history.slice(-50);
    this.save();
    return { success: true, approvedContracts: value, previous };
  }

  /**
   * Classifica o ambiente exibido na plataforma a partir de um snapshot do extrator OCR.
   */
  classifyPlatformAccount(snapshot) {
    const evidence = [];
    if (!snapshot || !snapshot.success) {
      evidence.push(`Leitura da plataforma indisponível${snapshot && snapshot.error ? `: ${snapshot.error}` : ''}.`);
      return { detected: 'INDETERMINADO', confidence: 'NENHUMA', evidence };
    }

    const rawText = snapshot.rawText || '';
    const lines = snapshot.rawLinesCount || 0;
    const price = snapshot.marketData && snapshot.marketData.candle ? snapshot.marketData.candle.close : 0;

    const simHit = SIMULATOR_MARKERS.find(r => r.test(rawText));
    const realHit = REAL_MARKERS.find(r => r.test(rawText));
    const replayHit = REPLAY_MARKERS.find(r => r.test(rawText)) || (snapshot.platformState && snapshot.platformState.isReplay);

    if (simHit) {
      evidence.push(`Marcador de simulador encontrado na tela (${simHit}).`);
      return { detected: 'SIMULATION', confidence: 'ALTA', evidence };
    }
    if (replayHit) {
      evidence.push('Plataforma em modo Replay (ambiente simulado da própria Toro).');
      return { detected: 'SIMULATION', confidence: 'ALTA', evidence, platformReplay: true };
    }
    if (realHit) {
      evidence.push(`Marcador de conta real encontrado na tela (${realHit}).`);
      return { detected: 'REAL', confidence: 'ALTA', evidence };
    }

    if (lines < MIN_OCR_LINES_FOR_EVIDENCE || !(price > 0)) {
      evidence.push(`OCR sem conteúdo suficiente para inferir a conta (${lines} linhas lidas, preço ${price || 'não lido'}).`);
      return { detected: 'INDETERMINADO', confidence: 'NENHUMA', evidence };
    }

    evidence.push(`Nenhum marcador de simulador/replay com OCR íntegro (${lines} linhas, preço ${price}). Toro não exibe marcador textual de conta real: inferência por ausência.`);
    return { detected: 'REAL', confidence: 'MEDIA', evidence };
  }

  setRealAccountDevLock(locked, source = 'USUARIO') {
    if (source !== 'USUARIO') {
      return { success: false, reason: 'Somente o usuário pode alterar a trava de desenvolvimento da conta real.' };
    }
    this.state.realAccountDevLock = Boolean(locked);
    this.state.updatedAt = new Date().toISOString();
    this.save();
    return { success: true, realAccountDevLock: this.state.realAccountDevLock };
  }

  /**
   * Valida se o ambiente da plataforma corresponde ao selecionado pelo usuário.
   * Nunca altera a seleção. Retorna canExecute=false em divergência, sem evidência, ou se trava de dev estiver ativa para REAL.
   */
  validate(snapshot) {
    const selected = this.state.selectedEnvironment;
    if (selected === 'REAL' && this.state.realAccountDevLock) {
      const lockedRes = {
        selectedEnvironment: selected,
        detectedEnvironment: 'BLOQUEIO_DEV_ATIVO',
        confidence: 'ALTA',
        status: 'CONTA_REAL_DESABILITADA_EM_DEV',
        canExecute: false,
        evidence: ['Trava de segurança de desenvolvimento/testes ativa (realAccountDevLock=true).'],
        platformReplay: false,
        message: 'Capacidade REAL preservada na arquitetura, porém desabilitada durante desenvolvimento/testes.',
        validatedAt: new Date().toISOString()
      };
      this.lastValidation = lockedRes;
      return lockedRes;
    }
    const cls = this.classifyPlatformAccount(snapshot);
    let status;
    if (cls.detected === 'INDETERMINADO') status = 'INDETERMINADO';
    else if (cls.detected === selected) status = 'CONFIRMADO';
    else status = 'DIVERGENTE';

    const result = {
      selectedEnvironment: selected,
      detectedEnvironment: cls.detected,
      confidence: cls.confidence,
      status,
      canExecute: status === 'CONFIRMADO',
      evidence: cls.evidence,
      platformReplay: !!cls.platformReplay,
      message: status === 'CONFIRMADO'
        ? `Ambiente ${selected} confirmado na plataforma (confiança ${cls.confidence}).`
        : status === 'DIVERGENTE'
          ? `Plataforma aparenta estar em ${cls.detected}, mas o ambiente selecionado é ${selected}. Envio de ordens suspenso até a plataforma corresponder à seleção.`
          : 'Não há evidência suficiente para identificar a conta da plataforma. Envio de ordens suspenso até leitura confiável.',
      validatedAt: new Date().toISOString()
    };
    this.lastValidation = result;
    return result;
  }

  getState() {
    return {
      selectedEnvironment: this.state.selectedEnvironment,
      approvedContracts: this.state.approvedContracts,
      maxContractsArchitecture: MAX_CONTRACTS_ARCHITECTURE,
      updatedAt: this.state.updatedAt,
      updatedBy: this.state.updatedBy,
      lastValidation: this.lastValidation,
      detectionLimitations: 'Conta identificada por OCR da janela do Toro. Simulação tem marcador positivo; conta real é inferida pela ausência de marcador de simulador/replay com OCR íntegro (confiança MEDIA), salvo se a tela exibir "Conta Real".'
    };
  }
}

module.exports = new EnvironmentManager();
module.exports.EnvironmentManager = EnvironmentManager;
