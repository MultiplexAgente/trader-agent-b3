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
    [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr hWndParent, EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
    [DllImport("user32.dll")] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left, Top, Right, Bottom; }

    private static bool IsColoredPill(byte r, byte g, byte b) {
        int max = Math.Max(r, Math.Max(g, b));
        int min = Math.Min(r, Math.Min(g, b));
        return (max - min) >= 55 && max >= 120;
    }

    public static void SaveHighContrastLegend(Bitmap src2x, string outPath) {
        int w = src2x.Width;
        int h = src2x.Height;
        using (Bitmap dst = new Bitmap(w, h, PixelFormat.Format24bppRgb)) {
            BitmapData sData = src2x.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
            BitmapData dData = dst.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.WriteOnly, PixelFormat.Format24bppRgb);
            try {
                int sStride = sData.Stride;
                int dStride = dData.Stride;
                byte[] sBuf = new byte[Math.Abs(sStride) * h];
                byte[] dBuf = new byte[Math.Abs(dStride) * h];
                Marshal.Copy(sData.Scan0, sBuf, 0, sBuf.Length);
                for (int i = 0; i < dBuf.Length; i++) dBuf[i] = 255;

                for (int y = 0; y < h; y++) {
                    int sRow = y * sStride;
                    int dRow = y * dStride;
                    for (int x = 0; x < w; x++) {
                        int si = sRow + x * 4;
                        byte b = sBuf[si];
                        byte g = sBuf[si + 1];
                        byte r = sBuf[si + 2];

                        bool isBlackInk = false;
                        // 1. Texto escuro sobre fundo branco ou sobre pilulas laranja/verde-claro
                        if (r < 95 && g < 95 && b < 95) {
                            isBlackInk = true;
                        }
                        // 2. Texto branco puro dentro de pilulas vermelhas/verdes/azuis escuras
                        else if (r > 205 && g > 205 && b > 205) {
                            int coloredDirs = 0;
                            for (int dy = -18; dy <= -6; dy += 6) {
                                int ny = y + dy;
                                if (ny >= 0) {
                                    int ni = ny * sStride + x * 4;
                                    if (IsColoredPill(sBuf[ni + 2], sBuf[ni + 1], sBuf[ni])) { coloredDirs++; break; }
                                }
                            }
                            for (int dy = 6; dy <= 18; dy += 6) {
                                int ny = y + dy;
                                if (ny < h) {
                                    int ni = ny * sStride + x * 4;
                                    if (IsColoredPill(sBuf[ni + 2], sBuf[ni + 1], sBuf[ni])) { coloredDirs++; break; }
                                }
                            }
                            if (coloredDirs >= 2) {
                                isBlackInk = true;
                            }
                        }

                        if (isBlackInk) {
                            int di = dRow + x * 3;
                            dBuf[di] = 0;
                            dBuf[di + 1] = 0;
                            dBuf[di + 2] = 0;
                        }
                    }
                }
                Marshal.Copy(dBuf, 0, dData.Scan0, dBuf.Length);
            } finally {
                src2x.UnlockBits(sData);
                dst.UnlockBits(dData);
            }
            dst.Save(outPath, ImageFormat.Png);
        }
    }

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
                        ShowWindow(hWnd, 3);
                        Thread.Sleep(250);
                    }
                    RECT wr;
                    GetWindowRect(hWnd, out wr);
                    int w = Math.Max(0, wr.Right - wr.Left);
                    int h = Math.Max(0, wr.Bottom - wr.Top);
                    long area = (long)w * (long)h;
                    if (cs == "TProfitChartForm") area += 1000000000L;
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

    private static Bitmap CaptureWindowBitmap(IntPtr targetHwnd) {
        if (targetHwnd == IntPtr.Zero) return null;
        RECT r;
        if (!GetWindowRect(targetHwnd, out r)) return null;
        int w = r.Right - r.Left;
        int h = r.Bottom - r.Top;
        if (w < 120 || h < 100) return null;
        Bitmap bmp = new Bitmap(w, h, PixelFormat.Format32bppArgb);
        using (Graphics g = Graphics.FromImage(bmp)) {
            IntPtr hdc = g.GetHdc();
            PrintWindow(targetHwnd, hdc, 2);
            g.ReleaseHdc(hdc);
        }
        return bmp;
    }

    public static bool Snap(IntPtr hWnd, string path, out string chartTitleOut) {
        SetProcessDPIAware();
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        bool ok = false;
        string cTitle = "";
        Thread th = new Thread(() => {
            if (hDesk != IntPtr.Zero) SetThreadDesktop(hDesk);

            IntPtr chartHwnd = IntPtr.Zero;
            IntPtr domHwnd = IntPtr.Zero;
            IntPtr vapHwnd = IntPtr.Zero;
            long bestChartArea = 0;

            EnumChildWindows(hWnd, (ch, lp) => {
                if (!IsWindowVisible(ch)) return true;
                var sbCls = new StringBuilder(128);
                GetClassName(ch, sbCls, 128);
                string cls = sbCls.ToString();
                if (cls == "TKoTMDIForm") {
                    RECT cr;
                    if (GetWindowRect(ch, out cr)) {
                        long a = (long)Math.Max(0, cr.Right - cr.Left) * Math.Max(0, cr.Bottom - cr.Top);
                        if (a > bestChartArea) {
                            bestChartArea = a;
                            chartHwnd = ch;
                            var sbt = new StringBuilder(256);
                            GetWindowText(ch, sbt, 256);
                            cTitle = sbt.ToString();
                        }
                    }
                } else if (cls == "TBookMDIForm" && domHwnd == IntPtr.Zero) {
                    domHwnd = ch;
                } else if (cls == "TVolumeAtPriceForm" && vapHwnd == IntPtr.Zero) {
                    vapHwnd = ch;
                }
                return true;
            }, IntPtr.Zero);

            string dir = System.IO.Path.GetDirectoryName(path);

            using (Bitmap mainBmp = CaptureWindowBitmap(hWnd)) {
                if (mainBmp == null) return;
                mainBmp.Save(path, ImageFormat.Png);

                // 1. Captura DESOBSTRUIDA do grafico principal 5Min (TKoTMDIForm) imune a janelas flutuantes por cima!
                Bitmap chartBmp = CaptureWindowBitmap(chartHwnd);
                Bitmap srcForChart = chartBmp != null ? chartBmp : mainBmp;
                try {
                    int cw = srcForChart.Width;
                    int chH = srcForChart.Height;

                    // Header 2x do grafico
                    int hx = 0;
                    int hy = chartBmp != null ? Math.Max(0, (int)(chH * 0.04)) : Math.Max(0, (int)(chH * 0.06));
                    int hw = chartBmp != null ? Math.Min(cw, (int)(cw * 0.78)) : Math.Min(cw, (int)(cw * 0.83));
                    int hh = chartBmp != null ? Math.Min(chH - hy, (int)(chH * 0.14)) : Math.Min(chH - hy, (int)(chH * 0.32));
                    using (Bitmap hdr = new Bitmap(hw * 2, hh * 2, PixelFormat.Format32bppArgb)) {
                        using (Graphics gh = Graphics.FromImage(hdr)) {
                            gh.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                            gh.DrawImage(srcForChart, new Rectangle(0, 0, hw * 2, hh * 2), new Rectangle(hx, hy, hw, hh), GraphicsUnit.Pixel);
                        }
                        hdr.Save(System.IO.Path.Combine(dir, "live_header_2x.png"), ImageFormat.Png);
                    }

                    // Legenda completa de indicadores do grafico (x: 0..35% evita candles da direita e letras TPO!)
                    int lx = 0;
                    int ly = chartBmp != null ? Math.Max(0, (int)(chH * 0.05)) : Math.Max(0, (int)(chH * 0.08));
                    int lw = chartBmp != null ? Math.Min(cw, (int)(cw * 0.355)) : Math.Min(cw, (int)(cw * 0.45));
                    int lh = chartBmp != null ? Math.Min(chH - ly, (int)(chH * 0.88)) : Math.Min(chH - ly, (int)(chH * 0.78));
                    using (Bitmap leg2x = new Bitmap(lw * 2, lh * 2, PixelFormat.Format32bppArgb)) {
                        using (Graphics gl = Graphics.FromImage(leg2x)) {
                            gl.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                            gl.DrawImage(srcForChart, new Rectangle(0, 0, lw * 2, lh * 2), new Rectangle(lx, ly, lw, lh), GraphicsUnit.Pixel);
                        }
                        leg2x.Save(System.IO.Path.Combine(dir, "live_legend_raw_2x.png"), ImageFormat.Png);
                        SaveHighContrastLegend(leg2x, System.IO.Path.Combine(dir, "live_legend_bw_2x.png"));
                    }

                    // Boleta lateral direita completa do grafico (Estrat., Stop Of., Qtd, Res. Aberto, Res. do Dia, Medio)
                    int bx = chartBmp != null ? Math.Max(0, (int)(cw * 0.78)) : Math.Max(0, (int)(cw * 0.855));
                    int by = chartBmp != null ? Math.Max(0, (int)(chH * 0.06)) : Math.Max(0, (int)(chH * 0.12));
                    int bw2 = cw - bx;
                    int bh2 = Math.Min(chH - by, (int)(chH * 0.88));
                    using (Bitmap bol = new Bitmap(bw2 * 2, bh2 * 2, PixelFormat.Format32bppArgb)) {
                        using (Graphics gb = Graphics.FromImage(bol)) {
                            gb.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                            gb.DrawImage(srcForChart, new Rectangle(0, 0, bw2 * 2, bh2 * 2), new Rectangle(bx, by, bw2, bh2), GraphicsUnit.Pixel);
                        }
                        bol.Save(System.IO.Path.Combine(dir, "live_boleta_2x.png"), ImageFormat.Png);
                    }
                } finally {
                    if (chartBmp != null) chartBmp.Dispose();
                }

                // 2. Captura DESOBSTRUIDA do SuperDOM (TBookMDIForm)
                using (Bitmap domSrc = CaptureWindowBitmap(domHwnd)) {
                    if (domSrc != null) {
                        int dw = domSrc.Width;
                        int dh = Math.Min(domSrc.Height, (int)(domSrc.Height * 0.86));
                        using (Bitmap dom2x = new Bitmap(dw * 2, dh * 2, PixelFormat.Format32bppArgb)) {
                            using (Graphics gd = Graphics.FromImage(dom2x)) {
                                gd.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                                gd.DrawImage(domSrc, new Rectangle(0, 0, dw * 2, dh * 2), new Rectangle(0, 0, dw, dh), GraphicsUnit.Pixel);
                            }
                            dom2x.Save(System.IO.Path.Combine(dir, "live_dom_2x.png"), ImageFormat.Png);
                        }
                    } else {
                        int w = mainBmp.Width, h = mainBmp.Height;
                        int dx = Math.Max(0, (int)(w * 0.028)), dy = Math.Max(0, (int)(h * 0.10));
                        int dw = Math.Min(w - dx, (int)(w * 0.215)), dh = Math.Min(h - dy, (int)(h * 0.72));
                        using (Bitmap dom2x = new Bitmap(dw * 2, dh * 2, PixelFormat.Format32bppArgb)) {
                            using (Graphics gd = Graphics.FromImage(dom2x)) {
                                gd.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                                gd.DrawImage(mainBmp, new Rectangle(0, 0, dw * 2, dh * 2), new Rectangle(dx, dy, dw, dh), GraphicsUnit.Pixel);
                            }
                            dom2x.Save(System.IO.Path.Combine(dir, "live_dom_2x.png"), ImageFormat.Png);
                        }
                    }
                }

                // 3. Captura DESOBSTRUIDA do Volume at Price (TVolumeAtPriceForm) para POC / VAH / VAL real da sessao
                string vapPath = System.IO.Path.Combine(dir, "live_vap_2x.png");
                using (Bitmap vapSrc = CaptureWindowBitmap(vapHwnd)) {
                    if (vapSrc != null) {
                        int vw = Math.Min(vapSrc.Width, (int)(vapSrc.Width * 0.55));
                        int vy = Math.Max(0, (int)(vapSrc.Height * 0.22));
                        int vh = Math.Min(vapSrc.Height - vy, (int)(vapSrc.Height * 0.70));
                        using (Bitmap vap2x = new Bitmap(vw * 2, vh * 2, PixelFormat.Format32bppArgb)) {
                            using (Graphics gv = Graphics.FromImage(vap2x)) {
                                gv.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                                gv.DrawImage(vapSrc, new Rectangle(0, 0, vw * 2, vh * 2), new Rectangle(0, vy, vw, vh), GraphicsUnit.Pixel);
                            }
                            vap2x.Save(vapPath, ImageFormat.Png);
                        }
                    } else if (System.IO.File.Exists(vapPath)) {
                        System.IO.File.Delete(vapPath);
                    }
                }

                ok = true;
            }
        });
        th.Start();
        th.Join();
        if (hDesk != IntPtr.Zero) CloseDesktop(hDesk);
        chartTitleOut = cTitle;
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
$chartWindowTitle = ""
$snapped = [ToroScreenReader]::Snap($hWnd, $snapPath, [ref]$chartWindowTitle)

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
    if ($clean -match '^-?[0-9]{2,3}\.[0-9]{3}$') {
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

function Parse-FinVol([string]$s) {
    if ([string]::IsNullOrWhiteSpace($s)) { return 0.0 }
    $neg = $s.Trim().StartsWith('-')
    $d = ($s -replace '[^0-9\.,]', '')
    if ($d -match '^(.*?)[\.,]([0-9]{2})$') { $d = $Matches[1] }
    $d = $d -replace '[\.,]', ''
    $v = 0.0
    if ([double]::TryParse($d, [System.Globalization.NumberStyles]::Any, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$v)) {
        return $(if ($neg) { -$v } else { $v })
    }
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
$hdrLines    = Run-OcrOnFile (Join-Path $OutImageDir "live_header_2x.png") $ocrEngine
$legBwLines  = Run-OcrOnFile (Join-Path $OutImageDir "live_legend_bw_2x.png") $ocrEngine
$legRawLines = Run-OcrOnFile (Join-Path $OutImageDir "live_legend_raw_2x.png") $ocrEngine
$boletaOcr   = Run-OcrFullOnFile (Join-Path $OutImageDir "live_boleta_2x.png") $ocrEngine
$domOcr      = Run-OcrFullOnFile (Join-Path $OutImageDir "live_dom_2x.png") $ocrEngine
$vapLines    = Run-OcrOnFile (Join-Path $OutImageDir "live_vap_2x.png") $ocrEngine

$lines = @() + $hdrLines + $legBwLines + $legRawLines + $boletaOcr.lines + $domOcr.lines
$rawText = $lines -join "`n"
$legendText = (($legBwLines + $legRawLines) -join "`n").Trim()
$boletaText = ($boletaOcr.lines -join "`n").Trim()
$domText = ($domOcr.lines -join "`n").Trim()
$vapText = ($vapLines -join "`n").Trim()

# Ativo
$normalizedForAsset = ($rawText + "`n" + $chartWindowTitle) -replace 'W[lI1]N', 'WIN' -replace 'WD[O0]', 'WDO'
$assetMatch = [regex]::Match($normalizedForAsset, "(?:Ativo\s+)?(WIN[A-Z0-9]{2,4}|WDO[A-Z0-9]{2,4}|IND[A-Z0-9]{2,4}|DOL[A-Z0-9]{2,4})")
$asset = if ($assetMatch.Success) {
    $assetMatch.Groups[1].Value
} elseif ($chartWindowTitle -match "Ibovespa\s+Mini" -or $normalizedForAsset -match "\bI?NZ2[5-9]\b") {
    "WINZ26"
} elseif ($chartWindowTitle -match "D.lar\s+Mini" -or $normalizedForAsset -match "\bD[O0][A-Z]2[5-9]\b") {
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

$dateMatch = [regex]::Match(($chartWindowTitle + " " + $rawText), "([0-3][0-9]/[0-1][0-9]/20[2-3][0-9])")
$replayDate = if ($dateMatch.Success) { $dateMatch.Groups[1].Value } else { "" }

$clockMatch = [regex]::Match(($domText + " " + $chartWindowTitle + " " + $rawText), "\b([0-2][0-9]:[0-5][0-9](?::[0-5][0-9])?)\b")
$replayClock = if ($clockMatch.Success) { $clockMatch.Groups[1].Value } else { "" }

# 1. Parsing coordenado do SuperDOM (TBookMDIForm desobstruido)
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

    $mDomNeg = [regex]::Match($domText, "\b([1-9][0-9]{4,7})\b")
    if ($mDomNeg.Success) { $domTradesCount = [int]$mDomNeg.Groups[1].Value }

    $mAggBar = [regex]::Match($domText, "\(([0-9]+[\.,][0-9]+)\s*k?\)\s*([0-9]{1,2})\s*%[^\d%]*([0-9]{1,2})\s*%\s*\(([0-9]+[\.,][0-9]+)\s*k?")
    if ($mAggBar.Success) {
        $bRaw = [double](($mAggBar.Groups[1].Value -replace '\.', '') -replace ',', '.')
        $sRaw = [double](($mAggBar.Groups[4].Value -replace '\.', '') -replace ',', '.')
        $domSessionBuyContracts = [Math]::Round($bRaw * 1000)
        $domSessionSellContracts = [Math]::Round($sRaw * 1000)
        $domBuyPct = [double]$mAggBar.Groups[2].Value
        $domSellPct = [double]$mAggBar.Groups[3].Value
    }

    if ($domOcr.width -gt 100 -and $domOcr.words.Count -gt 8) {
        $domW = [double]$domOcr.width
        $domH = [double]$domOcr.height
        $headerY = $domH * 0.18
        foreach ($wd in $domOcr.words) {
            if ($wd.text -match "Pre.o|Qtd" -and $wd.cy -lt ($domH * 0.40)) {
                if ($wd.cy -gt $headerY) { $headerY = $wd.cy + 10 }
            }
        }
        $rows = @()
        foreach ($wd in $domOcr.words) {
            if ($wd.cy -le $headerY -or $wd.cy -gt ($domH * 0.92)) { continue }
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
        # Detecta automaticamente o centro X da coluna de Precos no DOM (funciona em TBookMDIForm 491px e recorte legado)
        $priceXs = @()
        foreach ($wd in $domOcr.words) {
            if ($wd.cy -gt $headerY -and $wd.cy -le ($domH * 0.92)) {
                $cn = ($wd.text -replace '[iIl|]', '1') -replace '[^0-9,\.]', ''
                if ($cn -match '^[0-9]{2,3}\.[0-9]{3}$' -or $cn -match '^[0-9]{4},[0-9]{1,2}$') {
                    $priceXs += ($wd.cx / $domW)
                }
            }
        }
        $priceCenterRelX = if ($priceXs.Count -ge 3) {
            ($priceXs | Sort-Object)[[int][Math]::Floor($priceXs.Count / 2)]
        } else { 0.27 }
        $pxMinRel = $priceCenterRelX - 0.08
        $pxMaxRel = $priceCenterRelX + 0.08

        foreach ($row in $rows) {
            $pxVal = 0.0; $bidQ = 0; $askQ = 0
            foreach ($it in $row.items) {
                $relX = $it.cx / $domW
                $cleanNum = ($it.text -replace '[iIl|]', '1') -replace '[^0-9,\.]', ''
                if ($relX -ge $pxMinRel -and $relX -le $pxMaxRel) {
                    if ($cleanNum -match '^[0-9]{2,3}\.[0-9]{3}$' -or $cleanNum -match '^[0-9]{4},[0-9]{1,2}$') {
                        $pxVal = Parse-BrPoints $cleanNum
                    }
                } elseif ($relX -ge 0.03 -and $relX -lt $pxMinRel) {
                    $q = 0
                    if ($cleanNum -match '^[0-9]{1,4}$' -and [int]::TryParse($cleanNum, [ref]$q) -and $q -gt 0) { $bidQ = $q }
                } elseif ($relX -gt $pxMaxRel -and $relX -le ($pxMaxRel + 0.26)) {
                    $q = 0
                    if ($cleanNum -match '^[0-9]{1,4}$' -and [int]::TryParse($cleanNum, [ref]$q) -and $q -gt 0) { $askQ = $q }
                }
            }
            if ($pxVal -gt 0) {
                if ($bidQ -gt 0 -and $askQ -eq 0) { $domBids += @{ price = $pxVal; qty = $bidQ } }
                elseif ($askQ -gt 0 -and $bidQ -eq 0) { $domAsks += @{ price = $pxVal; qty = $askQ } }
            }
        }
        if ($domLastPrice -eq 0) {
            foreach ($wd in $domOcr.words) {
                if ($wd.cy -lt ($domH * 0.14) -and ($wd.cx / $domW) -ge 0.18 -and ($wd.cx / $domW) -le 0.45) {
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

# 2. OHLC 5M do cabecalho desobstruido + trava anti-confusao entre Fch e A
$ohlcLine = ($hdrLines | Where-Object { $_ -match "Abr" -or ($_ -match "M.{1,2}x" -and $_ -match "M.{1,3}n") } | Select-Object -First 1)
$openVal = 0.0; $highVal = 0.0; $lowVal = 0.0; $closeVal = 0.0
if ($ohlcLine) {
    $normOhlc = $ohlcLine -replace '(?<=Abr)[iIl|](?=[0-9])', ' 1'
    $mAbr = [regex]::Match($normOhlc, "Abr\s*([0-9iIl|]{2,3}[\.,][0-9]{3}|[0-9]{4,6}[\.,]?[0-9]*)")
    $mMax = [regex]::Match($normOhlc, "M.{1,2}x\s*([0-9iIl|]{2,3}[\.,][0-9]{3}|[0-9]{4,6}[\.,]?[0-9]*)")
    $mMin = [regex]::Match($normOhlc, "M.{1,3}n\s*([0-9iIl|]{2,3}[\.,][0-9]{3}|[0-9]{4,6}[\.,]?[0-9]*)")
    # Impede capturar o valor apos 'A ' (media/ajuste) como Fch!
    $mFch = [regex]::Match($normOhlc, "(?:Fch|Foh|Feh|r-ch)\s*([0-9iIl|]{2,3}[\.,][0-9]{3}|[0-9]{4},[0-9]{1,2})(?=\s+V\b|\s+-?[0-9]+,[0-9]+%)")
    if (-not $mFch.Success) {
        $mFch = [regex]::Match($normOhlc, "(?:Fch|Foh|Feh|r-ch)\s*([0-9iIl|]{2,3}[\.,][0-9]{3}|[0-9]{4},[0-9]{1,2})(?!\s*\))")
    }
    if ($mAbr.Success) { $openVal  = Parse-BrPoints $mAbr.Groups[1].Value }
    if ($mMax.Success) { $highVal  = Parse-BrPoints $mMax.Groups[1].Value }
    if ($mMin.Success) { $lowVal   = Parse-BrPoints $mMin.Groups[1].Value }
    if ($mFch.Success) { $closeVal = Parse-BrPoints $mFch.Groups[1].Value }
}

$maxPriceDrift = if ($asset -match "^WD") { 15.0 } else { 60.0 }
if ($domLastPrice -gt 0) {
    if ($closeVal -eq 0 -or [Math]::Abs($closeVal - $domLastPrice) -gt $maxPriceDrift) {
        $closeVal = $domLastPrice
    }
}
if ($closeVal -eq 0 -and $domBids.Count -gt 0 -and $domAsks.Count -gt 0) {
    $closeVal = [Math]::Round(($domBids[0].price + $domAsks[0].price) / 2.0)
}
if ($openVal -eq 0 -and $closeVal -gt 0) { $openVal = $closeVal }
if ($highVal -eq 0 -or ($closeVal -gt $highVal)) { $highVal = $closeVal }
if ($lowVal -eq 0 -or ($closeVal -gt 0 -and $closeVal -lt $lowVal)) { $lowVal = $closeVal }

$candle = @{
    open  = $openVal
    high  = $highVal
    low   = $lowVal
    close = $closeVal
}

# 3. Extracao de TODOS os indicadores da legenda binarizada de alto contraste (TKoTMDIForm desobstruido)
$vwapDailyMatch = [regex]::Match($legendText, "(?m)VWAP\s*D\b[^\d\n]{0,15}([0-9]{2,3}\.[0-9]{3}|[0-9]{4},[0-9]{1,2})")
$vwapDailyVal = if ($vwapDailyMatch.Success) { Parse-BrPoints $vwapDailyMatch.Groups[1].Value } else { 0.0 }

$anchoredVwapMatch = [regex]::Match($legendText, "(?m)VWAP\s*-\s*A\s*partir\s*de\s*([0-3][0-9]/[0-1][0-9]/20[2-3][0-9](?:\s+[0-2][0-9]:[0-5][0-9](?::[0-5][0-9])?)?)[^\d\n]{1,15}([0-9]{2,3}\.[0-9]{3}|[0-9]{4},[0-9]{1,2})")
$anchoredVwapVal = if ($anchoredVwapMatch.Success) { Parse-BrPoints $anchoredVwapMatch.Groups[2].Value } else { 0.0 }
$anchoredVwapAnchor = if ($anchoredVwapMatch.Success) { $anchoredVwapMatch.Groups[1].Value.Trim() } else { "" }

$vwapSessionMatch = [regex]::Match($legendText, "(?m)VWAP\s*S\b[^\d\n]{0,15}([0-9]{2,3}\.[0-9]{3}|[0-9]{4},[0-9]{1,2})")
$vwapSessionVal = if ($vwapSessionMatch.Success) { Parse-BrPoints $vwapSessionMatch.Groups[1].Value } else { 0.0 }

$vwapVal = if ($vwapDailyVal -gt 0) { $vwapDailyVal } elseif ($anchoredVwapVal -gt 0) { $anchoredVwapVal } elseif ($vwapSessionVal -gt 0) { $vwapSessionVal } else { 0.0 }

# VWAP Bands (6 bandas: Sup1, Sup2, Sup3, Inf1, Inf2, Inf3)
$vwapBandsArr = @()
$vwapBandLine = (($legBwLines + $legRawLines) | Where-Object { $_ -match "(?i)vw.p\s*b.nd|^-?Band\b" } | Select-Object -First 1)
if ($vwapBandLine) {
    $vbMatches = [regex]::Matches($vwapBandLine, "([0-9]{2,3}\.[0-9]{3}|[0-9]{4},[0-9]{1,2})")
    foreach ($vm in $vbMatches) { $vwapBandsArr += (Parse-BrPoints $vm.Groups[1].Value) }
}

# EMA 9 e EMA 21 (tolerante a OCR lendo '[9]' como '[91' ou '(9)' e '[21]' como '[211' ou '(21)')
$ema9Val = 0.0; $ema21Val = 0.0
$ema9Match = [regex]::Match($legendText, "(?im)M.{1,3}dia\s+M.{1,3}vel\s*(?:A\s*)?[\[\(1I]9[\]1Il\)]\s*([0-9]{2,3}\.[0-9]{3}|[0-9]{4},[0-9]{1,2})")
if ($ema9Match.Success) { $ema9Val = Parse-BrPoints $ema9Match.Groups[1].Value }
$ema21Match = [regex]::Match($legendText, "(?im)M.{1,3}dia\s+M.{1,3}vel\s*(?:A\s*)?[\[\(1I]21[\]1Il\)]\s*([12][0-9]{2}\.[0-9]{3}|[0-9]{2}\.[0-9]{3}|[0-9]{4},[0-9]{1,2})")
if ($ema21Match.Success) { $ema21Val = Parse-BrPoints $ema21Match.Groups[1].Value }

# Frasson ATR (Superior e Inferior)
$atrUpper = 0.0; $atrLower = 0.0
$frassonMatch = [regex]::Match($legendText, "(?im)(?:Frasson\s*)?\b.{0,2}TR\s+([0-9]{2,3}\.[0-9]{3}|[0-9]{4},[0-9]{1,2})\s+([0-9]{2,3}\.[0-9]{3}|[0-9]{4},[0-9]{1,2})")
if ($frassonMatch.Success) {
    $v1 = Parse-BrPoints $frassonMatch.Groups[1].Value
    $v2 = Parse-BrPoints $frassonMatch.Groups[2].Value
    $atrUpper = [Math]::Max($v1, $v2)
    $atrLower = [Math]::Min($v1, $v2)
}

# TR - Volume de Agressao (Compra / Saldo / Venda — tolerante a OCR de acentos)
$trBuyMatch   = [regex]::Match($legendText, "(?is)Agress.{1,5}\s*-?\s*C[o0i]mp\w*[^\d\n]{0,15}([0-9\.]+[\.,][0-9]{2})")
$trSaldoMatch = [regex]::Match($legendText, "(?is)Agress.{1,5}\s*-?\s*:?Sald\w*[^\d-\n]{0,15}(-?[0-9\.]+[\.,][0-9oO]{2})")
$trSellMatch  = [regex]::Match($legendText, "(?is)Agress.{1,5}\s*-?\s*Vend\w*[^\d\n]{0,15}([0-9\.]+[\.,][0-9]{2})")
$trBuyVol     = if ($trBuyMatch.Success)   { Parse-FinVol ($trBuyMatch.Groups[1].Value -replace '[oO]', '0') } else { 0.0 }
$trDeltaSaldo = if ($trSaldoMatch.Success) { Parse-FinVol ($trSaldoMatch.Groups[1].Value -replace '[oO]', '0') } else { 0.0 }
$trSellVol    = if ($trSellMatch.Success)  { Parse-FinVol ($trSellMatch.Groups[1].Value -replace '[oO]', '0') } else { 0.0 }
if ($trBuyVol -gt 0 -and $trDeltaSaldo -ne 0 -and $trSellVol -eq 0) { $trSellVol = [Math]::Max(0.0, $trBuyVol - $trDeltaSaldo) }
elseif ($trSellVol -gt 0 -and $trDeltaSaldo -ne 0 -and $trBuyVol -eq 0) { $trBuyVol = [Math]::Max(0.0, $trSellVol + $trDeltaSaldo) }
elseif ($trBuyVol -gt 0 -and $trSellVol -gt 0 -and $trDeltaSaldo -eq 0) { $trDeltaSaldo = $trBuyVol - $trSellVol }

# Cumulative Delta, Volume Financeiro e IFR (RSI) / Estocastico nos subgraficos
$deltaMatch  = [regex]::Match($legendText, "(?im)Cumulative\s+Delta[^\d-\n]{0,12}(-?[0-9\.]+[\.,][0-9]{2})")
$volFinMatch = [regex]::Match($legendText, "(?im)V[o0d]lume\s+Financeiro[^\d\n]{0,12}([0-9\.]+[\.,\s][0-9]{2})")
$stochMatch  = [regex]::Match($legendText, "(?im)Estoc.{1,2}stico[^\d\n]{0,12}([0-9oO]+[\.,]\s*[0-9]{2})")
$rsiPureMatch = [regex]::Match($legendText, "(?m)(?:IFR|RSI)(?!\s*\(RSI\)\s*Estoc)[^\d\n]{0,15}([0-9]{1,3},[0-9]{1,2})")
$raviMatch   = [regex]::Match($legendText, "(?m)Ravi[^\n]*\s+(-?[0-9]+,[0-9]+)")

$deltaNumeric = if ($deltaMatch.Success) { Parse-FinVol $deltaMatch.Groups[1].Value } elseif ($trDeltaSaldo -ne 0) { $trDeltaSaldo } else { 0.0 }
$volFinNumeric = if ($volFinMatch.Success) { Parse-FinVol $volFinMatch.Groups[1].Value } else { 0.0 }
$stochRsiVal = if ($stochMatch.Success) { [double]((($stochMatch.Groups[1].Value -replace '[oO]', '0') -replace '\s+', '') -replace ',', '.') } else { -1.0 }
$rsiVal = if ($rsiPureMatch.Success) { [double]($rsiPureMatch.Groups[1].Value -replace ',', '.') } elseif ($stochRsiVal -ge 0) { [Math]::Round($stochRsiVal * 100.0, 1) } else { 0.0 }

# 4. Volume at Price real da sessao (TVolumeAtPriceForm -> POC / VAH / VAL visiveis)
$vapPoc = 0.0; $vapVah = 0.0; $vapVal = 0.0
if ($vapLines.Count -gt 0) {
    $vapLevels = @()
    foreach ($vl in $vapLines) {
        $mv = [regex]::Match($vl, "([0-9]{2,3}\.[0-9]{3}|[0-9]{4},[0-9]{1,2})\s+([0-9]+(?:,[0-9]+)?)\s*(k|M)?")
        if ($mv.Success) {
            $p = Parse-BrPoints $mv.Groups[1].Value
            $qNum = [double]($mv.Groups[2].Value -replace ',', '.')
            $mult = if ($mv.Groups[3].Value -eq 'M') { 1000000.0 } elseif ($mv.Groups[3].Value -eq 'k') { 1000.0 } else { 1.0 }
            if ($p -gt 0 -and $qNum -gt 0) {
                $vapLevels += @{ price = $p; vol = ($qNum * $mult) }
            }
        }
    }
    if ($vapLevels.Count -ge 3) {
        $sortedVap = @($vapLevels | Sort-Object { $_.price })
        $maxVap = ($sortedVap | Sort-Object { $_.vol } -Descending | Select-Object -First 1)
        $vapPoc = $maxVap.price
        $totalVapVol = ($sortedVap | Measure-Object -Property vol -Sum).Sum
        $targetVa = $totalVapVol * 0.70
        $pocIdx = 0
        for ($vi = 0; $vi -lt $sortedVap.Count; $vi++) { if ($sortedVap[$vi].price -eq $vapPoc) { $pocIdx = $vi; break } }
        $loI = $pocIdx; $hiI = $pocIdx; $accVa = $sortedVap[$pocIdx].vol
        while ($accVa -lt $targetVa -and ($loI -gt 0 -or $hiI -lt ($sortedVap.Count - 1))) {
            $nextLo = if ($loI -gt 0) { $sortedVap[$loI - 1].vol } else { -1.0 }
            $nextHi = if ($hiI -lt ($sortedVap.Count - 1)) { $sortedVap[$hiI + 1].vol } else { -1.0 }
            if ($nextHi -ge $nextLo -and $hiI -lt ($sortedVap.Count - 1)) { $hiI++; $accVa += $sortedVap[$hiI].vol }
            elseif ($loI -gt 0) { $loI--; $accVa += $sortedVap[$loI].vol }
            else { break }
        }
        $vapVah = $sortedVap[$hiI].price
        $vapVal = $sortedVap[$loI].price
    }
}

# 5. Boleta lateral completa (Posicao aberta, Qtd configurada, Stop Of. e Res. do Dia por coordenadas Y)
$openPosDetected = $false
$openPosSide = $null
$openPosQty = 0
$configuredQty = 1
$stopOffsetPts = 0.0
$hasStopProtection = $false
$dayPnlText = ""

if ($boletaOcr.words.Count -gt 0) {
    $bRows = @()
    foreach ($wd in $boletaOcr.words) {
        $placed = $false
        for ($ri = 0; $ri -lt $bRows.Count; $ri++) {
            if ([Math]::Abs($wd.cy - $bRows[$ri].cy) -le 14) {
                $bRows[$ri].items += $wd
                $placed = $true
                break
            }
        }
        if (-not $placed) { $bRows += @{ cy = $wd.cy; items = @($wd) } }
    }
    $inResultSection = $false
    foreach ($brw in ($bRows | Sort-Object { $_.cy })) {
        $lineStr = (($brw.items | Sort-Object { $_.x } | ForEach-Object { $_.text }) -join " ").Trim()
        if ($lineStr -match "Resultado") { $inResultSection = $true }
        if (-not $inResultSection) {
            if ($lineStr -match "(?i)Stop\s*[0o]f\.?\s*([1-9][0-9]{1,3})") {
                $stopOffsetPts = [double]$Matches[1]
                $hasStopProtection = $true
            } elseif ($lineStr -match "(?i)\bQtd\s+([1-9][0-9]{0,2})\b") {
                $configuredQty = [int]$Matches[1]
            }
        } else {
            if ($lineStr -match "\bQtd\s+([1-9][0-9]?)\s*([CV])?\b") {
                $openPosDetected = $true
                $openPosQty = [int]$Matches[1]
                if ($Matches[2]) { $openPosSide = if ($Matches[2] -eq 'C') { 'BUY' } else { 'SELL' } }
            } elseif ($lineStr -match "Res\.\s*do\s*Dia\s+(-?(?:R\$\s*)?[0-9\.]+,[0-9]{2})") {
                $dayPnlText = $Matches[1].Trim()
            } elseif ($lineStr -match "M.{1,2}dio\s+(?:R\$\s*)?([1-9][0-9]{1,2}\.[0-9]{3},[0-9]{2})") {
                $openPosDetected = $true
                if ($openPosQty -eq 0) { $openPosQty = $configuredQty }
            }
        }
    }
}

$chartPosMatch = [regex]::Match($rawText, "\b(Comprado|Vendido)\s+([1-9][0-9]*)\b", [System.Text.RegularExpressions.RegexOptions]::IgnoreCase)
if (-not $openPosDetected -and $chartPosMatch.Success) {
    $openPosDetected = $true
    $openPosQty = [int]$chartPosMatch.Groups[2].Value
    $openPosSide = if ($chartPosMatch.Groups[1].Value -match "^C") { 'BUY' } else { 'SELL' }
}
$chartStopMatch = [regex]::Match($rawText, "\b(?:Venda|Compra)\s+Stop\s+[1-9][0-9]*\s+(-?[0-9\.,]+)\s*pts", [System.Text.RegularExpressions.RegexOptions]::IgnoreCase)
if ($chartStopMatch.Success) {
    $stopOffsetPts = [Math]::Abs((Parse-BrPoints $chartStopMatch.Groups[1].Value))
    $hasStopProtection = $true
} elseif (-not $hasStopProtection) {
    $anyStopOfMatch = [regex]::Match(($boletaText + "`n" + $rawText), "(?is)Stop\s*[0o]f\.?[^\d]{0,20}([1-9][0-9]{1,3})\b")
    if ($anyStopOfMatch.Success) {
        $stopOffsetPts = [double]$anyStopOfMatch.Groups[1].Value
        $hasStopProtection = $true
    } elseif (($boletaText + "`n" + $rawText) -match "(?i)Estrat\.\s*WIN") {
        $hasStopProtection = $true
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
        chartTitle = $chartWindowTitle
        isReplay = $isReplay
        isPaused = $isPaused
        replaySpeed = $replaySpeed
        replayDate = $replayDate
        replayClock = $replayClock
        accountType = if ($isSim) { "SIMULADOR" } else { "DESCONHECIDA" }
        accountLabel = $accountLabel
        isRealAccount = (-not $isSim)
        isSimulator = $isSim
        configuredOrderQty = $configuredQty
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
        vwapBands = $vwapBandsArr
        ema9 = $ema9Val
        ema21 = $ema21Val
        atrUpper = $atrUpper
        atrLower = $atrLower
        poc = $vapPoc
        vah = $vapVah
        val = $vapVal
        rsi = $rsiVal
        stochRsi = $stochRsiVal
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
            timesAndTradesVisible = $false
            timesAndTradesRows = @()
        }
    }
    rawLinesCount = $lines.Count
    rawText = if ($rawText.Length -gt 6000) { $rawText.Substring(0, 6000) } else { $rawText }
}

$result | ConvertTo-Json -Depth 5 -Compress
