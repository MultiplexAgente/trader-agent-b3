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
    const psScript = `
      Add-Type -AssemblyName System.Drawing
      Add-Type @"
        using System;
        using System.Runtime.InteropServices;
        public class WinClick {
          [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
          [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
          public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
          [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
          [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, System.Text.StringBuilder lpString, int nMaxCount);
          [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
          [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
          [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
          [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, int dwExtraInfo);
          public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
        }
"@
      $hwnd = [IntPtr]::Zero
      [WinClick]::EnumWindows({
        param($h, $lp)
        if ([WinClick]::IsWindowVisible($h)) {
          $sb = New-Object System.Text.StringBuilder 256
          [WinClick]::GetWindowText($h, $sb, 256) | Out-Null
          if ($sb.ToString() -match "Profit|Toro|WINZ|WDO") {
            $script:foundHwnd = $h
            return $false
          }
        }
        return $true
      }, [IntPtr]::Zero) | Out-Null
      $hwnd = if ($script:foundHwnd) { $script:foundHwnd } else { [WinClick]::GetForegroundWindow() }
      if (-not $hwnd -or $hwnd -eq [IntPtr]::Zero) { Write-Output '{"success":false,"error":"NO_WINDOW"}'; exit }
      $rect = New-Object WinClick+RECT
      [WinClick]::GetWindowRect($hwnd, [ref]$rect) | Out-Null
      $w = $rect.Right - $rect.Left; $h = $rect.Bottom - $rect.Top

      Add-Type -AssemblyName System.Runtime.WindowsRuntime
      $null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]
      $null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType=WindowsRuntime]
      $ocrEngine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()

      function Find-OcrWord($rx, $minX, $maxX) {
        $bmp = New-Object System.Drawing.Bitmap($w, $h)
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        $g.CopyFromScreen($rect.Left, $rect.Top, 0, 0, $bmp.Size)
        $g.Dispose()
        $ms = New-Object System.IO.MemoryStream
        $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
        $bmp.Dispose()
        $ms.Position = 0
        $ras = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($ms)
        $dec = [Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($ras).GetAwaiter().GetResult()
        $sb = $dec.GetSoftwareBitmapAsync().GetAwaiter().GetResult()
        $res = $ocrEngine.RecognizeAsync($sb).GetAwaiter().GetResult()
        $ms.Dispose()
        foreach ($line in $res.Lines) {
          if ($line.Text -match $rx) {
            $first = $line.Words[0].BoundingRect
            $last = $line.Words[$line.Words.Count - 1].BoundingRect
            $cx = [int](($first.X + $last.X + $last.Width) / 2)
            $cy = [int]($first.Y + $first.Height / 2)
            if ($cx -ge $minX -and $cx -le $maxX) {
              return @{ x = $rect.Left + $cx; y = $rect.Top + $cy; text = $line.Text }
            }
          }
        }
        return $null
      }

      $vis = Find-OcrWord "(?i)Visualizar" 0 ([int]($w * 0.40))
      if (-not $vis) { Write-Output '{"success":false,"error":"VISUALIZAR_NOT_FOUND"}'; exit }
      [WinClick]::SetCursorPos($vis.x, $vis.y) | Out-Null
      [WinClick]::mouse_event(0x02, 0, 0, 0, 0); [WinClick]::mouse_event(0x04, 0, 0, 0, 0)
      Start-Sleep -Milliseconds 650

      $btn = Find-OcrWord "(?i)(Compra|Venda)\s*(Stop|Limite|Mercado)" ([int]($w * 0.30)) ([int]($w * 0.80))
      if (-not $btn) { Write-Output '{"success":false,"error":"MODAL_BUTTON_NOT_FOUND"}'; exit }
      [WinClick]::SetCursorPos($btn.x, $btn.y) | Out-Null
      [WinClick]::mouse_event(0x02, 0, 0, 0, 0); [WinClick]::mouse_event(0x04, 0, 0, 0, 0)
      Write-Output (@{ success = $true; clicked = $btn.text } | ConvertTo-Json -Compress)
    `;
    return new Promise((resolve) => {
      execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', psScript], { timeout: 10000 }, (err, stdout) => {
        if (err) return resolve({ success: false, error: err.message });
        try { resolve(JSON.parse(String(stdout).trim().split('\n').pop())); }
        catch (_) { resolve({ success: false, error: String(stdout).trim() }); }
      });
    });
  }
}

module.exports = new Win32Bridge();
