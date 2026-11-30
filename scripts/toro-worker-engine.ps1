param(
    [ValidateSet("Status", "BuyMarket", "SellMarket", "Zerar", "Capture")]
    [string]$Action = "Status",
    [string]$ImagePath = "D:\Desenvolvimento\Projetos\trader-agent-b3\screenshots\engine_snapshot.png"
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

public class ToroNativeBridge {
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
            ShowWindow(hWnd, 3);
            BringWindowToTop(hWnd);
            SetForegroundWindow(hWnd);
            SwitchToThisWindow(hWnd, true);
        });
        th.Start();
        th.Join();
        CloseDesktop(hDesk);
    }

    public static void NeutralizeFocus() {
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);
            SetCursorPos(600, 350);
            Thread.Sleep(40);
            mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
            Thread.Sleep(40);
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

    public static bool CaptureWindow(IntPtr hWnd, string path) {
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        bool ok = false;
        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);
            RECT r;
            GetWindowRect(hWnd, out r);
            if (r.Left < -10000 || (r.Right - r.Left) <= 100) {
                ShowWindow(hWnd, 9); // SW_RESTORE
                ShowWindow(hWnd, 3); // SW_MAXIMIZE
                Thread.Sleep(300);
                GetWindowRect(hWnd, out r);
            }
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

# OCR Helper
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

function RunOcr($path) {
    $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($path)) ([Windows.Storage.StorageFile])
    $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $softBmp = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
    $ocrResult = Await ($engine.RecognizeAsync($softBmp)) ([Windows.Media.Ocr.OcrResult])

    $lines = @()
    foreach ($l in $ocrResult.Lines) { $lines += $l.Text }
    return ($lines -join "`n")
}

$pidTarget = 0
$hWnd = [ToroNativeBridge]::FindToroWindow([ref]$pidTarget)

if ($hWnd -eq [IntPtr]::Zero) {
    @{ success = $false; error = "Toro Trader window not found" } | ConvertTo-Json
    exit 0
}

