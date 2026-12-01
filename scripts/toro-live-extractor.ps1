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

                // Gera recorte ampliado 2x do cabecalho completo (suporta Toro Trader classico e ProfitPro multi-janelas)
                string dir = System.IO.Path.GetDirectoryName(path);
                int hx = Math.Max(0, (int)(w * 0.02));
                int hy = Math.Max(0, (int)(h * 0.06));
                int hw = Math.Min(w - hx, (int)(w * 0.83));
                int hh = Math.Min(h - hy, (int)(h * 0.32));
                using (Bitmap hdr = new Bitmap(hw * 2, hh * 2, PixelFormat.Format32bppArgb)) {
                    using (Graphics gh = Graphics.FromImage(hdr)) {
                        gh.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                        gh.DrawImage(bmp, new Rectangle(0, 0, hw * 2, hh * 2), new Rectangle(hx, hy, hw, hh), GraphicsUnit.Pixel);
                    }
                    hdr.Save(System.IO.Path.Combine(dir, "live_header_2x.png"), ImageFormat.Png);
                }

                // Recorte ampliado 2x do SuperDOM / Livro de Ofertas na esquerda (x: 3%..24%, y: 10%..82%)
                int dx = Math.Max(0, (int)(w * 0.028));
                int dy = Math.Max(0, (int)(h * 0.10));
                int dw = Math.Min(w - dx, (int)(w * 0.215));
                int dh = Math.Min(h - dy, (int)(h * 0.72));
                using (Bitmap domBmp = new Bitmap(dw * 2, dh * 2, PixelFormat.Format32bppArgb)) {
                    using (Graphics gd = Graphics.FromImage(domBmp)) {
                        gd.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                        gd.DrawImage(bmp, new Rectangle(0, 0, dw * 2, dh * 2), new Rectangle(dx, dy, dw, dh), GraphicsUnit.Pixel);
                    }
                    domBmp.Save(System.IO.Path.Combine(dir, "live_dom_2x.png"), ImageFormat.Png);
                }

                // So procura caixa branca de preco no eixo Y quando o fundo do grafico for ESCURO (evita falso positivo em tema branco)
                Color bgSample = bmp.GetPixel(Math.Min(w - 1, (int)(w * 0.58)), Math.Min(h - 1, (int)(h * 0.24)));
                bool isDarkChartTheme = (bgSample.R < 90 && bgSample.G < 90 && bgSample.B < 110);

                int ax1 = (int)(w * 0.78), ax2 = (int)(w * 0.88);
                int ay1 = (int)(h * 0.14), ay2 = (int)(h * 0.72);
                int foundY = -1;
                if (isDarkChartTheme) {
                    for (int y = ay1; y < ay2; y += 2) {
                        int whiteRun = 0;
                        for (int x = ax1; x < ax2; x += 2) {
                            Color c = bmp.GetPixel(x, y);
                            if (c.R > 230 && c.G > 230 && c.B > 230) {
                                whiteRun += 2;
                                if (whiteRun >= 28) { foundY = y; break; }
                            } else {
                                whiteRun = 0;
                            }
                        }
                        if (foundY != -1) break;
                    }
                }
                string priceTagPath = System.IO.Path.Combine(dir, "live_pricetag_3x.png");
                if (foundY != -1) {
                    int py = Math.Max(0, foundY - 8);
                    int ph = Math.Min(h - py, 32);
                    int pw = ax2 - ax1;
                    using (Bitmap pt = new Bitmap(pw * 3 + 40, ph * 3 + 40, PixelFormat.Format32bppArgb)) {
                        using (Graphics gp = Graphics.FromImage(pt)) {
                            gp.Clear(Color.White);
                            gp.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                            gp.DrawImage(bmp, new Rectangle(20, 20, pw * 3, ph * 3), new Rectangle(ax1, py, pw, ph), GraphicsUnit.Pixel);
                        }
                        pt.Save(priceTagPath, ImageFormat.Png);
                    }
                } else if (System.IO.File.Exists(priceTagPath)) {
                    System.IO.File.Delete(priceTagPath);
                }

                // Recorte ampliado 2x do painel 'Resultado' da boleta lateral (imune a candles sobre o grafico)
                int bx = Math.Max(0, (int)(w * 0.855));
                int by = Math.Max(0, (int)(h * 0.65));
                int bw2 = Math.Min(w - bx, (int)(w * 0.143));
                int bh2 = Math.Min(h - by, (int)(h * 0.25));
                using (Bitmap bol = new Bitmap(bw2 * 2, bh2 * 2, PixelFormat.Format32bppArgb)) {
                    using (Graphics gb = Graphics.FromImage(bol)) {
                        gb.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                        gb.DrawImage(bmp, new Rectangle(0, 0, bw2 * 2, bh2 * 2), new Rectangle(bx, by, bw2, bh2), GraphicsUnit.Pixel);
                    }
                    bol.Save(System.IO.Path.Combine(dir, "live_boleta_2x.png"), ImageFormat.Png);
                }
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

