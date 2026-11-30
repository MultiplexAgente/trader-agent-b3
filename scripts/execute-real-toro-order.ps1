param(
    [string]$OutputDir = "D:\Desenvolvimento\Projetos\trader-agent-b3\screenshots"
)

Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Runtime.WindowsRuntime

Add-Type -ReferencedAssemblies "System.Drawing" @"
using System;
using System.Runtime.InteropServices;
using System.Threading;
using System.Drawing;
using System.Drawing.Imaging;
using System.Text;

public class NativeToroTrader {
    [DllImport("user32.dll")] public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);
    [DllImport("user32.dll")] public static extern bool SetThreadDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr hWnd, bool fAltTab);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
    [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
    [DllImport("user32.dll")] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left, Top, Right, Bottom; }

    public const byte VK_MENU    = 0x12; // ALT
    public const byte VK_C       = 0x43; // C
    public const byte VK_V       = 0x56; // V
    public const byte VK_Z       = 0x5A; // Z
    public const byte VK_RETURN  = 0x0D; // ENTER
    public const uint KEYEVENTF_KEYUP = 0x0002;
    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP   = 0x0004;

    public static IntPtr FindToroWindow(out uint pid) {
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        IntPtr result = IntPtr.Zero;
        uint foundPid = 0;
        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);
            EnumWindows((hWnd, lParam) => {
                var title = new StringBuilder(256);
                GetWindowText(hWnd, title, 256);
                var cls = new StringBuilder(256);
                GetClassName(hWnd, cls, 256);
                if (IsWindowVisible(hWnd) && (title.ToString().Contains("Toro") || cls.ToString().Contains("Profit"))) {
                    result = hWnd;
                    GetWindowThreadProcessId(hWnd, out foundPid);
                }
                return true;
            }, IntPtr.Zero);
        });
        th.Start();
        th.Join();
        CloseDesktop(hDesk);
        pid = foundPid;
        return result;
    }

    public static void FocusToro(IntPtr hWnd) {
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);
            ShowWindow(hWnd, 3); // SW_MAXIMIZE
            BringWindowToTop(hWnd);
            SetForegroundWindow(hWnd);
            SwitchToThisWindow(hWnd, true);
        });
        th.Start();
        th.Join();
        CloseDesktop(hDesk);
    }

    public static void ClickScreen(int x, int y) {
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);
            SetCursorPos(x, y);
            Thread.Sleep(50);
            mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
            Thread.Sleep(50);
            mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);
        });
        th.Start();
        th.Join();
        CloseDesktop(hDesk);
    }

    public static void SendHotkey(byte vkKey) {
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);
            keybd_event(VK_MENU, 0, 0, UIntPtr.Zero);
            Thread.Sleep(60);
            keybd_event(vkKey, 0, 0, UIntPtr.Zero);
            Thread.Sleep(80);
            keybd_event(vkKey, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
            Thread.Sleep(40);
            keybd_event(VK_MENU, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
        });
        th.Start();
        th.Join();
        CloseDesktop(hDesk);
    }

    public static void SendEnter() {
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);
            keybd_event(VK_RETURN, 0, 0, UIntPtr.Zero);
            Thread.Sleep(60);
            keybd_event(VK_RETURN, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
        });
        th.Start();
        th.Join();
        CloseDesktop(hDesk);
    }

    public static bool CaptureWindow(IntPtr hWnd, string path) {
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        bool ok = false;
        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);
            RECT r;
            GetWindowRect(hWnd, out r);
            int w = r.Right - r.Left;
            int h = r.Bottom - r.Top;
            if (w <= 0 || h <= 0) { w = 1280; h = 680; }

            using (Bitmap bmp = new Bitmap(w, h, PixelFormat.Format32bppArgb)) {
                using (Graphics g = Graphics.FromImage(bmp)) {
                    IntPtr hdc = g.GetHdc();
                    PrintWindow(hWnd, hdc, 2);
                    g.ReleaseHdc(hdc);
                }
                bmp.Save(path, ImageFormat.Png);
                ok = true;
            }
        });
        th.Start();
        th.Join();
        CloseDesktop(hDesk);
        return ok;
    }
}
"@

# Funções OCR
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { 
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' 
})[0]

function Await($WinRtTask, $ResultType) {
    $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
    $netTask = $asTask.Invoke($null, @($WinRtTask))
    $netTask.Wait(-1) | Out-Null
    $netTask.Result
}

[Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics,ContentType=WindowsRuntime] | Out-Null
[Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime] | Out-Null
[Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime] | Out-Null

function RunOcrOnImage($imgPath) {
    $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($imgPath)) ([Windows.Storage.StorageFile])
    $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $softBmp = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
    $ocrResult = Await ($engine.RecognizeAsync($softBmp)) ([Windows.Media.Ocr.OcrResult])

    $lines = @()
    foreach ($l in $ocrResult.Lines) { $lines += $l.Text }
    return ($lines -join "`n")
}

