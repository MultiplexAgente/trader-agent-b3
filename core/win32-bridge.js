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
      Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @"
        using System;
        using System.Text;
        using System.Threading;
        using System.Drawing;
        using System.Drawing.Imaging;
        using System.Runtime.InteropServices;
        public class ConnectClicker {
          [DllImport("user32.dll")] public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);
          [DllImport("user32.dll")] public static extern bool SetThreadDesktop(IntPtr hDesktop);
          [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr hDesktop);
          public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
          [DllImport("user32.dll")] public static extern bool EnumDesktopWindows(IntPtr hDesktop, EnumWindowsProc lpfn, IntPtr lParam);
          [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
          [DllImport("user32.dll")] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
          [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
          [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
          [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
          [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, int dwExtraInfo);
          [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
          public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

          public static int[] CaptureProfitRect(string pngPath) {
            SetProcessDPIAware();
            IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
            int[] res = null;
            Thread th = new Thread(() => {
              if (hDesk != IntPtr.Zero) SetThreadDesktop(hDesk);
              IntPtr mainHwnd = IntPtr.Zero;
              RECT wr = new RECT();
              EnumDesktopWindows(hDesk, (h, lp) => {
                if (!IsWindowVisible(h)) return true;
                var cls = new StringBuilder(256); GetClassName(h, cls, 256);
                var title = new StringBuilder(256); GetWindowText(h, title, 256);
                if (cls.ToString() == "TProfitChartForm" || title.ToString().Contains("Toro") || title.ToString().Contains("Profit")) {
                  GetWindowRect(h, out wr);
                  if ((wr.Right - wr.Left) > 400 && (wr.Bottom - wr.Top) > 300) {
                    mainHwnd = h;
                    return false;
                  }
                }
                return true;
              }, IntPtr.Zero);
              if (mainHwnd == IntPtr.Zero) return;
              int w = wr.Right - wr.Left; int h = wr.Bottom - wr.Top;
              using (Bitmap bmp = new Bitmap(w, h, PixelFormat.Format32bppArgb)) {
                using (Graphics g = Graphics.FromImage(bmp)) {
                  g.CopyFromScreen(wr.Left, wr.Top, 0, 0, new Size(w, h));
                }
                bmp.Save(pngPath, ImageFormat.Png);
              }
              res = new int[] { wr.Left, wr.Top, w, h };
            });
            th.SetApartmentState(ApartmentState.STA);
            th.Start(); th.Join(5000);
            if (hDesk != IntPtr.Zero) CloseDesktop(hDesk);
            return res;
          }

          public static void ClickAt(int x, int y) {
            IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
            Thread th = new Thread(() => {
              if (hDesk != IntPtr.Zero) SetThreadDesktop(hDesk);
              SetCursorPos(x, y);
              Thread.Sleep(50);
              mouse_event(0x02, 0, 0, 0, 0);
              mouse_event(0x04, 0, 0, 0, 0);
            });
            th.SetApartmentState(ApartmentState.STA);
            th.Start(); th.Join(2000);
            if (hDesk != IntPtr.Zero) CloseDesktop(hDesk);
          }
        }
"@
      Add-Type -AssemblyName System.Runtime.WindowsRuntime
      $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'
      })[0]
      function Await($WinRtTask, $ResultType) {
        $netTask = $asTaskGeneric.MakeGenericMethod($ResultType).Invoke($null, @($WinRtTask))
        $netTask.Wait(-1) | Out-Null
        return $netTask.Result
      }
      [Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics,ContentType=WindowsRuntime] | Out-Null
      [Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime] | Out-Null
      [Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime] | Out-Null
      $ocr = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()

      function Find-BottomMost($pngPath, $rectArr, $rx, $minX, $maxX) {
        $f = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($pngPath)) ([Windows.Storage.StorageFile])
        $st = Await ($f.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
        try {
          $dec = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($st)) ([Windows.Graphics.Imaging.BitmapDecoder])
          $sb = Await ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
          $res = Await ($ocr.RecognizeAsync($sb)) ([Windows.Media.Ocr.OcrResult])
          $best = $null
          foreach ($line in $res.Lines) {
            if ($line.Text -match $rx) {
              $first = $line.Words[0].BoundingRect
              $last = $line.Words[$line.Words.Count - 1].BoundingRect
              $cx = [int](($first.X + $last.X + $last.Width) / 2)
              $cy = [int]($first.Y + $first.Height / 2)
              if ($cx -ge $minX -and $cx -le $maxX) {
                if (-not $best -or $cy -gt $best.cy) {
                  $best = @{ x = $rectArr[0] + $cx; y = $rectArr[1] + $cy; cy = $cy; text = $line.Text }
                }
              }
            }
          }
          return $best
        } finally { $st.Dispose() }
      }

      $tmpPng = "D:\\Desenvolvimento\\Projetos\\trader-agent-b3\\data\\tmp_connect_click.png"
      $r1 = [ConnectClicker]::CaptureProfitRect($tmpPng)
      if (-not $r1) { Write-Output '{"success":false,"error":"NO_WINDOW"}'; exit }
      $vis = Find-BottomMost $tmpPng $r1 "(?i)Visualizar" 0 ([int]($r1[2] * 0.38))
      if (-not $vis) { Write-Output '{"success":false,"error":"VISUALIZAR_NOT_FOUND"}'; exit }
      [ConnectClicker]::ClickAt($vis.x, $vis.y)
      Start-Sleep -Milliseconds 700

      $r2 = [ConnectClicker]::CaptureProfitRect($tmpPng)
      if (-not $r2) { Write-Output '{"success":false,"error":"NO_WINDOW_MODAL"}'; exit }
      $btn = Find-BottomMost $tmpPng $r2 "(?i)(Compra|Venda)\s*(Stop|Limite|Mercado)" ([int]($r2[2] * 0.25)) ([int]($r2[2] * 0.80))
      if (-not $btn) { Write-Output '{"success":false,"error":"MODAL_BUTTON_NOT_FOUND"}'; exit }
      [ConnectClicker]::ClickAt($btn.x, $btn.y)
      Write-Output (@{ success = $true; clicked = $btn.text; visY = $vis.y } | ConvertTo-Json -Compress)
    `;
    return new Promise((resolve) => {
      execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', psScript], { timeout: 15000 }, (err, stdout) => {
        if (err) return resolve({ success: false, error: err.message });
        try { resolve(JSON.parse(String(stdout).trim().split('\n').pop())); }
        catch (_) { resolve({ success: false, error: String(stdout).trim() }); }
      });
    });
  }
}

module.exports = new Win32Bridge();