function Run-OcrOnFile([string]$imgPath, $ocrEng) {
    if (-not (Test-Path $imgPath)) { return @() }
    $f = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($imgPath)) ([Windows.Storage.StorageFile])
    $st = Await ($f.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    try {
        $dec = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($st)) ([Windows.Graphics.Imaging.BitmapDecoder])
        $sb = Await ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
        $res = Await ($ocrEng.RecognizeAsync($sb)) ([Windows.Media.Ocr.OcrResult])
        $out = @()
        foreach ($ln in $res.Lines) { $out += $ln.Text }
        return $out
    } finally {
        $st.Dispose()
    }
}

function Run-OcrFullOnFile([string]$imgPath, $ocrEng) {
    if (-not (Test-Path $imgPath)) { return @{ lines = @(); words = @(); width = 0; height = 0 } }
    $f = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($imgPath)) ([Windows.Storage.StorageFile])
    $st = Await ($f.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    try {
        $dec = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($st)) ([Windows.Graphics.Imaging.BitmapDecoder])
        $sb = Await ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
        $res = Await ($ocrEng.RecognizeAsync($sb)) ([Windows.Media.Ocr.OcrResult])
        $outLines = @()
        $outWords = @()
        foreach ($ln in $res.Lines) {
            $outLines += $ln.Text
            foreach ($wd in $ln.Words) {
                $br = $wd.BoundingRect
                $outWords += @{ text = $wd.Text; x = $br.X; y = $br.Y; w = $br.Width; h = $br.Height; cx = ($br.X + $br.Width / 2.0); cy = ($br.Y + $br.Height / 2.0) }
            }
        }
        return @{ lines = $outLines; words = $outWords; width = $sb.PixelWidth; height = $sb.PixelHeight }
    } finally {
        $st.Dispose()
    }
}

$ocrEngine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
$lines = Run-OcrOnFile $snapPath $ocrEngine
$hdrLines = Run-OcrOnFile (Join-Path $OutImageDir "live_header_2x.png") $ocrEngine
$priceTagLines = Run-OcrOnFile (Join-Path $OutImageDir "live_pricetag_3x.png") $ocrEngine
$boletaLines = Run-OcrOnFile (Join-Path $OutImageDir "live_boleta_2x.png") $ocrEngine
$domOcr = Run-OcrFullOnFile (Join-Path $OutImageDir "live_dom_2x.png") $ocrEngine
if ($hdrLines.Count -gt 0) { $lines = $hdrLines + $lines }
$rawText = $lines -join "`n"
$priceTagText = ($priceTagLines -join " ").Trim()
$boletaText = ($boletaLines -join "`n").Trim()
$domText = ($domOcr.lines -join "`n").Trim()

# Normaliza OCR de codigos de ativo (mesmo quando bandeira BMF corta 'WI' em 'NZ26 5Min' ou 'INZ26')
$normalizedForAsset = $rawText -replace 'W[lI1]N', 'WIN' -replace 'WD[O0]', 'WDO'
$assetMatch = [regex]::Match($normalizedForAsset, "(?:Ativo\s+)?(WIN[A-Z0-9]{2,4}|WDO[A-Z0-9]{2,4}|IND[A-Z0-9]{2,4}|DOL[A-Z0-9]{2,4})")
$asset = if ($assetMatch.Success) {
    $assetMatch.Groups[1].Value
} elseif ($normalizedForAsset -match "\bI?NZ2[5-9]\b") {
    "WINZ26"
} elseif ($normalizedForAsset -match "\bD[O0][A-Z]2[5-9]\b") {
    "WDOZ26"
} else {
    ""
}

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

