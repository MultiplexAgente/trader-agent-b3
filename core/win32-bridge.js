/**
 * win32-bridge.js
 * Motor Win32 nativo silencioso (hug-win32) para Toro Trader (Nelogica ProfitChart)
 * Gerencia conexão com a janela do ProfitChart, foco seguro, leitura de coordenadas
 * e disparo de ordens estritamente a mercado e zeragem de proteção.
 */

const { execFile } = require('child_process');
const path = require('path');
const fs = require('fs');

const WORKER_SCRIPT = path.join(__dirname, '..', 'scripts', 'win32-worker.ps1');

class Win32Bridge {
  constructor() {
    this.layout = null;
    this.isConnected = false;
    this.lastScanTime = null;
    this.emergencyHalt = false;
    this.lastAction = null;
  }

  /**
   * Executa uma ação via worker nativo PowerShell P/Invoke
   */
  async runWorker(action, options = {}) {
    return new Promise((resolve, reject) => {
      const args = [
        '-NoProfile',
        '-ExecutionPolicy', 'Bypass',
        '-File', WORKER_SCRIPT,
        '-Action', action
      ];

      if (options.target) {
        args.push('-Target', options.target);
      }
      if (options.asset) {
        args.push('-Asset', String(options.asset));
      }
      if (options.outputFile) {
        args.push('-OutputFile', options.outputFile);
      }
      if (options.x) {
        args.push('-X', String(options.x));
      }
      if (options.y) {
        args.push('-Y', String(options.y));
      }

      execFile('powershell', args, { windowsHide: true }, (error, stdout, stderr) => {
        if (error) {
          return reject(new Error(`Win32 worker failed: ${stderr || error.message}`));
        }
        try {
          const res = JSON.parse(stdout.trim());
          resolve(res);
        } catch (e) {
          resolve({ raw: stdout.trim() });
        }
      });
    });
  }

  /**
   * Varre e calibra a janela do Toro Trader
   */
  async scan() {
    const layout = await this.runWorker('scan');
    if (layout && layout.MainHandle && layout.MainHandle !== 0) {
      this.layout = layout;
      this.isConnected = true;
      this.lastScanTime = new Date().toISOString();
      return {
        success: true,
        connected: true,
        layout: this.layout
      };
    } else {
      this.isConnected = false;
      return {
        success: false,
        connected: false,
        message: 'Toro Trader (profitchart.exe) não detectado ou janela minimizada'
      };
    }
  }

  /**
   * Captura a tela da janela do Toro Trader
   */
  async captureScreenshot(outputFile = null) {
    if (!outputFile) {
      const dir = path.join(__dirname, '..', 'screenshots');
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      outputFile = path.join(dir, 'current_toro.png');
    }
    const result = await this.runWorker('capture', { outputFile });
    return result;
  }

  /**
   * DISPARO EXCLUSIVO A MERCADO: COMPRA
   * Dispara estritamente no botão 'C Mercado' da boleta lateral
   */
  async buyMarket(qty = 1, ativo = 'WIN') {
    if (this.emergencyHalt) {
      throw new Error('SISTEMA EM ESTADO DE EMERGÊNCIA (HALT). Ordens bloqueadas.');
    }
    const riskManager = require('./risk-manager');
    if (riskManager.currentPosition) {
      throw new Error('REGRA DE SEGURANÇA: Já existe posição aberta! É proibido abrir nova compra.');
    }
    if (riskManager.isCooldownActive()) {
      const remainingSec = Math.ceil(riskManager.getCooldownRemainingMs() / 1000);
      throw new Error(`REGRA DE COOLDOWN: Intervalo mínimo de 2 minutos não concluído. Restam ${remainingSec}s.`);
    }
    const res = await this.runWorker('click_buy', { asset: ativo });
    this.lastAction = {
      type: 'BUY_MARKET',
      ativo,
      qty,
      timestamp: new Date().toISOString(),
      result: res
    };
    return this.lastAction;
  }

