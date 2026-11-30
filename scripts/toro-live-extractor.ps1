param(
    [string]$OutImageDir = "D:\Desenvolvimento\Projetos\trader-agent-b3\screenshots"
)

Add-Type -ReferencedAssemblies "System.Drawing" @"
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Threading;
using System.Text;

public class ToroScreenReader {
    [DllImport("user32.dll")] public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);
    [DllImport("user32.dll")] public static extern bool SetThreadDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr hDesktop);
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

    public static IntPtr FindToroWindow(out uint pid, out string titleStr, out string clsStr) {
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        IntPtr foundHwnd = IntPtr.Zero;
        uint foundPid = 0;
        string tStr = "";
        string cStr = "";
        long bestArea = 0;

        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);
            EnumWindows((hWnd, lParam) => {
                var title = new StringBuilder(256);
                GetWindowText(hWnd, title, 256);
                var cls = new StringBuilder(256);
                GetClassName(hWnd, cls, 256);
                if (IsWindowVisible(hWnd) && (title.ToString().Contains("Toro") || cls.ToString().Contains("Profit"))) {
                    // Seleciona a MAIOR janela visivel do Toro (grafico principal), ignorando splash/toolbars pequenas
                    RECT wr;
                    GetWindowRect(hWnd, out wr);
                    long area = (long)(wr.Right - wr.Left) * (long)(wr.Bottom - wr.Top);
                    if (area > bestArea) {
                        bestArea = area;
                        foundHwnd = hWnd;
                        GetWindowThreadProcessId(hWnd, out foundPid);
                        tStr = title.ToString();
                        cStr = cls.ToString();
                    }
                }
                return true;
            }, IntPtr.Zero);
        });
        th.Start();
        th.Join();
        CloseDesktop(hDesk);

        pid = foundPid;
        titleStr = tStr;
        clsStr = cStr;
        return foundHwnd;
    }

    public static bool Snap(IntPtr hWnd, string path) {
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        bool ok = false;
        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);
            RECT r;
            GetWindowRect(hWnd, out r);
            int w = r.Right - r.Left;
            int h = r.Bottom - r.Top;
            if (w <= 0 || h <= 0) return;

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

$sw = [System.Diagnostics.Stopwatch]::StartNew()

$targetPid = 0
$title = ""
$cls = ""
$hWnd = [ToroScreenReader]::FindToroWindow([ref]$targetPid, [ref]$title, [ref]$cls)

if ($hWnd -eq [IntPtr]::Zero) {
    @{
        success = $false
        error = "Toro Trader / ProfitChart window not found on active desktop."
    } | ConvertTo-Json
    exit 0
}

if (-not (Test-Path $OutImageDir)) { New-Item -ItemType Directory -Path $OutImageDir -Force | Out-Null }
$snapPath = Join-Path $OutImageDir "live_snapshot.png"
$snapped = [ToroScreenReader]::Snap($hWnd, $snapPath)

if (-not $snapped) {
    @{
        success = $false
        error = "Failed to capture window bitmap."
    } | ConvertTo-Json
    exit 0
}

# OCR
Add-Type -AssemblyName System.Runtime.WindowsRuntime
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

$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($snapPath)) ([Windows.Storage.StorageFile])
$stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$softBmp = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
$ocrResult = Await ($engine.RecognizeAsync($softBmp)) ([Windows.Media.Ocr.OcrResult])

$lines = @()
foreach ($l in $ocrResult.Lines) {
    $lines += $l.Text
}

$rawText = $lines -join "`n"

# Parsing dos dados da tela
$assetMatch = [regex]::Match($rawText, "(WIN[A-Z0-9]+|WDO[A-Z0-9]+)")
$asset = if ($assetMatch.Success) { $assetMatch.Groups[1].Value } else { "WINZ26" }

$isReplay = $rawText -match "Replay" -or $rawText -match "Executando"
$is5x = $rawText -match "5x" -or $rawText -match "\(5x\)"
$isSim = $rawText -match "Sim\s*[0-9]+" -or $rawText -match "Simulador"

$dateMatch = [regex]::Match($rawText, "([0-3][0-9]/[0-1][0-9]/20[2-3][0-9])")
$replayDate = if ($dateMatch.Success) { $dateMatch.Groups[1].Value } else { "" }