# Extracao da linha OHLC do cabecalho do grafico: prioriza linha completa contendo Fch
$ohlcLine = ($lines | Where-Object { $_ -match "(?:Fch|Foh|Feh)\s*[0-9iIl|]" } | Select-Object -First 1)
if (-not $ohlcLine) {
    $ohlcLine = ($lines | Where-Object { $_ -match "M.{1,2}x\s*[0-9]" -and $_ -match "M.{1,3}n\s*[0-9]" } | Select-Object -First 1)
}
$openVal = 0.0; $highVal = 0.0; $lowVal = 0.0; $closeVal = 0.0; $vwapHeaderVal = 0.0
if ($ohlcLine) {
    $normOhlc = $ohlcLine -replace '(?<=Abr)[iIl|](?=[0-9])', ' 1'
    $mAbr = [regex]::Match($normOhlc, "Abr\s*([0-9iIl|]{2,3}[\.,][0-9]{3}|[0-9]{4,6}[\.,]?[0-9]*)")
    $mMax = [regex]::Match($normOhlc, "M.{1,2}x\s*([0-9iIl|]{2,3}[\.,][0-9]{3}|[0-9]{4,6}[\.,]?[0-9]*)")
    $mMin = [regex]::Match($normOhlc, "M.{1,3}n\s*([0-9iIl|]{2,3}[\.,][0-9]{3}|[0-9]{4,6}[\.,]?[0-9]*)")
    $mFch = [regex]::Match($normOhlc, "(?:Fch|Foh|Feh|r-ch)\s*([0-9iIl|]{2,3}[\.,][0-9]{3}|[0-9]{4,6}[\.,]?[0-9]*)")
    $mAfterMin = [regex]::Match($normOhlc, "M.{1,3}n\s*[0-9iIl|]{2,3}[\.,][0-9]{3}\s+(?:F\w*\s*)?([0-9]{2,3}\.[0-9]{3})")
    $mA   = [regex]::Match($normOhlc, "\bA\s+([0-9]{2,3}\.[0-9]{3})")
    if ($mAbr.Success) { $openVal  = Parse-BrPoints $mAbr.Groups[1].Value }
    if ($mMax.Success) { $highVal  = Parse-BrPoints $mMax.Groups[1].Value }
    if ($mMin.Success) { $lowVal   = Parse-BrPoints $mMin.Groups[1].Value }
    if ($mFch.Success) { $closeVal = Parse-BrPoints $mFch.Groups[1].Value }
    elseif ($mAfterMin.Success) { $closeVal = Parse-BrPoints $mAfterMin.Groups[1].Value }
    if ($mA.Success)   { $vwapHeaderVal = Parse-BrPoints $mA.Groups[1].Value }
}

# Parsing coordenado do SuperDOM (cabecalho de velocidade/agressao + livro de ofertas nivel a nivel)
$domLastPrice = 0.0
$domClock = ""
$domTradesCount = 0
$domSessionBuyContracts = 0.0
$domSessionSellContracts = 0.0
$domBuyPct = 0.0
$domSellPct = 0.0
$domBids = @()
$domAsks = @()

