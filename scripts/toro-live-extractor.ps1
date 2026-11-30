param(
    [string]$OutImageDir = "D:\Desenvolvimento\Projetos\trader-agent-b3\screenshots"
)

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -ReferencedAssemblies "System.Drawing" @"
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Threading;
using System.Text;

public class ToroScreenReader {
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);
    [DllImport("user32.dll")] public static extern bool SetThreadDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool EnumDesktopWindows(IntPtr hDesktop, EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
    [DllImport("user32.dll")] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left, Top, Right, Bottom; }

    public static IntPtr FindToroWindow(out uint pid, out string titleStr, out string clsStr, out int winW, out int winH, out bool minimized) {
        SetProcessDPIAware();
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        IntPtr foundHwnd = IntPtr.Zero;
        uint foundPid = 0;
        string tStr = "";
        string cStr = "";
        long bestArea = -1;
        int bw = 0, bh = 0;
        bool isMin = false;

        Thread th = new Thread(() => {
            if (hDesk != IntPtr.Zero) SetThreadDesktop(hDesk);
            EnumDesktopWindows(hDesk, (hWnd, lParam) => {
                if (!IsWindowVisible(hWnd)) return true;
                var title = new StringBuilder(256);
                GetWindowText(hWnd, title, 256);
                var cls = new StringBuilder(256);
                GetClassName(hWnd, cls, 256);
                string ts = title.ToString();
                string cs = cls.ToString();
                if (ts.Contains("Toro") || cs == "TProfitChartForm") {
                    if (cs == "TProfitChartForm" && IsIconic(hWnd)) {
                        ShowWindow(hWnd, 3); // Restaura janela maximizada do Profit/Toro se estiver minimizada
                        Thread.Sleep(250);
                    }
                    RECT wr;
                    GetWindowRect(hWnd, out wr);
                    int w = Math.Max(0, wr.Right - wr.Left);
                    int h = Math.Max(0, wr.Bottom - wr.Top);
                    long area = (long)w * (long)h;
                    if (cs == "TProfitChartForm") area += 1000000000L; // Prioriza formulario principal do ProfitChart
                    if (area > bestArea) {
                        bestArea = area;
                        foundHwnd = hWnd;
                        GetWindowThreadProcessId(hWnd, out foundPid);
                        tStr = ts;
                        cStr = cs;
                        bw = w;
                        bh = h;
                        isMin = IsIconic(hWnd);
                    }
                }
                return true;
            }, IntPtr.Zero);
        });
        th.Start();
        th.Join();
        if (hDesk != IntPtr.Zero) CloseDesktop(hDesk);

        pid = foundPid;
        titleStr = tStr;
        clsStr = cStr;
        winW = bw;
        winH = bh;
        minimized = isMin;
        return foundHwnd;
    }

    public static bool Snap(IntPtr hWnd, string path) {
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        bool ok = false;
        Thread th = new Thread(() => {
            if (hDesk != IntPtr.Zero) SetThreadDesktop(hDesk);
            RECT r;
            GetWindowRect(hWnd, out r);
            int w = r.Right - r.Left;
            int h = r.Bottom - r.Top;
            if (w < 400 || h < 300) return;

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
        if (hDesk != IntPtr.Zero) CloseDesktop(hDesk);
        return ok;
    }
}
"@

$sw = [System.Diagnostics.Stopwatch]::StartNew()

$targetPid = 0
$title = ""
$cls = ""
$winW = 0
$winH = 0
$minimized = $false
$hWnd = [ToroScreenReader]::FindToroWindow([ref]$targetPid, [ref]$title, [ref]$cls, [ref]$winW, [ref]$winH, [ref]$minimized)

if ($hWnd -eq [IntPtr]::Zero) {
    @{
        success = $false
        error = "Janela do Toro Trader / ProfitChart nao encontrada na area de trabalho ativa."
    } | ConvertTo-Json -Compress
    exit 0
}

if ($minimized -or $winW -lt 400 -or $winH -lt 300) {
    @{
        success = $false
        error = "Janela do Toro Trader minimizada ou reduzida (${winW}x${winH}). Maximize o grafico."
        process = @{ pid = $targetPid; title = $title; className = $cls; windowHandle = $hWnd.ToInt64(); width = $winW; height = $winH }
    } | ConvertTo-Json -Depth 3 -Compress
    exit 0
}

if (-not (Test-Path $OutImageDir)) { New-Item -ItemType Directory -Path $OutImageDir -Force | Out-Null }
$snapPath = Join-Path $OutImageDir "live_snapshot.png"
$snapped = [ToroScreenReader]::Snap($hWnd, $snapPath)

if (-not $snapped) {
    @{
        success = $false
        error = "Falha ao capturar bitmap da janela do Toro Trader."
    } | ConvertTo-Json -Compress
    exit 0
}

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

function Parse-BrPoints([string]$s) {
    if ([string]::IsNullOrWhiteSpace($s)) { return 0.0 }
    $clean = ($s -replace '[iIl|]', '1') -replace '[^0-9,\.-]', ''
    if ($clean -match '^[0-9]{2,3}\.[0-9]{3}$') {
        return [double]($clean -replace '\.', '')
    }
    if ($clean -match ',') {
        $norm = ($clean -replace '\.', '') -replace ',', '.'
        $val = 0.0
        if ([double]::TryParse($norm, [System.Globalization.NumberStyles]::Any, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$val)) { return $val }
    }
    $val2 = 0.0
    if ([double]::TryParse(($clean -replace '\.', ''), [System.Globalization.NumberStyles]::Any, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$val2)) { return $val2 }
    return 0.0
}

[Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics,ContentType=WindowsRuntime] | Out-Null
[Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime] | Out-Null
[Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime] | Out-Null

$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($snapPath)) ([Windows.Storage.StorageFile])
$stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$softBmp = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$ocrEngine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
$ocrResult = Await ($ocrEngine.RecognizeAsync($softBmp)) ([Windows.Media.Ocr.OcrResult])