  /**
   * DISPARO EXCLUSIVO A MERCADO: VENDA
   * Dispara estritamente no botão 'V Mercado' da boleta lateral
   */
  async sellMarket(qty = 1, ativo = 'WIN') {
    if (this.emergencyHalt) {
      throw new Error('SISTEMA EM ESTADO DE EMERGÊNCIA (HALT). Ordens bloqueadas.');
    }
    const riskManager = require('./risk-manager');
    if (riskManager.currentPosition) {
      throw new Error('REGRA DE SEGURANÇA: Já existe posição aberta! É proibido abrir nova venda.');
    }
    if (riskManager.isCooldownActive()) {
      const remainingSec = Math.ceil(riskManager.getCooldownRemainingMs() / 1000);
      throw new Error(`REGRA DE COOLDOWN: Intervalo mínimo de 2 minutos não concluído. Restam ${remainingSec}s.`);
    }
    const res = await this.runWorker('click_sell', { asset: ativo });
    this.lastAction = {
      type: 'SELL_MARKET',
      ativo,
      qty,
      timestamp: new Date().toISOString(),
      result: res
    };
    return this.lastAction;
  }

  /**
   * ZERAR / ENCERRAMENTO MANUAL DO USUÁRIO:
   * Dispara estritamente por ordem direta e manual do usuário.
   * O AGENTE NÃO TEM PERMISSÃO DE EXECUTAR ESTA AÇÃO AUTOMATICAMENTE.
   */
  async closePositionAndCancelOrders(reason = 'Encerramento Manual do Usuário', isManualUser = true) {
    if (!isManualUser) {
      console.warn('[BLOQUEIO DE SEGURANÇA] O robô tentou zerar/encerrar a posição, mas NÃO POSSUI PERMISSÃO. Encerramento exclusivo do usuário.');
      return { blocked: true, reason: 'Agente sem permissão de encerramento' };
    }
    const res = await this.runWorker('click_zerar');
    this.lastAction = {
      type: 'CLOSE_AND_CANCEL',
      reason,
      timestamp: new Date().toISOString(),
      result: res
    };
    return this.lastAction;
  }

  /**
   * SAÍDA INTELIGENTE ATIVA NO SIMULADOR (EARLY_LOSS_CUT / SMART_PROFIT_LOCK):
   * Encerra posição via ALT+Z (Cancelar Ordens + Zerar) EXCLUSIVAMENTE quando SIMULATION está confirmado.
   */
  async smartExitPosition(reason = 'Saída Inteligente Ativa', ativo = 'WDO', simulationConfirmed = false) {
    if (!simulationConfirmed) {
      return { blocked: true, success: false, reason: 'BLOQUEIO_SIMULADOR_EXCLUSIVO: saída ativa permitida apenas em SIMULATION confirmado.' };
    }
    const res = await this.runWorker('click_zerar', { asset: ativo });
    this.lastAction = {
      type: 'SMART_EXIT_SIMULATION',
      ativo,
      reason,
      timestamp: new Date().toISOString(),
      result: res
    };
    return this.lastAction;
  }

  /**
   * COMANDO DE EMERGÊNCIA: "PARA", "PARE" ou "STOP"
   * Interrompe imediatamente qualquer ação, bloqueia novas ordens e zera posições abertas.
   */
  async emergencyStop(triggerWord = 'STOP') {
    this.emergencyHalt = true;
    const zerarRes = await this.runWorker('click_zerar');
    this.lastAction = {
      type: 'EMERGENCY_STOP',
      triggerWord,
      timestamp: new Date().toISOString(),
      result: zerarRes
    };
    return {
      emergencyHalt: true,
      triggerWord,
      message: 'EMERGÊNCIA ACIONADA: Robô bloqueado e ordens zeradas imediatamente.',
      action: this.lastAction
    };
  }

  /**
   * Libera trava de emergência após verificação manual do usuário
   */
  resumeFromEmergency() {
    this.emergencyHalt = false;
    return { emergencyHalt: false, message: 'Operações desbloqueadas pelo operador.' };
  }

  getStatus() {
    return {
      connected: this.isConnected,
      emergencyHalt: this.emergencyHalt,
      layout: this.layout,
      lastScanTime: this.lastScanTime,
      lastAction: this.lastAction
    };
  }
  async clickConnectVisualizarAndExecute() {
    const { execFile } = require('child_process');
    const path = require('path');
    const scriptPath = path.join(__dirname, '..', 'scripts', 'connect-chat-clicker.ps1');
    return new Promise((resolve) => {
      execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath], { timeout: 15000 }, (err, stdout, stderr) => {
        if (err) return resolve({ success: false, error: err.message, stderr: String(stderr || '').trim() });
        try { resolve(JSON.parse(String(stdout).trim().split('\n').pop())); }
        catch (_) { resolve({ success: false, error: String(stdout || stderr).trim() }); }
      });
    });
  }
}

module.exports = new Win32Bridge();