switch ($Action) {
    "BuyMarket" {
        [ToroNativeBridge]::FocusToro($hWnd)
        Start-Sleep -Milliseconds 200
        [ToroNativeBridge]::NeutralizeFocus()
        Start-Sleep -Milliseconds 150
        [ToroNativeBridge]::SendHotkey([ToroNativeBridge]::VK_C)
        Start-Sleep -Milliseconds 1200
        @{ success = $true; action = "BuyMarket"; hotkey = "ALT+C" } | ConvertTo-Json
    }

    "SellMarket" {
        [ToroNativeBridge]::FocusToro($hWnd)
        Start-Sleep -Milliseconds 200
        [ToroNativeBridge]::NeutralizeFocus()
        Start-Sleep -Milliseconds 150
        [ToroNativeBridge]::SendHotkey([ToroNativeBridge]::VK_V)
        Start-Sleep -Milliseconds 1200
        @{ success = $true; action = "SellMarket"; hotkey = "ALT+V" } | ConvertTo-Json
    }

    "Zerar" {
        [ToroNativeBridge]::FocusToro($hWnd)
        Start-Sleep -Milliseconds 200
        [ToroNativeBridge]::NeutralizeFocus()
        Start-Sleep -Milliseconds 150
        [ToroNativeBridge]::SendHotkey([ToroNativeBridge]::VK_Z)
        Start-Sleep -Milliseconds 1200
        @{ success = $true; action = "Zerar"; hotkey = "ALT+Z" } | ConvertTo-Json
    }

    "Capture" {
        $snapDir = [System.IO.Path]::GetDirectoryName($ImagePath)
        if (-not (Test-Path $snapDir)) { New-Item -ItemType Directory -Path $snapDir -Force | Out-Null }
        $ok = [ToroNativeBridge]::CaptureWindow($hWnd, $ImagePath)
        @{ success = $ok; path = $ImagePath } | ConvertTo-Json
    }

    "Status" {
        $snapDir = [System.IO.Path]::GetDirectoryName($ImagePath)
        if (-not (Test-Path $snapDir)) { New-Item -ItemType Directory -Path $snapDir -Force | Out-Null }
        [ToroNativeBridge]::CaptureWindow($hWnd, $ImagePath) | Out-Null

        $rawOcr = RunOcr $ImagePath

        $isSim = $rawOcr -match "103042" -or $rawOcr -match "Sim" -or $rawOcr -match "Simulador" -or $rawOcr -match "S\s*103042"
        $isReal = (-not $isSim)
        $asset = if ($rawOcr -match "(WIN[A-Z0-9]+|WDO[A-Z0-9]+)") { $matches[1] } else { "WINZ26" }
        $isReplay = $rawOcr -match "Replay" -or $rawOcr -match "Executando" -or $rawOcr -match "04/11/2026" -or $rawOcr -match "27/11/2026"
        $is5x = $rawOcr -match "5x" -or $rawOcr -match "\(5x\)"

        $clockMatch = [regex]::Match($rawOcr, "([0-1][0-9]:[0-5][0-9](?::[0-5][0-9])?)")
        $replayClock = if ($clockMatch.Success) { $clockMatch.Groups[1].Value } else { "" }

        # Preço Atual
        $fchMatch = [regex]::Match($rawOcr, "Fch\s*([0-9\.]+)")
        $price = if ($fchMatch.Success) { [double]($fchMatch.Groups[1].Value -replace '\.', '') } else { 0 }

        # Indicadores
        $vwapMatch = [regex]::Match($rawOcr, "(?:VWAP\s*-\s*A\s*partir.*?|VWAP.*?)\s+([0-9]{3}\.[0-9]{3})")
        $ema9Match = [regex]::Match($rawOcr, "Média Móvel A \[9[1\]]?\s*([0-9]{3}\.[0-9]{3})")
        $ema21Match = [regex]::Match($rawOcr, "(?:Média Móvel A \[21[1\]]?\s*|168\.[0-9]+\s+|178\.[0-9]+\s+)([0-9]{3}\.[0-9]{3})")
        $rsiMatch = [regex]::Match($rawOcr, "(?:IFR|RSI|'FR).*?([0-9]+,[0-9]+)")
        $deltaMatch = [regex]::Match($rawOcr, "(?:Cumulative Delta|Delta).*?(-?[0-9\.]+,\d{2})")

        # Posição na Boleta
        $hasOpenPos = $false
        $posQty = 0
        $posSide = "NONE"
        if ($rawOcr -match "Resultado[\s\S]*?Qtd\s*([1-9])\s*(C|V)?") {
            $hasOpenPos = $true
            $posQty = [int]$matches[1]
            if ($matches[2] -eq "C") { $posSide = "BUY" }
            elseif ($matches[2] -eq "V") { $posSide = "SELL" }
        }

        # Preço Médio
        $avgPrice = 0
        if ($rawOcr -match "M[ée]dio\s*([0-9\.]+)") {
            $avgPrice = [double]($matches[1] -replace '\.', '')
        }

        # PnL Aberto e do Dia
        $openPnl = ""
        if ($rawOcr -match "Res\.\s*Aberto\s*(-?[0-9\.]+,[0-9]{2})") { $openPnl = $matches[1] }
        $dailyPnl = ""
        if ($rawOcr -match "Res\.\s*do\s*Dia\s*(-?[0-9\.]+,[0-9]{2})") { $dailyPnl = $matches[1] }

        @{
            success = $true
            platform = @{
                pid = $pidTarget
                windowHandle = $hWnd.ToInt64()
                asset = $asset
                isReplay = $isReplay
                is5x = $is5x
                replayClock = $replayClock
                isSimulator = $isSim
                isRealAccount = $isReal
            }
            market = @{
                price = $price
                vwap = if ($vwapMatch.Success) { [double]($vwapMatch.Groups[1].Value -replace '\.', '') } else { 0 }
                ema9 = if ($ema9Match.Success) { [double]($ema9Match.Groups[1].Value -replace '\.', '') } else { 0 }
                ema21 = if ($ema21Match.Success) { [double]($ema21Match.Groups[1].Value -replace '\.', '') } else { 0 }
                rsi = if ($rsiMatch.Success) { [double]($rsiMatch.Groups[1].Value -replace ',', '.') } else { 0 }
                cumulativeDelta = if ($deltaMatch.Success) { $deltaMatch.Groups[1].Value } else { "" }
            }
            position = @{
                hasOpenPosition = $hasOpenPos
                qty = $posQty
                side = $posSide
                avgPrice = $avgPrice
                openPnl = $openPnl
                dailyPnl = $dailyPnl
            }
        } | ConvertTo-Json -Depth 4
    }
}