$lines = @()
foreach ($l in $ocrResult.Lines) {
    $lines += $l.Text
}
$rawText = $lines -join "`n"

# Normaliza OCR de codigos de ativo (ex.: OWlNZ26 -> WINZ26)
$normalizedForAsset = $rawText -replace 'W[lI1]N', 'WIN' -replace 'WD[O0]', 'WDO'
$assetMatch = [regex]::Match($normalizedForAsset, "(?:Ativo\s+)?(WIN[A-Z0-9]{2,4}|WDO[A-Z0-9]{2,4}|IND[A-Z0-9]{2,4}|DOL[A-Z0-9]{2,4})")
$asset = if ($assetMatch.Success) { $assetMatch.Groups[1].Value } else { "" }

$isReplay = [bool]($rawText -match "\bReplay\b")
$isPaused = [bool]($rawText -match "\bPausado\b")
$speedMatch = [regex]::Match($rawText, "(?:\(|x|\b)([1-9]0?)\s*x\b", [System.Text.RegularExpressions.RegexOptions]::IgnoreCase)
$replaySpeed = if ($speedMatch.Success) { ($speedMatch.Groups[1].Value + "X") } else { "1X" }

$simAccountMatch = [regex]::Match($rawText, "\bSim(?:ulador)?\s*([0-9]{4,})?")
$isSim = $simAccountMatch.Success -or ($rawText -match "\bConta\s+Simulada\b")
$accountLabel = if ($simAccountMatch.Success) { $simAccountMatch.Value.Trim() } else { "" }

$dateMatch = [regex]::Match($rawText, "([0-3][0-9]/[0-1][0-9]/20[2-3][0-9])")
$replayDate = if ($dateMatch.Success) { $dateMatch.Groups[1].Value } else { "" }

$clockMatch = [regex]::Match($rawText, "\b([0-2][0-9]:[0-5][0-9](?::[0-5][0-9])?)\b")
$replayClock = if ($clockMatch.Success) { $clockMatch.Groups[1].Value } else { "" }