if ($domText.Length -gt 0) {
    $mDomPx = [regex]::Match(($domText -replace 'W[lI1]N', 'WIN' -replace 'WD[O0]', 'WDO'), "(?:WIN|WDO)[A-Z0-9]{2,4}\s+([0-9]{2,3}\.[0-9]{3}|[0-9]{4},[0-9]{1,2})")
    if ($mDomPx.Success) { $domLastPrice = Parse-BrPoints $mDomPx.Groups[1].Value }

    $mDomClk = [regex]::Match($domText, "\b([0-2][0-9]:[0-5][0-9]:[0-5][0-9])\b")
    if ($mDomClk.Success) { $domClock = $mDomClk.Groups[1].Value }

    $mDomNeg = [regex]::Match($domText, "(?s)Volume.*?[0-9]+[\.,][0-9]+\s*B?\s+([1-9][0-9]{3,7})\b")
    if ($mDomNeg.Success) { $domTradesCount = [int]$mDomNeg.Groups[1].Value }

    # Barra de agressao do SuperDOM: ex. '(38,34k) 37% 63% (64,28k)'
    $mAggBar = [regex]::Match($domText, "\(([0-9]+[\.,][0-9]+)\s*k?\)\s*([0-9]{1,2})\s*%[^\d%]*([0-9]{1,2})\s*%\s*\(([0-9]+[\.,][0-9]+)\s*k?\)")
    if ($mAggBar.Success) {
        $bRaw = [double](($mAggBar.Groups[1].Value -replace '\.', '') -replace ',', '.')
        $sRaw = [double](($mAggBar.Groups[4].Value -replace '\.', '') -replace ',', '.')
        $domSessionBuyContracts = if ($mAggBar.Value -match 'k') { [Math]::Round($bRaw * 1000) } else { $bRaw }
        $domSessionSellContracts = if ($mAggBar.Value -match 'k') { [Math]::Round($sRaw * 1000) } else { $sRaw }
        $domBuyPct = [double]$mAggBar.Groups[2].Value
        $domSellPct = [double]$mAggBar.Groups[3].Value
    }

    # Reconstrucao nivel a nivel do DOM usando coordenadas X/Y de cada palavra OCR
    if ($domOcr.width -gt 100 -and $domOcr.words.Count -gt 8) {
        $domW = [double]$domOcr.width
        $domH = [double]$domOcr.height
        # Localiza Y do cabecalho 'Preco' / 'Qtd' para ler apenas linhas abaixo dele
        $headerY = $domH * 0.20
        foreach ($wd in $domOcr.words) {
            if ($wd.text -match "Pre.o|Qtd" -and $wd.cy -lt ($domH * 0.45)) {
                if ($wd.cy -gt $headerY) { $headerY = $wd.cy + 10 }
            }
        }
        $rows = @()
        foreach ($wd in $domOcr.words) {
            if ($wd.cy -le $headerY -or $wd.cy -gt ($domH * 0.90)) { continue }
            $placed = $false
            for ($ri = 0; $ri -lt $rows.Count; $ri++) {
                if ([Math]::Abs($wd.cy - $rows[$ri].cy) -le 13) {
                    $rows[$ri].items += $wd
                    $placed = $true
                    break
                }
            }
            if (-not $placed) {
                $rows += @{ cy = $wd.cy; items = @($wd) }
            }
        }
        foreach ($row in $rows) {
            $pxVal = 0.0; $bidQ = 0; $askQ = 0
            foreach ($it in $row.items) {
                $relX = $it.cx / $domW
                $cleanNum = ($it.text -replace '[iIl|]', '1') -replace '[^0-9,\.]', ''
                if ($relX -ge 0.42 -and $relX -le 0.66) {
                    if ($cleanNum -match '^[0-9]{2,3}\.[0-9]{3}$' -or $cleanNum -match '^[0-9]{4},[0-9]{1,2}$') {
                        $pxVal = Parse-BrPoints $cleanNum
                    }
                } elseif ($relX -ge 0.18 -and $relX -lt 0.42) {
                    $q = 0
                    if ($cleanNum -match '^[0-9]{1,4}$' -and [int]::TryParse($cleanNum, [ref]$q) -and $q -gt 0) { $bidQ = $q }
                } elseif ($relX -gt 0.66 -and $relX -le 0.94) {
                    $q = 0
                    if ($cleanNum -match '^[0-9]{1,4}$' -and [int]::TryParse($cleanNum, [ref]$q) -and $q -gt 0) { $askQ = $q }
                }
            }
            if ($pxVal -gt 0) {
                if ($bidQ -gt 0 -and $askQ -eq 0) { $domBids += @{ price = $pxVal; qty = $bidQ } }
                elseif ($askQ -gt 0 -and $bidQ -eq 0) { $domAsks += @{ price = $pxVal; qty = $askQ } }
            }
        }
        # Preco Ultimo no topo do SuperDOM (mesma linha Y de WINZ26 / WDOZ26)
        if ($domLastPrice -eq 0) {
            foreach ($wd in $domOcr.words) {
                if ($wd.cy -lt ($domH * 0.16) -and ($wd.cx / $domW) -ge 0.32 -and ($wd.cx / $domW) -le 0.55) {
                    $cn = ($wd.text -replace '[iIl|]', '1') -replace '[^0-9,\.]', ''
                    if ($cn -match '^[0-9]{2,3}\.[0-9]{3}$' -or $cn -match '^[0-9]{4},[0-9]{1,2}$') {
                        $domLastPrice = Parse-BrPoints $cn
                        break
                    }
                }
            }
        }
        $domBids = @($domBids | Sort-Object { $_.price } -Descending)
        $domAsks = @($domAsks | Sort-Object { $_.price })
        # Sanitizacao monotona estrita: bestBid < bestAsk e degraus coerentes
        if ($domBids.Count -gt 0 -and $domAsks.Count -gt 0) {
            $bestAskPx = $domAsks[0].price
            $domBids = @($domBids | Where-Object { $_.price -lt $bestAskPx -and ($bestAskPx - $_.price) -le 500 })
            if ($domBids.Count -gt 0) {
                $bestBidPx = $domBids[0].price
                $domAsks = @($domAsks | Where-Object { $_.price -gt $bestBidPx -and ($_.price - $bestBidPx) -le 500 })
            }
        }
    }
}