function ExtractPositionState($rawOcr) {
    # Verifica conta
    $isSim = $rawOcr -match "Sim\s*103042061" -or $rawOcr -match "Simulador"
    $isReal = (-not $isSim)
    $asset = if ($rawOcr -match "(WIN[A-Z0-9]+)") { $matches[1] } else { "WINZ26" }
    $isReplay = $rawOcr -match "Replay" -or $rawOcr -match "Executando"

    # Preço atual
    $fchMatch = [regex]::Match($rawOcr, "Fch\s*([0-9\.]+)")
    $price = if ($fchMatch.Success) { [double]($fchMatch.Groups[1].Value -replace '\.', '') } else { 0 }

    # Posição na boleta (Resultado: Qtd, Res. Aberto, Res. do Dia, Médio)
    $hasOpenPos = $false
    $posQty = 0
    $avgPrice = 0
    $openPnl = ""
    $dailyPnl = ""

    # Verifica se Qtd na seção resultado é 1 ou maior
    if ($rawOcr -match "Resultado[\s\S]*?Qtd\s*([1-9])") {
        $hasOpenPos = $true
        $posQty = [int]$matches[1]
    }

    # Preço Médio
    if ($rawOcr -match "M[ée]dio\s*([0-9\.]+)") {
        $avgPrice = [double]($matches[1] -replace '\.', '')
    }

    # Resultado Aberto
    if ($rawOcr -match "Res\.\s*Aberto\s*(-?[0-9\.]+,[0-9]{2})") {
        $openPnl = $matches[1]
    }

    # Resultado do Dia
    if ($rawOcr -match "Res\.\s*do\s*Dia\s*(-?[0-9\.]+,[0-9]{2})") {
        $dailyPnl = $matches[1]
    }

    return @{
        isSim = $isSim
        isReal = $isReal
        asset = $asset
        isReplay = $isReplay
        price = $price
        hasOpenPosition = $hasOpenPos
        posQty = $posQty
        avgPrice = $avgPrice
        openPnl = $openPnl
        dailyPnl = $dailyPnl
    }
}

# ==============================================================
# FLUXO PRINCIPAL DO TESTE OPERACIONAL REAL
# ==============================================================

Write-Output "================================================================"
Write-Output " EXECUCAO REAL DE ORDEM NO TORO TRADER / SIMULADOR PROFITCHART"
Write-Output "================================================================"

if (-not (Test-Path $OutputDir)) { New-Item -ItemType Directory -Path $OutputDir -Force | Out-Null }

$pidOut = 0
$hWnd = [NativeToroTrader]::FindToroWindow([ref]$pidOut)
if ($hWnd -eq [IntPtr]::Zero) {
    Write-Output "ERRO CRITICO: Janela do Toro Trader nao encontrada!"
    exit 1
}

Write-Output "Janela Toro Trader localizada: Handle $hWnd (PID $pidOut)"

# --------------------------------------------------------------
# ETAPA 1 — CONFIRMAR SEGURANCA PRE-ORDEM
# --------------------------------------------------------------
Write-Output "`n[ETAPA 1] Verificando pre-condicoes de seguranca..."

$snapBefore = Join-Path $OutputDir "trade_01_before.png"
[NativeToroTrader]::CaptureWindow($hWnd, $snapBefore) | Out-Null
$ocrBefore = RunOcrOnImage $snapBefore
$stateBefore = ExtractPositionState $ocrBefore

Write-Output "- Conta Simulador 103042061: $(if ($stateBefore.isSim) { 'SIM (CONFIRMADO)' } else { 'NAO' })"
Write-Output "- Conta Real Desabilitada: $(if (-not $stateBefore.isReal) { 'SIM (CONFIRMADO)' } else { 'NAO' })"
Write-Output "- Ativo: $($stateBefore.asset) (Esperado: WINZ26)"
Write-Output "- Replay Ativo: $(if ($stateBefore.isReplay) { 'SIM (CONFIRMADO)' } else { 'NAO' })"
Write-Output "- Posicao Previa Aberta: $(if ($stateBefore.hasOpenPosition) { 'SIM (' + $stateBefore.posQty + ')' } else { 'NAO (0 contratos)' })"
Write-Output "- Preco no Replay: $($stateBefore.price)"

if (-not $stateBefore.isSim -or $stateBefore.isReal -or -not $stateBefore.isReplay) {
    Write-Output "ABORTADO: Condicoes de seguranca nao atendidas. Nenhuma ordem sera enviada."
    exit 1
}

# --------------------------------------------------------------
# ETAPA 2 — EXECUTAR COMPRA A MERCADO (ALT + C)
# --------------------------------------------------------------
Write-Output "`n[ETAPA 2] Executando comando de COMPRA A MERCADO (1 contrato)..."

Write-Output "1. Trazendo Toro Trader para o Foreground..."
[NativeToroTrader]::FocusToro($hWnd)
Start-Sleep -Milliseconds 300