# Extracao da linha OHLC do cabecalho do grafico (funciona mesmo quando Abr ou Fch piscam na mudanca de tick)
$ohlcLine = ($lines | Where-Object { $_ -match "Fch\s*[0-9iIl|]" -or ($_ -match "M.{1,2}x\s*[0-9]" -and $_ -match "M.{1,3}n\s*[0-9]") } | Select-Object -First 1)
$openVal = 0.0; $highVal = 0.0; $lowVal = 0.0; $closeVal = 0.0; $vwapHeaderVal = 0.0
if ($ohlcLine) {
    $normOhlc = $ohlcLine -replace '(?<=Abr)[iIl|](?=[0-9])', ' 1'
    $mAbr = [regex]::Match($normOhlc, "Abr\s*([0-9iIl|]{2,3}[\.,][0-9]{3}|[0-9]{4,6}[\.,]?[0-9]*)")
    $mMax = [regex]::Match($normOhlc, "M.{1,2}x\s*([0-9iIl|]{2,3}[\.,][0-9]{3}|[0-9]{4,6}[\.,]?[0-9]*)")
    $mMin = [regex]::Match($normOhlc, "M.{1,3}n\s*([0-9iIl|]{2,3}[\.,][0-9]{3}|[0-9]{4,6}[\.,]?[0-9]*)")
    $mFch = [regex]::Match($normOhlc, "(?:Fch|Foh|Feh)\s*([0-9iIl|]{2,3}[\.,][0-9]{3}|[0-9]{4,6}[\.,]?[0-9]*)")
    $mAfterMin = [regex]::Match($normOhlc, "M.{1,3}n\s*[0-9iIl|]{2,3}[\.,][0-9]{3}\s+[^\d]*([0-9]{2,3}\.[0-9]{3})")
    $mA   = [regex]::Match($normOhlc, "\bA\s+([0-9]{2,3}\.[0-9]{3})")
    if ($mAbr.Success) { $openVal  = Parse-BrPoints $mAbr.Groups[1].Value }
    if ($mMax.Success) { $highVal  = Parse-BrPoints $mMax.Groups[1].Value }
    if ($mMin.Success) { $lowVal   = Parse-BrPoints $mMin.Groups[1].Value }
    if ($mFch.Success) { $closeVal = Parse-BrPoints $mFch.Groups[1].Value }
    elseif ($mAfterMin.Success) { $closeVal = Parse-BrPoints $mAfterMin.Groups[1].Value }
    if ($mA.Success)   { $vwapHeaderVal = Parse-BrPoints $mA.Groups[1].Value }
    if ($openVal -eq 0 -and $closeVal -gt 0) { $openVal = $closeVal }
}

$candle = @{
    open  = $openVal
    high  = $highVal
    low   = $lowVal
    close = $closeVal
}

# Indicadores multilinhas na tela do Toro
$vwapSessionMatch = [regex]::Match($rawText, "(?s)(?:VWAP\s*S\b|Samp[1lI]eVWAP)[^\d]{0,30}([0-9]{2,3}\.[0-9]{3}|[0-9]{4}\.[0-9]{1,2})")
$vwapVal = if ($vwapHeaderVal -gt 0) { $vwapHeaderVal } elseif ($vwapSessionMatch.Success) { Parse-BrPoints $vwapSessionMatch.Groups[1].Value } else { 0.0 }

# EMA 9 e EMA 21: no Toro aparecem logo acima/abaixo de 'Media Movel A [9]' / 'Media Movel A [21]'
$ema9Val = 0.0; $ema21Val = 0.0
for ($idx = 0; $idx -lt $lines.Count; $idx++) {
    if ($lines[$idx] -match "M.{1,3}dia\s+M.{1,3}vel\s+A\s*\[9") {
        $mSame = [regex]::Match($lines[$idx], "\][^\d]*([0-9]{2,3}\.[0-9]{3})")
        if ($mSame.Success) { $ema9Val = Parse-BrPoints $mSame.Groups[1].Value }
        elseif ($idx + 1 -lt $lines.Count -and $lines[$idx + 1] -match "^\s*([0-9]{2,3}\.[0-9]{3})\s*$") { $ema9Val = Parse-BrPoints $Matches[1] }
    }
    if ($lines[$idx] -match "M.{1,3}dia\s+M.{1,3}vel\s+A\s*\[21") {
        if ($ema9Val -eq 0 -and $idx -gt 0 -and $lines[$idx - 1] -match "^\s*([0-9]{2,3}\.[0-9]{3})\s*$") {
            $ema9Val = Parse-BrPoints $Matches[1]
        }
        $mSame21 = [regex]::Match($lines[$idx], "\][^\d]*([0-9]{2,3}\.[0-9]{3})")
        if ($mSame21.Success) { $ema21Val = Parse-BrPoints $mSame21.Groups[1].Value }
        elseif ($idx + 1 -lt $lines.Count -and $lines[$idx + 1] -match "^\s*([0-9]{2,3}\.[0-9]{3})\s*$") { $ema21Val = Parse-BrPoints $Matches[1] }
    }
}