if ($closeVal -eq 0 -and $domLastPrice -gt 0) { $closeVal = $domLastPrice }
if ($closeVal -eq 0 -and $domBids.Count -gt 0 -and $domAsks.Count -gt 0) {
    $closeVal = [Math]::Round(($domBids[0].price + $domAsks[0].price) / 2.0)
}

# Preco atual na caixa branca do eixo Y (100% imune a sobreposicao de candles no cabecalho)
if ($priceTagText -match "([0-9]{2,3}\.[0-9]{3}|[0-9]{4},[0-9]{1,2})") {
    $yAxisPrice = Parse-BrPoints $Matches[1]
    if ($yAxisPrice -gt 0) {
        if ($closeVal -eq 0) { $closeVal = $yAxisPrice }
    }
}
if ($openVal -eq 0 -and $closeVal -gt 0) { $openVal = $closeVal }
if ($highVal -gt 0 -and $closeVal -gt $highVal) { $highVal = $closeVal }
if ($lowVal -gt 0 -and $closeVal -gt 0 -and $closeVal -lt $lowVal) { $lowVal = $closeVal }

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

function Parse-FinVol([string]$s) {
    # Volume financeiro: grupos de milhar + 2 casas decimais finais, com ',' ou '.' (o OCR troca os separadores)
    if ([string]::IsNullOrWhiteSpace($s)) { return 0.0 }
    $d = ($s -replace '[^0-9\.,]', '')
    if ($d -match '^(.*?)[\.,]([0-9]{2})$') { $d = $Matches[1] }
    $d = $d -replace '[\.,]', ''
    $v = 0.0
    if ([double]::TryParse($d, [System.Globalization.NumberStyles]::Any, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$v)) { return $v }
    return 0.0
}

$deltaNumeric = if ($deltaMatch.Success) { Parse-BrPoints $deltaMatch.Groups[1].Value } else { 0.0 }
$volFinNumeric = if ($volFinMatch.Success) { Parse-FinVol $volFinMatch.Groups[1].Value } else { 0.0 }

# Estado de posicao no recorte dedicado da boleta 2x + grafico ('Comprado 1' / 'Vendido 1' / '1 C' / 'Medio > 0')
$openPosDetected = $false
$openPosSide = $null
$openPosQty = 0
$boletaQtyMatch = [regex]::Match($boletaText, "\b([1-9][0-9]?)\s*([CV])\b")
$boletaMedioNonZero = [regex]::Match($boletaText, "(?:R\$\s*)?([1-9][0-9]{1,2}\.[0-9]{3},[0-9]{2})")
$chartPosMatch = [regex]::Match($rawText, "\b(Comprado|Vendido)\s+([1-9][0-9]*)\b", [System.Text.RegularExpressions.RegexOptions]::IgnoreCase)
if ($boletaQtyMatch.Success) {
    $openPosDetected = $true
    $openPosQty = [int]$boletaQtyMatch.Groups[1].Value
    $openPosSide = if ($boletaQtyMatch.Groups[2].Value -eq 'C') { 'BUY' } else { 'SELL' }
} elseif ($chartPosMatch.Success) {
    $openPosDetected = $true
    $openPosQty = [int]$chartPosMatch.Groups[2].Value
    $openPosSide = if ($chartPosMatch.Groups[1].Value -match "^C") { 'BUY' } else { 'SELL' }
} elseif ($boletaMedioNonZero.Success -and ($boletaText -match "M.{1,2}dio")) {
    # No painel Resultado, 'Total' nao aparece como 178.xxx,xx quando zerado (exibe R$ 0,00); > 100.000 ou 4.000..7.000 indica preco medio aberto
    $mVal = Parse-BrPoints $boletaMedioNonZero.Groups[1].Value
    if ($mVal -gt 3000 -and $mVal -lt 300000) {
        $openPosDetected = $true
        $openPosQty = 1
    }
}