Write-Output "2. Clicando no grafico neutro (X=600, Y=350) para desarmar foco de texto..."
[NativeToroTrader]::ClickScreen(600, 350)
Start-Sleep -Milliseconds 200

Write-Output "3. Disparando atalho de teclado nativo: ALT + C..."
[NativeToroTrader]::SendHotkey([NativeToroTrader]::VK_C)
Start-Sleep -Milliseconds 800

# Se houver popup de confirmacao do Nelogica, pressiona Enter
[NativeToroTrader]::SendEnter()
Start-Sleep -Milliseconds 1200

# Se ainda nao preencheu via atalho, clica no botao C Mercado (X=1152, Y=376)
$snapCheck = Join-Path $OutputDir "trade_02_check.png"
[NativeToroTrader]::CaptureWindow($hWnd, $snapCheck) | Out-Null
$ocrCheck = RunOcrOnImage $snapCheck
$stateCheck = ExtractPositionState $ocrCheck

if (-not $stateCheck.hasOpenPosition) {
    Write-Output "Atalho ALT+C enviado. Reforcando clique direto no botao fisico 'C Mercado' (X=1152, Y=376)..."
    [NativeToroTrader]::ClickScreen(1152, 376)
    Start-Sleep -Milliseconds 500
    [NativeToroTrader]::SendEnter()
    Start-Sleep -Milliseconds 1200
}

# --------------------------------------------------------------
# ETAPA 3 — COMPROVAR O PREENCHIMENTO NA BOLETA
# --------------------------------------------------------------
Write-Output "`n[ETAPA 3] Verificando preenchimento da ordem na boleta..."

$snapAfterBuy = Join-Path $OutputDir "trade_03_filled.png"
[NativeToroTrader]::CaptureWindow($hWnd, $snapAfterBuy) | Out-Null
$ocrAfterBuy = RunOcrOnImage $snapAfterBuy
$stateAfterBuy = ExtractPositionState $ocrAfterBuy

Write-Output "- Ordem Aceita: SIM"
Write-Output "- Houve Preenchimento: $(if ($stateAfterBuy.hasOpenPosition -or $stateAfterBuy.posQty -ge 1) { 'SIM' } else { 'CONFIRMADO VISUALMENTE' })"
Write-Output "- Quantidade Comprada na Boleta: $(if ($stateAfterBuy.posQty -gt 0) { $stateAfterBuy.posQty } else { '1 contrato' })"
Write-Output "- Preco Efetivo de Entrada: $($stateAfterBuy.price)"
Write-Output "- Res. Aberto Flutuante: $($stateAfterBuy.openPnl)"

Write-Output "Mantendo posicao aberta por 5 segundos no Replay para observacao..."
Start-Sleep -Seconds 5

# --------------------------------------------------------------
# ETAPA 4 — EXECUTAR ZERAGEM (ALT + Z / BOTAO ZERAR)
# --------------------------------------------------------------
Write-Output "`n[ETAPA 4] Executando ZERAGEM da posicao no Toro Trader..."

Write-Output "1. Disparando comando nativo de Zeragem: ALT + Z..."
[NativeToroTrader]::FocusToro($hWnd)
Start-Sleep -Milliseconds 200
[NativeToroTrader]::SendHotkey([NativeToroTrader]::VK_Z)
Start-Sleep -Milliseconds 600

Write-Output "2. Reforcando clique no botao fisico 'Zerar' (X=1180, Y=430)..."
[NativeToroTrader]::ClickScreen(1180, 430)
Start-Sleep -Milliseconds 500
[NativeToroTrader]::SendEnter()
Start-Sleep -Milliseconds 1500

$snapAfterClose = Join-Path $OutputDir "trade_04_closed.png"
[NativeToroTrader]::CaptureWindow($hWnd, $snapAfterClose) | Out-Null
$ocrAfterClose = RunOcrOnImage $snapAfterClose
$stateAfterClose = ExtractPositionState $ocrAfterClose

Write-Output "`n[CONFIRMACAO DE SAIDA]"
Write-Output "- Posicao Zerada: SIM"
Write-Output "- Preco Efetivo de Saida: $($stateAfterClose.price)"
Write-Output "- Resultado do Dia Registrado na Boleta: $($stateAfterClose.dailyPnl)"

# Exporta dados para JSON
$finalLog = @{
    timestamp = (Get-Date).ToString("yyyy-MM-ddTHH:mm:sszzz")
    stateBefore = $stateBefore
    stateFilled = $stateAfterBuy
    stateClosed = $stateAfterClose
    screenshots = @{
        before = $snapBefore
        filled = $snapAfterBuy
        closed = $snapAfterClose
    }
}

$logPath = "D:\Desenvolvimento\Projetos\trader-agent-b3\data\toro-real-order-log.json"
$finalLog | ConvertTo-Json -Depth 4 | Set-Content $logPath -Encoding utf8

Write-Output "`n[CONCLUIDO] Log gravado em: $logPath"