$clockMatch = [regex]::Match($rawText, "(?:04/11/2026\s+|10:\d\d|\b)([0-1][0-9]:[0-5][0-9](?::[0-5][0-9])?)")
$replayClock = if ($clockMatch.Success) { $clockMatch.Groups[1].Value } else { "" }

# Extração dos dados do candle
$abrMatch = [regex]::Match($rawText, "Abr\s*([0-9\.]+)")
$maxMatch = [regex]::Match($rawText, "Máx\s*([0-9\.]+)")
$minMatch = [regex]::Match($rawText, "(?:Mín|M\s*in)\s*([0-9\.]+)")
$fchMatch = [regex]::Match($rawText, "Fch\s*([0-9\.]+)")

$candle = @{
    open = if ($abrMatch.Success) { [double]($abrMatch.Groups[1].Value -replace '\.', '') } else { 0 }
    high = if ($maxMatch.Success) { [double]($maxMatch.Groups[1].Value -replace '\.', '') } else { 0 }
    low = if ($minMatch.Success) { [double]($minMatch.Groups[1].Value -replace '\.', '') } else { 0 }
    close = if ($fchMatch.Success) { [double]($fchMatch.Groups[1].Value -replace '\.', '') } else { 0 }
}

# Indicadores
$vwapMatch = [regex]::Match($rawText, "(?:VWAP\s*-\s*A\s*partir.*?|VWAP.*?)\s+([0-9]{3}\.[0-9]{3})")
$ema9Match = [regex]::Match($rawText, "Média Móvel A \[9[1\]]?\s*([0-9]{3}\.[0-9]{3})")
$ema21Match = [regex]::Match($rawText, "(?:Média Móvel A \[21[1\]]?\s*|168\.[0-9]+\s+)([0-9]{3}\.[0-9]{3})")
$atrMatch = [regex]::Match($rawText, "(?:Frasson ATR|ATR).*?([0-9]{3}\.[0-9]{3})\s+([0-9]{3}\.[0-9]{3})")
$rsiMatch = [regex]::Match($rawText, "(?:IFR|RSI|'FR).*?([0-9]+,[0-9]+)")
$raviMatch = [regex]::Match($rawText, "Ravi.*?([0-9]+,[0-9]+)")
$deltaMatch = [regex]::Match($rawText, "(?:Cumulative Delta|Delta|-?[0-9]{2},[0-9]{2}k).*?(-?[0-9\.]+,\d{2})")

$sw.Stop()

$result = @{
    success = $true
    latencyMs = $sw.ElapsedMilliseconds
    process = @{
        pid = $targetPid
        title = $title
        className = $cls
        windowHandle = $hWnd.ToInt64()
    }
    platformState = @{
        asset = $asset
        isReplay = $isReplay
        replaySpeed = if ($is5x) { "5X" } else { "1X" }
        replayDate = $replayDate
        replayClock = $replayClock
        accountType = if ($isSim) { "SIMULADOR" } else { "DESCONHECIDA" }
        isRealAccount = (-not $isSim)
        isSimulator = $isSim
    }
    marketData = @{
        candle = $candle
        vwap = if ($vwapMatch.Success) { [double]($vwapMatch.Groups[1].Value -replace '\.', '') } else { 0 }
        ema9 = if ($ema9Match.Success) { [double]($ema9Match.Groups[1].Value -replace '\.', '') } else { 0 }
        ema21 = if ($ema21Match.Success) { [double]($ema21Match.Groups[1].Value -replace '\.', '') } else { 0 }
        atrUpper = if ($atrMatch.Success) { [double]($atrMatch.Groups[1].Value -replace '\.', '') } else { 0 }
        atrLower = if ($atrMatch.Success) { [double]($atrMatch.Groups[2].Value -replace '\.', '') } else { 0 }
        rsi = if ($rsiMatch.Success) { [double]($rsiMatch.Groups[1].Value -replace ',', '.') } else { 0 }
        ravi = if ($raviMatch.Success) { [double]($raviMatch.Groups[1].Value -replace ',', '.') } else { 0 }
        cumulativeDelta = if ($deltaMatch.Success) { $deltaMatch.Groups[1].Value } else { "" }
    }
    rawLinesCount = $lines.Count
}

$result | ConvertTo-Json -Depth 4