# Frasson ATR (dois valores lado a lado: banda superior e inferior)
$atrUpper = 0.0; $atrLower = 0.0
$atrMatch = [regex]::Match($rawText, "(?s)(?:AT\s*R|M.{1,2}dia\s+M.{1,2}vel\s+A\s*\[21[^\n]*\n(?:[0-9]{2,3}\.[0-9]{3}\n)?)\s*([0-9]{2,3}\.[0-9]{3})\s+([0-9]{2,3}\.[0-9]{3})")
if ($atrMatch.Success) {
    $v1 = Parse-BrPoints $atrMatch.Groups[1].Value
    $v2 = Parse-BrPoints $atrMatch.Groups[2].Value
    $atrUpper = [Math]::Max($v1, $v2)
    $atrLower = [Math]::Min($v1, $v2)
}

$raviMatch = [regex]::Match($rawText, "(?s)Ravi[^\n]*\s+(-?[0-9]+,[0-9]+)")
$rsiMatch  = [regex]::Match($rawText, "(?s)(?:IFR|RSI|'FR)[^\n]*\s+([0-9]{1,3},[0-9]{1,2})")
$deltaMatch = [regex]::Match($rawText, "(?s)Cumulative\s+Delta\s+(-?[0-9\.]+,[0-9]{2})")
$volFinMatch = [regex]::Match($rawText, "(?s)Volume\s+Fin\w*\s+[^\d-]*([0-9\.]+[\.,][0-9]{2})")

$deltaNumeric = if ($deltaMatch.Success) { Parse-BrPoints $deltaMatch.Groups[1].Value } else { 0.0 }
$volFinNumeric = if ($volFinMatch.Success) { Parse-BrPoints $volFinMatch.Groups[1].Value } else { 0.0 }

# Estado de posicao na boleta lateral: no Profit/Toro zerado exibe Medio 0,00; posicionado exibe preco medio > 0 ou etiqueta 'Qtd 1 C' / 'Qtd 1 V'
$openPosDetected = $false
$openPosSide = $null
$openPosQty = 0
$posBoxMatch = [regex]::Match($rawText, "(?s)Resultado.*?\bQtd\s+([1-9][0-9]?)\s*([CV])\b")
$medioPosMatch = [regex]::Match($rawText, "(?s)Res\.\s*do\s*Dia.*?\bM.{1,2}dio\s+([1-9][0-9]{1,2}\.[0-9]{3}|[1-9][0-9]{3},[0-9]{1,2})")
if ($posBoxMatch.Success) {
    $openPosDetected = $true
    $openPosQty = [int]$posBoxMatch.Groups[1].Value
    $openPosSide = if ($posBoxMatch.Groups[2].Value -eq 'C') { 'BUY' } else { 'SELL' }
} elseif ($medioPosMatch.Success) {
    $openPosDetected = $true
    $openPosQty = 1
}

$sw.Stop()

$result = @{
    success = $true
    capturedAt = (Get-Date).ToString("o")
    latencyMs = $sw.ElapsedMilliseconds
    process = @{
        pid = $targetPid
        title = $title
        className = $cls
        windowHandle = $hWnd.ToInt64()
        width = $winW
        height = $winH
    }
    platformState = @{
        asset = $asset
        isReplay = $isReplay
        isPaused = $isPaused
        replaySpeed = $replaySpeed
        replayDate = $replayDate
        replayClock = $replayClock
        accountType = if ($isSim) { "SIMULADOR" } else { "DESCONHECIDA" }
        accountLabel = $accountLabel
        isRealAccount = (-not $isSim)
        isSimulator = $isSim
        hasOpenPosition = $openPosDetected
        openPositionSide = $openPosSide
        openPositionQty = $openPosQty
    }
    marketData = @{
        candle = $candle
        vwap = $vwapVal
        ema9 = $ema9Val
        ema21 = $ema21Val
        atrUpper = $atrUpper
        atrLower = $atrLower
        rsi = if ($rsiMatch.Success) { [double]($rsiMatch.Groups[1].Value -replace ',', '.') } else { 0.0 }
        ravi = if ($raviMatch.Success) { [double]($raviMatch.Groups[1].Value -replace ',', '.') } else { 0.0 }
        cumulativeDelta = if ($deltaMatch.Success) { $deltaMatch.Groups[1].Value } else { "" }
        cumulativeDeltaNumeric = $deltaNumeric
        financialVolume = $volFinNumeric
    }
    rawLinesCount = $lines.Count
    rawText = if ($rawText.Length -gt 6000) { $rawText.Substring(0, 6000) } else { $rawText }
}

$result | ConvertTo-Json -Depth 5 -Compress