# Deteccao de protecao de Stop OCO no grafico ou boleta ('Venda Stop' / 'Compra Stop' / 'Stop Of. 150' / 'Estrat. win')
$chartStopMatch = [regex]::Match($rawText, "\b(?:Venda|Compra)\s+Stop\s+[1-9][0-9]*\s+(-?[0-9\.,]+)\s*pts", [System.Text.RegularExpressions.RegexOptions]::IgnoreCase)
$boletaStopMatch = [regex]::Match($rawText, "(?i)stop\s*[0o]f\.?\s*([1-9][0-9]{1,3})")
$stopOffsetPts = if ($chartStopMatch.Success) { [Math]::Abs((Parse-BrPoints $chartStopMatch.Groups[1].Value)) } elseif ($boletaStopMatch.Success) { [double]$boletaStopMatch.Groups[1].Value } else { 0.0 }
$hasStopProtection = ($chartStopMatch.Success -or $boletaStopMatch.Success)

$dayPnlMatch = [regex]::Match($rawText, "(?s)Res\.\s*do\s*Dia\s+(-?(?:R\$\s*)?[0-9\.]+,[0-9]{2})")
$dayPnlText = if ($dayPnlMatch.Success) { $dayPnlMatch.Groups[1].Value.Trim() } else { "" }

# Indicadores adicionais de percepcao: Anchored VWAP, VWAP D/M/Bands, TR - Volume de Agressao e Times & Trades visivel
$anchoredVwapMatch = [regex]::Match($rawText, "(?s)VWAP\s*-\s*A\s*partir\s*de\s*([0-3][0-9]/[0-1][0-9]/20[2-3][0-9](?:\s+[0-2][0-9]:[0-5][0-9](?::[0-5][0-9])?)?)[^\d]{1,20}([0-9]{2,3}\.[0-9]{3}|[0-9]{4},[0-9]{1,2})")
$anchoredVwapVal = if ($anchoredVwapMatch.Success) { Parse-BrPoints $anchoredVwapMatch.Groups[2].Value } else { 0.0 }
$anchoredVwapAnchor = if ($anchoredVwapMatch.Success) { $anchoredVwapMatch.Groups[1].Value.Trim() } else { "" }

$vwapDailyMatch = [regex]::Match($rawText, "(?s)VWAP\s*D\b[^\d]{0,20}([0-9]{2,3}\.[0-9]{3}|[0-9]{4},[0-9]{1,2})")
$vwapDailyVal = if ($vwapDailyMatch.Success) { Parse-BrPoints $vwapDailyMatch.Groups[1].Value } else { 0.0 }
if ($vwapVal -eq 0 -and $vwapDailyVal -gt 0) { $vwapVal = $vwapDailyVal }

# TR - Volume de Agressao no grafico (tolerante a ruido de candles atras do rotulo: Compra / Saldo / Venda)
$trBuyMatch = [regex]::Match($rawText, "(?s)Agress.{1,4}o\s*-\s*.{0,3}omp\w*\s+([0-9\.]+[\.,][0-9]{2})")
$trSaldoMatch = [regex]::Match($rawText, "(?s)Agress.{1,4}o[^\n]{0,12}(?:Saldo|ld.)\s+(-?[0-9\.]+[\.,][0-9]{2})")
$trSellMatch = [regex]::Match($rawText, "(?s)Agress.{1,4}o\s*-\s*Vend\w*\s+([0-9\.]+[\.,][0-9]{2})")
$trBuyVol = if ($trBuyMatch.Success) { Parse-FinVol $trBuyMatch.Groups[1].Value } else { 0.0 }
$trDeltaSaldo = if ($trSaldoMatch.Success) {
    $sign = if ($trSaldoMatch.Groups[1].Value.StartsWith('-')) { -1.0 } else { 1.0 }
    $sign * (Parse-FinVol $trSaldoMatch.Groups[1].Value)
} else { 0.0 }
$trSellVol = if ($trSellMatch.Success) { Parse-FinVol $trSellMatch.Groups[1].Value } else { 0.0 }
# Identidade algebrica exata do Profit (Saldo = Compra - Venda) quando 2 dos 3 campos sao lidos sem ambiguidade
if ($trBuyVol -gt 0 -and $trDeltaSaldo -ne 0 -and $trSellVol -eq 0) { $trSellVol = [Math]::Max(0.0, $trBuyVol - $trDeltaSaldo) }
elseif ($trSellVol -gt 0 -and $trDeltaSaldo -ne 0 -and $trBuyVol -eq 0) { $trBuyVol = [Math]::Max(0.0, $trSellVol + $trDeltaSaldo) }
elseif ($trBuyVol -gt 0 -and $trSellVol -gt 0 -and $trDeltaSaldo -eq 0) { $trDeltaSaldo = $trBuyVol - $trSellVol }
if ($deltaNumeric -eq 0 -and $trDeltaSaldo -ne 0) { $deltaNumeric = $trDeltaSaldo }

# Negocios individuais visiveis no Times & Trades (quando nao cobertos por outra janela)
$ttTape = @()
$ttMatches = [regex]::Matches($rawText, "\b([0-2][0-9]:[0-5][0-9]:[0-5][0-9])\s+([0-9]{2,3}\.[0-9]{3}|[0-9]{4},[0-9]{1,2})\s+([1-9][0-9]{0,3})\s+(Compra|Venda|Leil.{1,2}o)\b")
foreach ($tm in $ttMatches) {
    $ttTape += @{
        time = $tm.Groups[1].Value
        price = Parse-BrPoints $tm.Groups[2].Value
        qty = [int]$tm.Groups[3].Value
        aggressor = $tm.Groups[4].Value
    }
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
        hasStopProtection = $hasStopProtection
        stopOffsetPts = $stopOffsetPts
        dayPnlText = $dayPnlText
    }
    marketData = @{
        candle = $candle
        vwap = $vwapVal
        vwapDaily = $vwapDailyVal
        anchoredVwap = $anchoredVwapVal
        anchoredVwapOrigin = $anchoredVwapAnchor
        ema9 = $ema9Val
        ema21 = $ema21Val
        atrUpper = $atrUpper
        atrLower = $atrLower
        rsi = if ($rsiMatch.Success) { [double]($rsiMatch.Groups[1].Value -replace ',', '.') } else { 0.0 }
        ravi = if ($raviMatch.Success) { [double]($raviMatch.Groups[1].Value -replace ',', '.') } else { 0.0 }
        cumulativeDelta = if ($deltaMatch.Success) { $deltaMatch.Groups[1].Value } elseif ($trSaldoMatch.Success) { $trSaldoMatch.Groups[1].Value } else { "" }
        cumulativeDeltaNumeric = $deltaNumeric
        financialVolume = $volFinNumeric
        candleBuyAggression = $trBuyVol
        candleSellAggression = $trSellVol
        candleDeltaSaldo = $trDeltaSaldo
        orderFlow = @{
            domAvailable = ($domBids.Count -gt 0 -and $domAsks.Count -gt 0)
            domClock = $domClock
            domLastPrice = $domLastPrice
            sessionTradesCount = $domTradesCount
            sessionBuyAggressionContracts = $domSessionBuyContracts
            sessionSellAggressionContracts = $domSessionSellContracts
            sessionBuyAggressionPct = $domBuyPct
            sessionSellAggressionPct = $domSellPct
            bids = $domBids
            asks = $domAsks
            timesAndTradesVisible = ($ttTape.Count -gt 0)
            timesAndTradesRows = $ttTape
        }
    }
    rawLinesCount = $lines.Count
    rawText = if ($rawText.Length -gt 6000) { $rawText.Substring(0, 6000) } else { $rawText }
}

$result | ConvertTo-Json -Depth 5 -Compress
