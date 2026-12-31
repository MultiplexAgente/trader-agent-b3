param(
    [string]$OutImageDir = "D:\Desenvolvimento\Projetos\trader-agent-b3\screenshots",
    [string]$TargetAsset = "WIN",
    [switch]$SingleShot
)

[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -ReferencedAssemblies "System.Drawing" @"
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Threading;
using System.Text;

public class ProfitPersistentReader {
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);
    [DllImport("user32.dll")] public static extern bool SetThreadDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);
    [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr hWnd);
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
                        if (r < 95 && g < 95 && b < 95) {
                            isBlackInk = true;
                        } else if (r > 185 && g > 185 && b > 185) {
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

    public static void SaveHighContrastWhiteText(Bitmap src, string outPath) {
        int w = src.Width;
        int h = src.Height;
        using (Bitmap dst = new Bitmap(w, h, PixelFormat.Format24bppRgb)) {
            using (Graphics g = Graphics.FromImage(dst)) { g.Clear(Color.White); }
            BitmapData sData = src.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
            BitmapData dData = dst.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadWrite, PixelFormat.Format24bppRgb);
            try {
                int sStride = Math.Abs(sData.Stride);
                int dStride = Math.Abs(dData.Stride);
                byte[] sBuf = new byte[sStride * h];
                byte[] dBuf = new byte[dStride * h];
                Marshal.Copy(sData.Scan0, sBuf, 0, sBuf.Length);
                Marshal.Copy(dData.Scan0, dBuf, 0, dBuf.Length);
                for (int y = 0; y < h; y++) {
                    int sRow = y * sStride;
                    int dRow = y * dStride;
                    for (int x = 0; x < w; x++) {
                        int si = sRow + x * 4;
                        byte b = sBuf[si], gr = sBuf[si + 1], r = sBuf[si + 2];
                        int maxC = Math.Max(r, Math.Max(gr, b));
                        int minC = Math.Min(r, Math.Min(gr, b));
                        int avg = (r + gr + b) / 3;
                        if (avg >= 140 && (maxC - minC) <= 90) {
                            int di = dRow + x * 3;
                            dBuf[di] = 0; dBuf[di + 1] = 0; dBuf[di + 2] = 0;
                        }
                    }
                }
                Marshal.Copy(dBuf, 0, dData.Scan0, dBuf.Length);
            } finally {
                src.UnlockBits(sData);
                dst.UnlockBits(dData);
            }
            dst.Save(outPath, ImageFormat.Png);
        }
    }

    private static Bitmap CaptureWindowBitmap(IntPtr targetHwnd) {
        if (targetHwnd == IntPtr.Zero) return null;
        RECT r;
        if (!GetWindowRect(targetHwnd, out r)) return null;
        int w = r.Right - r.Left;
        int h = r.Bottom - r.Top;
        if (w < 100 || h < 80) return null;
        Bitmap bmp = new Bitmap(w, h, PixelFormat.Format32bppArgb);
        using (Graphics g = Graphics.FromImage(bmp)) {
            IntPtr hdc = g.GetHdc();
            PrintWindow(targetHwnd, hdc, 2);
            g.ReleaseHdc(hdc);
        }
        return bmp;
    }

    private static bool MatchesAsset(string title, string targetAsset) {
        if (string.IsNullOrEmpty(title)) return false;
        string u = title.ToUpperInvariant();
        if (string.Equals(targetAsset, "WDO", StringComparison.OrdinalIgnoreCase)) {
            return u.Contains("WDO") || u.Contains("DOL") || u.Contains("DOLAR") || u.Contains("DÓLAR");
        }
        return u.Contains("WIN") || u.Contains("IND") || u.Contains("IBOVESPA");
    }

    public static Dictionary<string, object> CaptureAllMdiWindows(string outDir) {
        return CaptureAllMdiWindows(outDir, "WIN");
    }

    public static Dictionary<string, object> CaptureAllMdiWindows(string outDir, string targetAsset) {
        if (string.IsNullOrEmpty(targetAsset)) targetAsset = "WIN";
        SetProcessDPIAware();
        var info = new Dictionary<string, object>();
        info["found"] = false;
        info["minimized"] = false;

        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        Thread th = new Thread(() => {
            if (hDesk != IntPtr.Zero) SetThreadDesktop(hDesk);
            IntPtr mainHwnd = IntPtr.Zero;
            uint foundPid = 0;
            string foundTitle = "";
            string foundCls = "";
            int mw = 0, mh = 0;
            bool isMin = false;

            EnumDesktopWindows(hDesk, (hWnd, lParam) => {
                if (!IsWindowVisible(hWnd)) return true;
                var title = new StringBuilder(256);
                GetWindowText(hWnd, title, 256);
                var cls = new StringBuilder(256);
                GetClassName(hWnd, cls, 256);
                string ts = title.ToString();
                string cs = cls.ToString();
                if (cs == "TProfitChartForm" || ts.Contains("Toro")) {
                    RECT wr;
                    GetWindowRect(hWnd, out wr);
                    mainHwnd = hWnd;
                    GetWindowThreadProcessId(hWnd, out foundPid);
                    foundTitle = ts;
                    foundCls = cs;
                    mw = Math.Max(0, wr.Right - wr.Left);
                    mh = Math.Max(0, wr.Bottom - wr.Top);
                    isMin = IsIconic(hWnd);
                    return false;
                }
                return true;
            }, IntPtr.Zero);

            if (mainHwnd == IntPtr.Zero) return;
            info["found"] = true;
            info["pid"] = (int)foundPid;
            info["title"] = foundTitle;
            info["className"] = foundCls;
            info["hwnd"] = mainHwnd.ToInt64();
            info["width"] = mw;
            info["height"] = mh;
            info["minimized"] = isMin;

            // REGRA ESTRITA: Nao chama ShowWindow(SW_RESTORE) quando minimizado; reporta estado real e bloqueia captura de imagem
            if (isMin || mw < 400 || mh < 300) return;

            // Captura do painel esquerdo do Connect Chat via CopyFromScreen (WebView2/CEF nao renderiza em PrintWindow)
            try {
                RECT mr;
                if (GetWindowRect(mainHwnd, out mr)) {
                    int fullW = Math.Max(0, mr.Right - mr.Left);
                    int fullH = Math.Max(0, mr.Bottom - mr.Top);
                    if (fullW > 300 && fullH > 200) {
                        int chatW = Math.Max(200, (int)(fullW * 0.36));
                        int chatH = fullH;
                        using (Bitmap chatRaw = new Bitmap(chatW, chatH, PixelFormat.Format32bppArgb)) {
                            using (Graphics gr = Graphics.FromImage(chatRaw)) {
                                gr.CopyFromScreen(mr.Left, mr.Top, 0, 0, new Size(chatW, chatH));
                            }
                            using (Bitmap chat2x = new Bitmap(chatW * 2, chatH * 2, PixelFormat.Format32bppArgb)) {
                                using (Graphics gc = Graphics.FromImage(chat2x)) {
                                    gc.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                                    gc.DrawImage(chatRaw, new Rectangle(0, 0, chatW * 2, chatH * 2), new Rectangle(0, 0, chatW, chatH), GraphicsUnit.Pixel);
                                }
                                chat2x.Save(System.IO.Path.Combine(outDir, "pw_connect_chat.png"), ImageFormat.Png);
                            }
                        }
                    }
                }
            } catch {}

            IntPtr chartHwnd = IntPtr.Zero;
            IntPtr domHwnd = IntPtr.Zero;
            IntPtr ttHwnd = IntPtr.Zero;
            IntPtr vapHwnd = IntPtr.Zero;
            IntPtr bookMapHwnd = IntPtr.Zero;
            var powerList = new List<Tuple<int, IntPtr, string>>();
            var peerPowerList = new List<Tuple<int, IntPtr, string>>();
            string peerAssetTarget = string.Equals(targetAsset, "WIN", StringComparison.OrdinalIgnoreCase) ? "WDO" : "WIN";
            var chartFallbacks = new List<Tuple<long, IntPtr, string>>();
            var domFallbacks = new List<IntPtr>();
            var ttCandidates = new List<Tuple<int, IntPtr>>();
            var vapCandidates = new List<Tuple<int, IntPtr>>();
            string chartTitle = "";
            string bookMapTitle = "";
            string powerTitle = "";
            long bestChartArea = 0;
            int targetChartCenterY = -1;

            EnumChildWindows(mainHwnd, (ch, lp) => {
                if (!IsWindowVisible(ch)) return true;
                var sbCls = new StringBuilder(128);
                GetClassName(ch, sbCls, 128);
                string cls = sbCls.ToString();
                var sbt = new StringBuilder(256);
                GetWindowText(ch, sbt, 256);
                string ttl = sbt.ToString();

                if (cls == "TKoTMDIForm") {
                    RECT cr;
                    if (GetWindowRect(ch, out cr)) {
                        long a = (long)Math.Max(0, cr.Right - cr.Left) * Math.Max(0, cr.Bottom - cr.Top);
                        chartFallbacks.Add(Tuple.Create(a, ch, ttl));
                        if (MatchesAsset(ttl, targetAsset) && a > bestChartArea) {
                            bestChartArea = a;
                            chartHwnd = ch;
                            chartTitle = ttl;
                            targetChartCenterY = (cr.Top + cr.Bottom) / 2;
                        }
                    }
                } else if (cls == "TBookMDIForm") {
                    domFallbacks.Add(ch);
                    if (MatchesAsset(ttl, targetAsset) && domHwnd == IntPtr.Zero) {
                        domHwnd = ch;
                    }
                } else if (cls == "TTimesTradesForm") {
                    RECT tr; int ty = 0;
                    if (GetWindowRect(ch, out tr)) ty = (tr.Top + tr.Bottom) / 2;
                    ttCandidates.Add(Tuple.Create(ty, ch));
                } else if (cls == "TVolumeAtPriceForm") {
                    RECT vr; int vy = 0;
                    if (GetWindowRect(ch, out vr)) vy = (vr.Top + vr.Bottom) / 2;
                    vapCandidates.Add(Tuple.Create(vy, ch));
                } else if (cls == "TBookMapForm" && bookMapHwnd == IntPtr.Zero) {
                    bookMapHwnd = ch;
                    bookMapTitle = ttl;
                } else if (cls == "TPowerMetersForm") {
                    RECT pr;
                    int px = 0;
                    if (GetWindowRect(ch, out pr)) px = pr.Left;
                    if (MatchesAsset(ttl, targetAsset)) {
                        powerList.Add(Tuple.Create(px, ch, ttl));
                    } else if (MatchesAsset(ttl, peerAssetTarget)) {
                        peerPowerList.Add(Tuple.Create(px, ch, ttl));
                    }
                }
                return true;
            }, IntPtr.Zero);

            if (chartHwnd == IntPtr.Zero && chartFallbacks.Count > 0) {
                chartFallbacks.Sort((a, b) => b.Item1.CompareTo(a.Item1));
                chartHwnd = chartFallbacks[0].Item2;
                chartTitle = chartFallbacks[0].Item3;
            }
            if (domHwnd == IntPtr.Zero && domFallbacks.Count > 0) {
                domHwnd = domFallbacks[0];
            }
            if (ttCandidates.Count > 0) {
                if (targetChartCenterY >= 0) ttCandidates.Sort((a, b) => Math.Abs(a.Item1 - targetChartCenterY).CompareTo(Math.Abs(b.Item1 - targetChartCenterY)));
                ttHwnd = ttCandidates[0].Item2;
            }
            if (vapCandidates.Count > 0) {
                if (targetChartCenterY >= 0) vapCandidates.Sort((a, b) => Math.Abs(a.Item1 - targetChartCenterY).CompareTo(Math.Abs(b.Item1 - targetChartCenterY)));
                vapHwnd = vapCandidates[0].Item2;
            }

            powerList.Sort((a, b) => a.Item1.CompareTo(b.Item1));
            if (powerList.Count > 0) {
                powerTitle = string.Join(" | ", powerList.ConvertAll(p => p.Item3));
            }

            info["chartTitle"] = chartTitle;
            info["bookMapTitle"] = bookMapTitle;
            info["powerTitle"] = powerTitle;
            info["powerMetersCount"] = powerList.Count;
            info["mdiWindows"] = new Dictionary<string, bool> {
                { "TKoTMDIForm", chartHwnd != IntPtr.Zero },
                { "TBookMDIForm", domHwnd != IntPtr.Zero },
                { "TTimesTradesForm", ttHwnd != IntPtr.Zero },
                { "TVolumeAtPriceForm", vapHwnd != IntPtr.Zero },
                { "TBookMapForm", bookMapHwnd != IntPtr.Zero },
                { "TPowerMetersForm", powerList.Count > 0 }
            };

            // 1. TKoTMDIForm (Header, Legend BW & Raw, Boleta Direita com autodeteccao de largura util do PrintWindow)
            if (chartHwnd != IntPtr.Zero) {
                using (Bitmap chartBmp = CaptureWindowBitmap(chartHwnd)) {
                    if (chartBmp != null) {
                        int cw = chartBmp.Width;
                        int chH = chartBmp.Height;
                        int contentW = cw;
                        int contentH = chH;
                        for (int x = cw - 1; x >= (int)(cw * 0.45); x -= 2) {
                            Color cp = chartBmp.GetPixel(x, (int)(chH * 0.30));
                            if (cp.R > 8 || cp.G > 8 || cp.B > 8) { contentW = x + 1; break; }
                        }
                        for (int y = chH - 1; y >= (int)(chH * 0.45); y -= 2) {
                            Color cp = chartBmp.GetPixel((int)(contentW * 0.25), y);
                            if (cp.R > 8 || cp.G > 8 || cp.B > 8) { contentH = y + 1; break; }
                        }

                        // Deteccao da regra de coloracao do ultimo candle (VERDE = COMPRA, VERMELHO = VENDA, AMARELO/PRETO = NEUTRO)
                        try {
                            int yTop = (int)(contentH * 0.14);
                            int yBot = (int)(contentH * 0.47);
                            int xMin = (int)(contentW * 0.28);
                            int xMax = (int)(contentW * 0.75);
                            int rightmostCandleX = -1;
                            for (int sx = xMax; sx >= xMin; sx -= 2) {
                                int run = 0;
                                for (int sy = yTop; sy < yBot; sy++) {
                                    Color p = chartBmp.GetPixel(sx, sy);
                                    // Cores exatas dos candles do usuario (exclui linhas/etiquetas/faixa inferior)
                                    bool isGreen = (p.G >= 160 && p.R <= 95 && p.B <= 55);
                                    bool isRed = (p.R >= 115 && p.G <= 35 && p.B <= 35);
                                    bool isYellow = (p.R >= 195 && p.G >= 165 && p.B <= 95);
                                    bool isBlack = (p.R <= 32 && p.G <= 32 && p.B <= 32);
                                    if (isGreen || isRed || isYellow || isBlack) {
                                        run++;
                                        if (run >= 5) { rightmostCandleX = sx; break; }
                                    } else {
                                        run = 0;
                                    }
                                }
                                if (rightmostCandleX >= 0) break;
                            }
                            int greenPx = 0, redPx = 0, yellowPx = 0, blackPx = 0;
                            if (rightmostCandleX >= 0) {
                                int wxStart = Math.Max(xMin, rightmostCandleX - 24);
                                for (int sx = wxStart; sx <= rightmostCandleX; sx++) {
                                    int gRun = 0, rRun = 0, yRun = 0, bRun = 0;
                                    for (int sy = yTop; sy < yBot; sy++) {
                                        Color p = chartBmp.GetPixel(sx, sy);
                                        bool isGreen = (p.G >= 160 && p.R <= 95 && p.B <= 55);
                                        bool isRed = (p.R >= 115 && p.G <= 35 && p.B <= 35);
                                        bool isYellow = (p.R >= 195 && p.G >= 165 && p.B <= 95);
                                        bool isBlack = (p.R <= 32 && p.G <= 32 && p.B <= 32);
                                        gRun = isGreen ? gRun + 1 : 0;
                                        rRun = isRed ? rRun + 1 : 0;
                                        yRun = isYellow ? yRun + 1 : 0;
                                        bRun = isBlack ? bRun + 1 : 0;
                                        if (gRun >= 3) greenPx++;
                                        if (rRun >= 3) redPx++;
                                        if (yRun >= 3) yellowPx++;
                                        if (bRun >= 3) blackPx++;
                                    }
                                }
                            }
                            string sigColor = "NEUTRAL";
                            if (greenPx >= 8 && greenPx > redPx * 2) sigColor = "GREEN";
                            else if (redPx >= 8 && redPx > greenPx * 2) sigColor = "RED";
                            info["candleColorSignal"] = new Dictionary<string, object> {
                                { "color", sigColor },
                                { "greenPx", greenPx },
                                { "redPx", redPx },
                                { "yellowPx", yellowPx },
                                { "blackPx", blackPx },
                                { "rightmostX", rightmostCandleX }
                            };
                        } catch {}

                        // Salva o print HD completo e atualizado do gráfico para o Vision do GPT-4o e prévia do painel
                        try {
                            string livePngTmp = System.IO.Path.Combine(outDir, "current_toro.tmp.png");
                            string livePngDst = System.IO.Path.Combine(outDir, "current_toro.png");
                            chartBmp.Save(livePngTmp, ImageFormat.Png);
                            System.IO.File.Copy(livePngTmp, livePngDst, true);
                        } catch {}

                        int hy = Math.Max(0, (int)(contentH * 0.04));
                        int hw = contentW;
                        int hh = Math.Min(contentH - hy, (int)(contentH * 0.14));
                        double hdrScale = Math.Min(2.5, 2200.0 / Math.Max(1, hw));
                        if (hdrScale < 1.0) hdrScale = 1.0;
                        int hdrOutW = Math.Max(1, (int)Math.Round(hw * hdrScale));
                        int hdrOutH = Math.Max(1, (int)Math.Round(hh * hdrScale));
                        using (Bitmap hdr = new Bitmap(hdrOutW, hdrOutH, PixelFormat.Format32bppArgb)) {
                            using (Graphics gh = Graphics.FromImage(hdr)) {
                                gh.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                                gh.DrawImage(chartBmp, new Rectangle(0, 0, hdrOutW, hdrOutH), new Rectangle(0, hy, hw, hh), GraphicsUnit.Pixel);
                            }
                            hdr.Save(System.IO.Path.Combine(outDir, "pw_header_2x.png"), ImageFormat.Png);
                        }

                        // Isola a etiqueta branca com texto preto do preco atual na escala direita (fallback invencivel quando banner 'Vencim.' esconde o Fch!)
                        try {
                            int ax = (int)(contentW * 0.64);
                            int aw = Math.Max(40, (int)(contentW * 0.14));
                            int ay = (int)(contentH * 0.08);
                            int ah = Math.Max(60, (int)(contentH * 0.64));
                            if (ax + aw <= cw && ay + ah <= chH) {
                                using (Bitmap pill = new Bitmap(aw, ah, PixelFormat.Format24bppRgb)) {
                                    using (Graphics gp = Graphics.FromImage(pill)) { gp.Clear(Color.White); }
                                    for (int py = 2; py < ah - 2; py++) {
                                        for (int px = 2; px < aw - 2; px++) {
                                            Color p = chartBmp.GetPixel(ax + px, ay + py);
                                            if (p.R <= 55 && p.G <= 55 && p.B <= 55) {
                                                Color p1 = chartBmp.GetPixel(ax + px - 2, ay + py);
                                                Color p2 = chartBmp.GetPixel(ax + px + 2, ay + py);
                                                Color p3 = chartBmp.GetPixel(ax + px, ay + py - 2);
                                                Color p4 = chartBmp.GetPixel(ax + px, ay + py + 2);
                                                bool nearW = (p1.R >= 240 && p1.G >= 240 && p1.B >= 240)
                                                    || (p2.R >= 240 && p2.G >= 240 && p2.B >= 240)
                                                    || (p3.R >= 240 && p3.G >= 240 && p3.B >= 240)
                                                    || (p4.R >= 240 && p4.G >= 240 && p4.B >= 240);
                                                if (nearW) pill.SetPixel(px, py, Color.Black);
                                            }
                                        }
                                    }
                                    using (Bitmap pill3x = new Bitmap(aw * 3, ah * 3, PixelFormat.Format24bppRgb)) {
                                        using (Graphics gp3 = Graphics.FromImage(pill3x)) {
                                            gp3.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                                            gp3.DrawImage(pill, new Rectangle(0, 0, aw * 3, ah * 3), new Rectangle(0, 0, aw, ah), GraphicsUnit.Pixel);
                                        }
                                        pill3x.Save(System.IO.Path.Combine(outDir, "pw_axis_price_3x.png"), ImageFormat.Png);
                                    }
                                }
                            }
                        } catch {}

                        int ly = Math.Max(0, (int)(contentH * 0.05));
                        int lw = Math.Min(contentW, (int)(contentW * 0.76));
                        int lh = Math.Min(contentH - ly, (int)(contentH * 0.90));
                        using (Bitmap leg2x = new Bitmap(lw * 2, lh * 2, PixelFormat.Format32bppArgb)) {
                            using (Graphics gl = Graphics.FromImage(leg2x)) {
                                gl.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                                gl.DrawImage(chartBmp, new Rectangle(0, 0, lw * 2, lh * 2), new Rectangle(0, ly, lw, lh), GraphicsUnit.Pixel);
                            }
                            leg2x.Save(System.IO.Path.Combine(outDir, "pw_legend_raw_2x.png"), ImageFormat.Png);
                            SaveHighContrastLegend(leg2x, System.IO.Path.Combine(outDir, "pw_legend_bw_2x.png"));
                        }

                        int bx = Math.Max(0, contentW - Math.Min(320, (int)(contentW * 0.24)));
                        int by = Math.Max(0, (int)(contentH * 0.06));
                        int bw2 = contentW - bx;
                        int bh2 = Math.Min(contentH - by, (int)(contentH * 0.90));
                        using (Bitmap bol = new Bitmap(bw2 * 2, bh2 * 2, PixelFormat.Format32bppArgb)) {
                            using (Graphics gb = Graphics.FromImage(bol)) {
                                gb.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                                gb.DrawImage(chartBmp, new Rectangle(0, 0, bw2 * 2, bh2 * 2), new Rectangle(bx, by, bw2, bh2), GraphicsUnit.Pixel);
                            }
                            bol.Save(System.IO.Path.Combine(outDir, "pw_boleta_2x.png"), ImageFormat.Png);
                        }
                    }
                }
            }

            // 2. TBookMDIForm (SuperDOM desobstruido + barra superior de pressao/agressao)
            string domTopPath = System.IO.Path.Combine(outDir, "pw_dom_top_3x.png");
            if (domHwnd != IntPtr.Zero) {
                using (Bitmap domSrc = CaptureWindowBitmap(domHwnd)) {
                    if (domSrc != null) {
                        int dw = domSrc.Width;
                        int dh = Math.Min(domSrc.Height, (int)(domSrc.Height * 0.86));
                        using (Bitmap dom2x = new Bitmap(dw * 2, dh * 2, PixelFormat.Format32bppArgb)) {
                            using (Graphics gd = Graphics.FromImage(dom2x)) {
                                gd.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                                gd.DrawImage(domSrc, new Rectangle(0, 0, dw * 2, dh * 2), new Rectangle(0, 0, dw, dh), GraphicsUnit.Pixel);
                            }
                            dom2x.Save(System.IO.Path.Combine(outDir, "pw_dom_2x.png"), ImageFormat.Png);
                        }
                        int topY = Math.Max(0, (int)(domSrc.Height * 0.06));
                        int topH = Math.Min(domSrc.Height - topY, (int)(domSrc.Height * 0.14));
                        if (topH >= 16) {
                            using (Bitmap domTop3x = new Bitmap(dw * 3, topH * 3, PixelFormat.Format32bppArgb)) {
                                using (Graphics gdt = Graphics.FromImage(domTop3x)) {
                                    gdt.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                                    gdt.DrawImage(domSrc, new Rectangle(0, 0, dw * 3, topH * 3), new Rectangle(0, topY, dw, topH), GraphicsUnit.Pixel);
                                }
                                SaveHighContrastWhiteText(domTop3x, domTopPath);
                            }
                        }
                    }
                }
            } else {
                try {
                    string oldDom = System.IO.Path.Combine(outDir, "pw_dom_2x.png");
                    if (System.IO.File.Exists(oldDom)) System.IO.File.Delete(oldDom);
                    if (System.IO.File.Exists(domTopPath)) System.IO.File.Delete(domTopPath);
                } catch {}
            }

            // 2.5 TBookMapForm (Mapa de Fluxo: Bolas de Agressao + Histograma de Ofertas Bid/Ask + Volume/Renovacao)
            if (bookMapHwnd != IntPtr.Zero) {
                try {
                    using (Bitmap bmSrc = CaptureWindowBitmap(bookMapHwnd)) {
                        if (bmSrc != null && bmSrc.Width >= 120 && bmSrc.Height >= 120) {
                            int bw = bmSrc.Width;
                            int bh = bmSrc.Height;
                            int yStart = (int)(bh * 0.10);
                            int yEnd = (int)(bh * 0.88);
                            int heatXEnd = (int)(bw * 0.58);
                            int histXStart = (int)(bw * 0.72);
                            int histXEnd = (int)(bw * 0.98);
                            int greenBubblePx = 0, redBubblePx = 0;
                            int bidBarPx = 0, askBarPx = 0;
                            int greenVolPx = 0, redVolPx = 0;

                            // A. Heatmap & Bolas de Agressao (metade esquerda + zona recente)
                            for (int y = yStart; y < yEnd; y += 2) {
                                for (int x = (int)(bw * 0.05); x < heatXEnd; x += 2) {
                                    Color p = bmSrc.GetPixel(x, y);
                                    if (p.G >= 145 && p.R <= 95 && p.B <= 115 && (p.G - p.R) >= 55) greenBubblePx++;
                                    else if (p.R >= 165 && p.G <= 80 && p.B <= 80 && (p.R - p.G) >= 85) redBubblePx++;
                                }
                            }
                            // B. Histogramas de Ofertas (azul=Bid, rosa/vermelho=Ask) e Volume/Renovacao (verde/vermelho)
                            int volSplitX = (int)(bw * 0.86);
                            for (int y = yStart; y < yEnd; y += 2) {
                                for (int x = histXStart; x < histXEnd; x += 2) {
                                    Color p = bmSrc.GetPixel(x, y);
                                    if (x < volSplitX) {
                                        if (p.B >= 130 && p.B > p.R + 25) bidBarPx++;
                                        else if (p.R >= 145 && p.R > p.B + 15 && p.G <= 130) askBarPx++;
                                    } else {
                                        if (p.G >= 135 && p.G > p.R + 25 && p.G > p.B + 25) greenVolPx++;
                                        else if (p.R >= 150 && p.G <= 80 && p.B <= 80) redVolPx++;
                                    }
                                }
                            }

                            // Exige massa minima real de pixels (>= 25 px bolhas, >= 15 px barras/volume)
                            // para impedir que 2-3 pixels vermelhos de linha/cursor gerem falso score -45 BEARISH!
                            double bubbleBuyPct = (greenBubblePx + redBubblePx) >= 25
                                ? Math.Round((double)greenBubblePx / (greenBubblePx + redBubblePx) * 100.0, 1) : 50.0;
                            double liqImbPct = (bidBarPx + askBarPx) >= 15
                                ? Math.Round((double)bidBarPx / (bidBarPx + askBarPx) * 100.0, 1) : 50.0;
                            double volBuyPct = (greenVolPx + redVolPx) >= 15
                                ? Math.Round((double)greenVolPx / (greenVolPx + redVolPx) * 100.0, 1) : 50.0;

                            // Score direcional (-100 a +100): 45% Bolas de Agressao + 35% Ofertas Bid/Ask + 20% Volume/Renovacao
                            double dirScore = Math.Round(
                                (bubbleBuyPct - 50.0) * 0.90 +
                                (liqImbPct - 50.0) * 0.70 +
                                (volBuyPct - 50.0) * 0.40,
                                1
                            );
                            string bmDir = dirScore >= 20.0 ? "BULLISH" : (dirScore <= -20.0 ? "BEARISH" : "NEUTRAL");

                            info["bookMapFlow"] = new Dictionary<string, object> {
                                { "available", true },
                                { "direction", bmDir },
                                { "directionalScore", dirScore },
                                { "bubbleBuyPct", bubbleBuyPct },
                                { "greenBubblePx", greenBubblePx },
                                { "redBubblePx", redBubblePx },
                                { "liquidityImbalancePct", liqImbPct },
                                { "bidBarPx", bidBarPx },
                                { "askBarPx", askBarPx },
                                { "volumeBuyPct", volBuyPct },
                                { "greenVolPx", greenVolPx },
                                { "redVolPx", redVolPx }
                            };
                        }
                    }
                } catch {}
            }

            // 3. TVolumeAtPriceForm (largura total para incluir preco + coluna de volume)
            string vapPath = System.IO.Path.Combine(outDir, "pw_vap_2x.png");
            if (vapHwnd != IntPtr.Zero) {
                using (Bitmap vapSrc = CaptureWindowBitmap(vapHwnd)) {
                    if (vapSrc != null) {
                        int vw = vapSrc.Width;
                        int vy = Math.Max(0, (int)(vapSrc.Height * 0.14));
                        int vh = Math.Min(vapSrc.Height - vy, (int)(vapSrc.Height * 0.80));
                        using (Bitmap vap2x = new Bitmap(vw * 2, vh * 2, PixelFormat.Format32bppArgb)) {
                            using (Graphics gv = Graphics.FromImage(vap2x)) {
                                gv.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                                gv.DrawImage(vapSrc, new Rectangle(0, 0, vw * 2, vh * 2), new Rectangle(0, vy, vw, vh), GraphicsUnit.Pixel);
                            }
                            vap2x.Save(vapPath, ImageFormat.Png);
                        }
                    }
                }
            } else if (System.IO.File.Exists(vapPath)) {
                System.IO.File.Delete(vapPath);
            }

            // 4. TTimesTradesForm (aba ativa + tabela de corretoras)
            string ttPath = System.IO.Path.Combine(outDir, "pw_tt_2x.png");
            if (ttHwnd != IntPtr.Zero) {
                using (Bitmap ttSrc = CaptureWindowBitmap(ttHwnd)) {
                    if (ttSrc != null) {
                        int tw = ttSrc.Width;
                        int thH = ttSrc.Height;
                        using (Bitmap tt2x = new Bitmap(tw * 2, thH * 2, PixelFormat.Format32bppArgb)) {
                            using (Graphics gt = Graphics.FromImage(tt2x)) {
                                gt.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                                gt.DrawImage(ttSrc, new Rectangle(0, 0, tw * 2, thH * 2), new Rectangle(0, 0, tw, thH), GraphicsUnit.Pixel);
                            }
                            tt2x.Save(ttPath, ImageFormat.Png);
                        }
                    }
                }
            } else if (System.IO.File.Exists(ttPath)) {
                System.IO.File.Delete(ttPath);
            }

            // 5. TPowerMetersForm (Todos os medidores de Agressao e Pressao inferiores — leitura exata por largura de barra em pixels!)
            string pmPath = System.IO.Path.Combine(outDir, "pw_power_2x.png");
            string pmLeftPath = System.IO.Path.Combine(outDir, "pw_power_left_3x.png");
            string pmRightPath = System.IO.Path.Combine(outDir, "pw_power_right_3x.png");
            foreach (string oldP in new string[] { pmPath, pmLeftPath, pmRightPath }) {
                if (System.IO.File.Exists(oldP)) System.IO.File.Delete(oldP);
            }
            Func<Bitmap, Dictionary<string, object>> measurePm = (Bitmap srcBmp) => {
                var m = new Dictionary<string, object>();
                int w = srcBmp.Width; int h = srcBmp.Height;
                if (w < 60 || h < 50) return m;
                // Detecta limite real de conteudo (ignora borda branca de DPI scaling)
                int realW = w;
                for (int x = w - 1; x >= (int)(w * 0.35); x -= 2) {
                    Color c = srcBmp.GetPixel(x, (int)(h * 0.50));
                    if (c.A > 0 && (c.R < 245 || c.G < 245 || c.B < 245)) { realW = x + 1; break; }
                }
                var blueRedBands = new List<int>();
                var greenRedRows = new List<int>();
                bool inBr = false;
                for (int y = (int)(h * 0.12); y < h - 2; y += 2) {
                    int bFirst = -1, bLast = -1, gFirst = -1, gLast = -1, rFirst = -1, rLast = -1;
                    int bPx = 0, gPx = 0, rPx = 0;
                    for (int x = 2; x < realW - 2; x += 2) {
                        Color c = srcBmp.GetPixel(x, y);
                        if (c.G > c.R + 20 && c.G > c.B + 15 && c.G >= 70) {
                            gPx++; if (gFirst < 0) gFirst = x; gLast = x;
                        } else if (c.B > c.R + 20 && c.B >= 70) {
                            bPx++; if (bFirst < 0) bFirst = x; bLast = x;
                        } else if (c.R > c.G + 20 && c.R >= 70) {
                            rPx++; if (rFirst < 0) rFirst = x; rLast = x;
                        }
                    }
                    // Usa fronteira geometrica (barLeft -> split -> barRight): 100% imune ao texto branco 'Agressor: (3,34k) 51%'!
                    if (gPx >= 10 && rPx >= 10 && gFirst >= 0 && rLast > gFirst) {
                        int splitX = (gLast + rFirst) / 2;
                        int pct = (int)Math.Round(100.0 * (splitX - gFirst) / Math.Max(1, rLast - gFirst));
                        pct = Math.Max(1, Math.Min(99, pct));
                        greenRedRows.Add(pct);
                        inBr = false;
                    } else if (bPx >= 10 && rPx >= 10 && bFirst >= 0 && rLast > bFirst) {
                        int splitX = (bLast + rFirst) / 2;
                        int pct = (int)Math.Round(100.0 * (splitX - bFirst) / Math.Max(1, rLast - bFirst));
                        pct = Math.Max(1, Math.Min(99, pct));
                        if (!inBr) { blueRedBands.Add(pct); inBr = true; }
                        else { blueRedBands[blueRedBands.Count - 1] = pct; }
                    } else {
                        inBr = false;
                    }
                }
                if (blueRedBands.Count >= 1) { m["qtyBuyPct"] = blueRedBands[0]; m["qtySellPct"] = 100 - blueRedBands[0]; }
                if (blueRedBands.Count >= 2) { m["offersBuyPct"] = blueRedBands[1]; m["offersSellPct"] = 100 - blueRedBands[1]; }
                if (greenRedRows.Count >= 1) {
                    greenRedRows.Sort();
                    int agPct = greenRedRows[greenRedRows.Count / 2];
                    m["aggrBuyPct"] = agPct; m["aggrSellPct"] = 100 - agPct;
                }
                m["available"] = (m.Count > 0);
                return m;
            };
            var leftBarColors = new List<string>();
            for (int pi = 0; pi < powerList.Count; pi++) {
                IntPtr pHwnd = powerList[pi].Item2;
                string pTitle = powerList[pi].Item3 ?? "";
                using (Bitmap pmSrc = CaptureWindowBitmap(pHwnd)) {
                    if (pmSrc == null) continue;
                    if (pi == 0) info["powerMeterPixel"] = measurePm(pmSrc);
                    int pw = pmSrc.Width;
                    int ph = pmSrc.Height;
                    bool isRight = (pi > 0);
                    if (!isRight || pi == 0) {
                        using (Bitmap pm2x = new Bitmap(pw * 2, ph * 2, PixelFormat.Format32bppArgb)) {
                            using (Graphics gp = Graphics.FromImage(pm2x)) {
                                gp.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                                gp.DrawImage(pmSrc, new Rectangle(0, 0, pw * 2, ph * 2), new Rectangle(0, 0, pw, ph), GraphicsUnit.Pixel);
                            }
                            pm2x.Save(pmPath, ImageFormat.Png);
                        }
                        if (!isRight && pw > 40 && ph > 60) {
                            int sx = Math.Max(8, (int)(pw * 0.12));
                            foreach (double ry in new double[] { 0.42, 0.72 }) {
                                int sy = Math.Min(ph - 4, Math.Max(0, (int)(ph * ry)));
                                Color c = pmSrc.GetPixel(sx, sy);
                                leftBarColors.Add(c.G > (c.R + 15) ? "BUY" : (c.R > (c.G + 15) ? "SELL" : "NEUTRAL"));
                            }
                        }
                    }
                    int cropY = Math.Max(0, (int)(ph * 0.18));
                    int cropH = Math.Max(16, ph - cropY);
                    using (Bitmap pm3x = new Bitmap(pw * 3, cropH * 3, PixelFormat.Format32bppArgb)) {
                        using (Graphics gp3 = Graphics.FromImage(pm3x)) {
                            gp3.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                            gp3.DrawImage(pmSrc, new Rectangle(0, 0, pw * 3, cropH * 3), new Rectangle(0, cropY, pw, cropH), GraphicsUnit.Pixel);
                        }
                        SaveHighContrastWhiteText(pm3x, isRight ? pmRightPath : pmLeftPath);
                    }
                }
            }
            info["leftBarColors"] = leftBarColors;

            // Captura silenciosa apenas dos Medidores de Agressao/Pressao do ativo par (ex: WDO para correlacao inversa do WIN)
            peerPowerList.Sort((a, b) => a.Item1.CompareTo(b.Item1));
            string pmPeer0Path = System.IO.Path.Combine(outDir, "pw_power_peer_0.png");
            string pmPeer1Path = System.IO.Path.Combine(outDir, "pw_power_peer_1.png");
            try { if (System.IO.File.Exists(pmPeer0Path)) System.IO.File.Delete(pmPeer0Path); } catch {}
            try { if (System.IO.File.Exists(pmPeer1Path)) System.IO.File.Delete(pmPeer1Path); } catch {}
            var peerBarColors = new List<string>();
            for (int pi = 0; pi < peerPowerList.Count && pi < 2; pi++) {
                using (Bitmap pmSrc = CaptureWindowBitmap(peerPowerList[pi].Item2)) {
                    if (pmSrc == null) continue;
                    if (pi == 0) info["peerPowerMeterPixel"] = measurePm(pmSrc);
                    int pw = pmSrc.Width;
                    int ph = pmSrc.Height;
                    if (pw > 40 && ph > 60) {
                        int sx = Math.Max(8, (int)(pw * 0.12));
                        foreach (double ry in new double[] { 0.42, 0.72 }) {
                            int sy = Math.Min(ph - 4, Math.Max(0, (int)(ph * ry)));
                            Color c = pmSrc.GetPixel(sx, sy);
                            peerBarColors.Add(c.G > (c.R + 15) ? "BUY" : (c.R > (c.G + 15) ? "SELL" : "NEUTRAL"));
                        }
                    }
                    using (Bitmap pm2x = new Bitmap(pw * 2, ph * 2, PixelFormat.Format32bppArgb)) {
                        using (Graphics gp = Graphics.FromImage(pm2x)) {
                            gp.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                            gp.DrawImage(pmSrc, new Rectangle(0, 0, pw * 2, ph * 2), new Rectangle(0, 0, pw, ph), GraphicsUnit.Pixel);
                        }
                        pm2x.Save(pi == 0 ? pmPeer0Path : pmPeer1Path, ImageFormat.Png);
                    }
                }
            }
            info["peerBarColors"] = peerBarColors;
            info["peerPowerCount"] = peerPowerList.Count;
        });
        th.SetApartmentState(ApartmentState.STA);
        th.Start();
        th.Join(12000);
        if (hDesk != IntPtr.Zero) CloseDesktop(hDesk);
        return info;
    }
}
"@

if (-not (Test-Path $OutImageDir)) { New-Item -ItemType Directory -Path $OutImageDir -Force | Out-Null }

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

$script:OcrEngine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()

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

function Run-OcrOnFile([string]$imgPath) {
    if (-not (Test-Path $imgPath)) { return @() }
    $f = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($imgPath)) ([Windows.Storage.StorageFile])
    $st = Await ($f.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    try {
        $dec = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($st)) ([Windows.Graphics.Imaging.BitmapDecoder])
        $sb = Await ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
        $res = Await ($script:OcrEngine.RecognizeAsync($sb)) ([Windows.Media.Ocr.OcrResult])
        $out = @()
        foreach ($ln in $res.Lines) { $out += $ln.Text }
        return $out
    } finally {
        $st.Dispose()
    }
}

function Run-OcrFullOnFile([string]$imgPath) {
    if (-not (Test-Path $imgPath)) { return @{ lines = @(); words = @(); width = 0; height = 0 } }
    $f = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($imgPath)) ([Windows.Storage.StorageFile])
    $st = Await ($f.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    try {
        $dec = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($st)) ([Windows.Graphics.Imaging.BitmapDecoder])
        $sb = Await ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
        $res = Await ($script:OcrEngine.RecognizeAsync($sb)) ([Windows.Media.Ocr.OcrResult])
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

function Invoke-SingleCaptureCycle([string]$activeTarget = "WIN") {
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $mdiInfo = [ProfitPersistentReader]::CaptureAllMdiWindows($OutImageDir, $activeTarget)

    if (-not $mdiInfo["found"]) {
        $sw.Stop()
        return (@{
            success = $false
            capturedAt = (Get-Date).ToString("o")
            latencyMs = $sw.ElapsedMilliseconds
            error = "ProfitPro (TProfitChartForm) nao encontrado."
        } | ConvertTo-Json -Depth 4 -Compress)
    }

    if ($mdiInfo["minimized"]) {
        $sw.Stop()
        return (@{
            success = $false
            capturedAt = (Get-Date).ToString("o")
            latencyMs = $sw.ElapsedMilliseconds
            windowMinimized = $true
            error = "ProfitPro minimizado: captura PrintWindow suspensa sem restauracao forcada."
            process = @{ pid = $mdiInfo["pid"]; title = $mdiInfo["title"]; className = $mdiInfo["className"]; windowHandle = $mdiInfo["hwnd"] }
        } | ConvertTo-Json -Depth 4 -Compress)
    }

    $fastConnectMode = ($env:CONNECT_CHAT_MODE -eq "true")
    $hdrLines    = Run-OcrOnFile (Join-Path $OutImageDir "pw_header_2x.png")
    $boletaOcr   = Run-OcrFullOnFile (Join-Path $OutImageDir "pw_boleta_2x.png")
    $connectChatLines = Run-OcrOnFile (Join-Path $OutImageDir "pw_connect_chat.png")
    $connectChatText = ($connectChatLines -join "`n").Trim()
    if ($fastConnectMode) {
        $legBwLines = @(); $legBwWords = @(); $legRawLines = @()
        $domOcr = @{ lines = @(); words = @() }; $domTopLines = @()
        $vapLines = @(); $ttOcr = @{ lines = @(); words = @() }
        $pmLines = @(); $pmLeftLines = @(); $pmRightLines = @(); $pmPeer0Lines = @(); $pmPeer1Lines = @()
    } else {
        $legBwOcr    = Run-OcrFullOnFile (Join-Path $OutImageDir "pw_legend_bw_2x.png")
        $legBwLines  = $legBwOcr.lines
        $legBwWords  = $legBwOcr.words
        $legRawLines = Run-OcrOnFile (Join-Path $OutImageDir "pw_legend_raw_2x.png")
        $domOcr      = Run-OcrFullOnFile (Join-Path $OutImageDir "pw_dom_2x.png")
        $domTopLines = Run-OcrOnFile (Join-Path $OutImageDir "pw_dom_top_3x.png")
        $vapLines    = Run-OcrOnFile (Join-Path $OutImageDir "pw_vap_2x.png")
        $ttOcr       = Run-OcrFullOnFile (Join-Path $OutImageDir "pw_tt_2x.png")
        $pmLines     = Run-OcrOnFile (Join-Path $OutImageDir "pw_power_2x.png")
        $pmLeftLines = Run-OcrOnFile (Join-Path $OutImageDir "pw_power_left_3x.png")
        $pmRightLines = Run-OcrOnFile (Join-Path $OutImageDir "pw_power_right_3x.png")
        $pmPeer0Lines = Run-OcrOnFile (Join-Path $OutImageDir "pw_power_peer_0.png")
        $pmPeer1Lines = Run-OcrOnFile (Join-Path $OutImageDir "pw_power_peer_1.png")
    }

    $chartTitle = [string]$mdiInfo["chartTitle"]
    $lines = @() + $hdrLines + $legBwLines + $legRawLines + $boletaOcr.lines + $domOcr.lines + $domTopLines
    $rawText = $lines -join "`n"
    $legendText = (($legBwLines + $legRawLines) -join "`n").Trim()
    $boletaText = ($boletaOcr.lines -join "`n").Trim()
    $domText = ((@($domTopLines) + @($domOcr.lines)) -join "`n").Trim()
    $ttText = ($ttOcr.lines -join "`n").Trim()

    # Identificacao estrita do ativo/contrato (prioriza o ativo alvo no header/OCR para nao confundir com a 1a aba WING27 do MDI)
    $normTitle = $chartTitle -replace 'W[lI1]N', 'WIN' -replace 'WD[O0]', 'WDO'
    $normRaw = $rawText -replace 'W[lI1]N', 'WIN' -replace 'WD[O0]', 'WDO'
    $targetRx = if ($activeTarget -eq "WDO") { "\b(WDO[A-Z][0-9]{2}|DOL[A-Z][0-9]{2})(?=\s|2|5|M|$)" } else { "\b(WIN[A-Z][0-9]{2}|IND[A-Z][0-9]{2})(?=\s|2|5|M|$)" }
    $targetMatch = [regex]::Match($normRaw, $targetRx)
    $titleMatch = [regex]::Match($normTitle, "\b(WIN[A-Z][0-9]{2}|WDO[A-Z][0-9]{2}|IND[A-Z][0-9]{2}|DOL[A-Z][0-9]{2})\b")
    $anyMatch = [regex]::Match($normRaw, "(?:Ativo\s+)?\b(WIN[A-Z][0-9]{2}|WDO[A-Z][0-9]{2}|IND[A-Z][0-9]{2}|DOL[A-Z][0-9]{2})(?=\s|2|5|M|$)")
    $asset = if ($targetMatch.Success) { $targetMatch.Groups[1].Value } elseif ($titleMatch.Success) { $titleMatch.Groups[1].Value } elseif ($anyMatch.Success) { $anyMatch.Groups[1].Value } elseif ($chartTitle -match "Ibovespa\s+Mini") { "WINZ26" } elseif ($chartTitle -match "D.lar\s+Mini") { "WDOF27" } else { "" }

    $isReplay = [bool]($rawText -match "\bReplay\b")
    $isPaused = [bool]($rawText -match "\bPausado\b")
    $speedMatch = [regex]::Match($rawText, "(?:\(|x|\b)([1-9]0?)\s*x\b", [System.Text.RegularExpressions.RegexOptions]::IgnoreCase)
    $replaySpeed = if ($speedMatch.Success) { ($speedMatch.Groups[1].Value + "X") } else { "1X" }

    $simAccountMatch = [regex]::Match(($boletaText + "`n" + $domText), "\bSim(?:ulador)?\s*([0-9]{4,})?")
    $isSim = $simAccountMatch.Success -or ($rawText -match "\bSimulador\b|\bConta\s+Simulada\b")
    $accountLabel = if ($simAccountMatch.Success) { $simAccountMatch.Value.Trim() } else { "" }

    $dateMatch = [regex]::Match(($chartTitle + " " + $rawText), "([0-3][0-9]/[0-1][0-9]/20[2-3][0-9])")
    $replayDate = if ($dateMatch.Success) { $dateMatch.Groups[1].Value } else { "" }

    # 1. Parsing coordenado do SuperDOM (Fase 2)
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
        $mDomPx = [regex]::Match(($domText -replace 'W[lI1]N', 'WIN' -replace 'WD[O0]', 'WDO'), "(?:WIN|WDO)[A-Z0-9]{2,4}\s+([0-9]\.[0-9]{3},[0-9]{1,2}|[0-9]{2,3}\.[0-9]{3}|[0-9]{4},[0-9]{1,2})")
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
                if (-not $placed) { $rows += @{ cy = $wd.cy; items = @($wd) } }
            }
            $priceXs = @()
            foreach ($wd in $domOcr.words) {
                if ($wd.cy -gt $headerY -and $wd.cy -le ($domH * 0.92)) {
                    $cn = ($wd.text -replace '[iIl|]', '1') -replace '[^0-9,\.]', ''
                    if ($cn -match '^[0-9]\.[0-9]{3},[0-9]{1,2}$' -or $cn -match '^[0-9]{2,3}\.[0-9]{3}$' -or $cn -match '^[0-9]{4},[0-9]{1,2}$') { $priceXs += ($wd.cx / $domW) }
                }
            }
            $priceCenterRelX = if ($priceXs.Count -ge 3) { ($priceXs | Sort-Object)[[int][Math]::Floor($priceXs.Count / 2)] } else { 0.27 }
            $pxMinRel = $priceCenterRelX - 0.08
            $pxMaxRel = $priceCenterRelX + 0.08

            foreach ($row in $rows) {
                $pxVal = 0.0; $bidQ = 0; $askQ = 0
                foreach ($it in $row.items) {
                    $relX = $it.cx / $domW
                    $rawWord = ($it.text -replace '[iIl|]', '1').Trim()
                    $cleanNum = $rawWord -replace '[^0-9,\.]', ''
                    if ($relX -ge $pxMinRel -and $relX -le $pxMaxRel) {
                        if ($cleanNum -match '^[0-9]\.[0-9]{3},[0-9]{1,2}$' -or $cleanNum -match '^[0-9]{2,3}\.[0-9]{3}$' -or $cleanNum -match '^[0-9]{4},[0-9]{1,2}$') { $pxVal = Parse-BrPoints $cleanNum }
                    } elseif ($relX -ge 0.03 -and $relX -lt $pxMinRel) {
                        $q = 0
                        if ($rawWord -match '^([0-9]+,[0-9]+)\s*[kK]$') {
                            $qk = 0.0
                            if ([double]::TryParse(($Matches[1] -replace ',', '.'), [System.Globalization.NumberStyles]::Any, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$qk) -and $qk -gt 0) { $bidQ = [int][Math]::Round($qk * 1000) }
                        } elseif ($cleanNum -match '^[0-9]{1,4}$' -and [int]::TryParse($cleanNum, [ref]$q) -and $q -gt 0) { $bidQ = $q }
                    } elseif ($relX -gt $pxMaxRel -and $relX -le ($pxMaxRel + 0.26)) {
                        $q = 0
                        if ($rawWord -match '^([0-9]+,[0-9]+)\s*[kK]$') {
                            $qk = 0.0
                            if ([double]::TryParse(($Matches[1] -replace ',', '.'), [System.Globalization.NumberStyles]::Any, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$qk) -and $qk -gt 0) { $askQ = [int][Math]::Round($qk * 1000) }
                        } elseif ($cleanNum -match '^[0-9]{1,4}$' -and [int]::TryParse($cleanNum, [ref]$q) -and $q -gt 0) { $askQ = $q }
                    }
                }
                if ($pxVal -gt 0) {
                    if ($bidQ -gt 0 -and $askQ -eq 0) { $domBids += @{ price = $pxVal; qty = $bidQ } }
                    elseif ($askQ -gt 0 -and $bidQ -eq 0) { $domAsks += @{ price = $pxVal; qty = $askQ } }
                }
            }
            $domBids = @($domBids | Sort-Object { $_.price } -Descending | Select-Object -First 10)
            $domAsks = @($domAsks | Sort-Object { $_.price } | Select-Object -First 10)
        }
    }

    # Checagem estrita de integridade de L1 do DOM (NAO promover L2 para L1 se L1 estiver ilegivel!)
    $tickSz = if ($asset -match "^WD") { 0.5 } else { 5.0 }
    $maxNormalSpread = $tickSz * 3.0
    $maxL1AnchorGap = $tickSz * 2.0
    $domL1Readable = $false
    $domL1Reason = "DOM_INDISPONIVEL"
    $bestBid = $null
    $bestAsk = $null
    $spreadPts = $null
    $totalBidDepth = 0
    $totalAskDepth = 0

    if ($domBids.Count -gt 0 -and $domAsks.Count -gt 0) {
        $candBid = $domBids[0].price
        $candAsk = $domAsks[0].price
        foreach ($b in $domBids) { $totalBidDepth += $b.qty }
        foreach ($a in $domAsks) { $totalAskDepth += $a.qty }

        if ($candBid -ge $candAsk) {
            $domL1Reason = "LIVRO_INVERTIDO_OU_CRUZADO"
        } elseif (($candAsk - $candBid) -gt $maxNormalSpread) {
            $domL1Reason = "L1_DESTACADO_ILEGIVEL_NAO_SUBSTITUIDO (gap=$($candAsk - $candBid) pts > $maxNormalSpread)"
        } elseif ($domLastPrice -gt 0 -and (($candAsk - $domLastPrice) -gt $maxL1AnchorGap -or ($domLastPrice - $candBid) -gt $maxL1AnchorGap)) {
            $domL1Reason = "L1_DIVERGENTE_DO_ULTIMO_PRECO_NAO_SUBSTITUIDO"
        } else {
            $domL1Readable = $true
            $domL1Reason = "OK"
            $bestBid = $domBids[0]
            $bestAsk = $domAsks[0]
            $spreadPts = $candAsk - $candBid
        }
    }

    # 2. Extracao OHLC 5M estrita + Validacao Cruzada sem Correcao Silenciosa (Fase 1)
    $ohlcLine = (($hdrLines | Where-Object { $_ -match "Abr|M.{1,2}x|M.{1,3}n|[FEPr]c?h|Foh|Feh|r-?ch|Fcb" }) -join " ").Trim()
    $openVal = 0.0; $highVal = 0.0; $lowVal = 0.0; $closeVal = 0.0; $adjustAvgVal = 0.0
    if ($ohlcLine) {
        $normOhlc = $ohlcLine -replace '(?<=Abr)[iIl|](?=[0-9])', ' 1'
        $mAbr = [regex]::Match($normOhlc, "Abr\s*([0-9iIl|]\.[0-9]{3},[0-9]{1,2}|[0-9iIl|]{2,3}[\.,][0-9]{3}|[0-9]{4,6}[\.,]?[0-9]*)")
        $mMax = [regex]::Match($normOhlc, "M.{1,2}x\s*([0-9iIl|]\.[0-9]{3},[0-9]{1,2}|[0-9iIl|]{2,3}[\.,][0-9]{3}|[0-9]{4,6}[\.,]?[0-9]*)")
        $mMin = [regex]::Match($normOhlc, "M.{1,3}n\s*([0-9iIl|]\.[0-9]{3},[0-9]{1,2}|[0-9iIl|]{2,3}[\.,][0-9]{3}|[0-9]{4,6}[\.,]?[0-9]*)")
        # Captura estrita de Fch antes de 'V', 'A', '%' ou fim de linha; nunca captura 'A <valor>'
        $mFch = [regex]::Match($normOhlc, "(?:[FEPr]c?h|Foh|Feh|r-?ch|Fcb)\s*([0-9iIl|]\.[0-9]{3},[0-9]{1,2}|[0-9iIl|]{2,3}[\.,][0-9]{3}|[0-9]{4},[0-9]{1,2})(?=\s+[VvAa]\b|\s+-?[0-9]+,[0-9]+%|\s*\)|\s*$)")
        if (-not $mFch.Success) {
            # Fallback estrito quando OCR omite/corrompe 'Fch' ou 'V': pega apenas o numero logo apos Min <valor> (jamais 'A <valor>')
            $mFch = [regex]::Match($normOhlc, "M.{1,3}n\s*(?:[0-9iIl|]\.[0-9]{3},[0-9]{1,2}|[0-9iIl|]{2,3}[\.,][0-9]{3}|[0-9]{4},[0-9]{1,2})\s+(?!A\b)(?:[A-Za-z\-]{1,5}\s+)?([0-9iIl|]\.[0-9]{3},[0-9]{1,2}|[0-9iIl|]{2,3}[\.,][0-9]{3}|[0-9]{4},[0-9]{1,2})")
        }
        $mAdj = [regex]::Match($normOhlc, "\bA\s+([0-9]\.[0-9]{3},[0-9]{1,2}|[0-9]{2,3}\.[0-9]{3}|[0-9]{4},[0-9]{1,2})")
        if ($mAbr.Success) { $openVal = Parse-BrPoints $mAbr.Groups[1].Value }
        if ($mMax.Success) { $highVal = Parse-BrPoints $mMax.Groups[1].Value }
        if ($mMin.Success) { $lowVal  = Parse-BrPoints $mMin.Groups[1].Value }
        if ($mFch.Success) {
            $candFch = Parse-BrPoints $mFch.Groups[1].Value
            # WDO so fecha em multiplos de 0.50 (rejeita 'A 5.715,17' caso OCR confunda com Fch!)
            if (-not ($asset -match "^WD") -or ([Math]::Abs($candFch * 2.0 - [Math]::Round($candFch * 2.0)) -lt 0.001)) {
                $closeVal = $candFch
            }
        }
        if ($mAdj.Success) { $adjustAvgVal = Parse-BrPoints $mAdj.Groups[1].Value }
    }

    if ($closeVal -le 0) {
        $isWdoAsset = ($asset -match "^WD")
        $minValidPx = if ($isWdoAsset) { 1000.0 } else { 50000.0 }
        $maxValidPx = if ($isWdoAsset) { 20000.0 } else { 500000.0 }
        $tickStep = if ($isWdoAsset) { 0.5 } else { 5.0 }
        # Fallback 1: Etiqueta branca do preco atual na escala direita (ESTRITO ao tick do ativo: WDO termina em ,00 ou ,50 — rejeita etiquetas de EMA/VWAP como ,11 ou ,66!)
        $axisPillPath = Join-Path $OutImageDir "pw_axis_price_3x.png"
        if (Test-Path $axisPillPath) {
            $axisLines = Run-OcrOnFile $axisPillPath
            $axisPat = if ($isWdoAsset) { "([0-9]\.[0-9]{3}[\.,](?:00|50)|[0-9]{4}[\.,](?:00|50))\b" } else { "([12][0-9]{2}\.[0-9]{2}[05])\b" }
            foreach ($al in $axisLines) {
                $mAx = [regex]::Match($al, $axisPat)
                if ($mAx.Success) {
                    $rawAx = $mAx.Groups[1].Value -replace '^([0-9])\.([0-9]{3})\.([0-9]{2})$', '$1.$2,$3'
                    $candAx = Parse-BrPoints $rawAx
                    if ($candAx -ge $minValidPx -and $candAx -le $maxValidPx) {
                        $closeVal = [Math]::Round($candAx / $tickStep) * $tickStep
                        break
                    }
                }
            }
        }
        if ($closeVal -le 0) {
            if ($domL1Readable -and $null -ne $bestBid -and $null -ne $bestAsk -and $bestBid.price -ge $minValidPx -and $bestAsk.price -le $maxValidPx) {
                $closeVal = [Math]::Round((($bestBid.price + $bestAsk.price) / 2.0) / $tickStep) * $tickStep
            } elseif ($domLastPrice -ge $minValidPx -and $domLastPrice -le $maxValidPx) {
                $closeVal = $domLastPrice
            } elseif ($openVal -gt 0 -and $highVal -gt 0) {
                $rawMid = ($openVal + $highVal) / 2.0
                $fbClose = [Math]::Round($rawMid / $tickStep) * $tickStep
                if ($lowVal -gt 0 -and $highVal -ge $lowVal) {
                    $fbClose = [Math]::Max($lowVal, [Math]::Min($highVal, $fbClose))
                }
                $closeVal = $fbClose
            }
        }
    }

    $maxPriceDivergence = if ($asset -match "^WD") { 15.0 } else { 60.0 }
    $priceDivergencePts = $null
    $priceValid = $true
    $priceStatus = "OK"
    $priceOrigin = "TKoTMDIForm_OHLC_CRUZADO_TBookMDIForm"

    if ($closeVal -le 0) {
        $priceValid = $false
        $priceStatus = "FCH_CABECALHO_NAO_LIDO"
    } elseif ($highVal -gt 0 -and $lowVal -gt 0 -and ($highVal -lt $lowVal -or $closeVal -gt $highVal -or $closeVal -lt $lowVal)) {
        $priceValid = $false
        $priceStatus = "OHLC_INCOERENTE"
    } elseif ($domLastPrice -gt 0) {
        $priceDivergencePts = [Math]::Abs($closeVal - $domLastPrice)
        if ($priceDivergencePts -gt $maxPriceDivergence) {
            $priceValid = $false
            $priceStatus = "DIVERGENCIA_PRECO"
        }
    } else {
        $priceOrigin = "TKoTMDIForm_OHLC_SEM_DOM_LASTPRICE"
    }

    # Correção matemática infalível do ativo pela faixa de preço (WDO: 1.000-15.000 vs WIN: 50.000-300.000)
    if ($closeVal -ge 1000 -and $closeVal -le 15000) {
        $asset = "WDOF27"
    } elseif ($closeVal -ge 50000 -and $closeVal -le 300000 -and $asset -notmatch "^WIN") {
        $asset = "WING27"
    }

    $replayClock = if ($domClock) { $domClock } elseif ($chartTitle -match "\b([0-2][0-9]:[0-5][0-9])\b") { $Matches[1] } else { "" }

    $candle = @{
        open = $openVal
        high = $highVal
        low  = $lowVal
        close = $closeVal
        adjustOrAvgHeader = $adjustAvgVal
    }

    # 3. Extracao completa dos indicadores do grafico (Fase 4)
    $pxPat = "[0-9]\.[0-9]{3},[0-9]{1,2}|[0-9]{2,3}\.[0-9]{3}|[0-9]{4},[0-9]{1,2}"
    $vwapText = $legendText + "`n" + ($hdrLines -join "`n")
    $vwapDailyMatch = [regex]::Match($vwapText, "(?im)VWAP\s*D\b[^\d\n]{0,15}($pxPat)")
    $vwapDailyVal = if ($vwapDailyMatch.Success) { Parse-BrPoints $vwapDailyMatch.Groups[1].Value } else { 0.0 }

    $anchoredVwapMatch = [regex]::Match($legendText, "(?m)VWAP\s*-\s*A\s*partir\s*de\s*([0-3][0-9]/[0-1][0-9]/20[2-3][0-9](?:\s+[0-2][0-9]:[0-5][0-9](?::[0-5][0-9])?)?)[^\d\n]{1,15}($pxPat)")
    $anchoredVwapVal = if ($anchoredVwapMatch.Success) { Parse-BrPoints $anchoredVwapMatch.Groups[2].Value } else { 0.0 }
    $anchoredVwapAnchor = if ($anchoredVwapMatch.Success) { $anchoredVwapMatch.Groups[1].Value.Trim() } else { "" }

    $vwapSessionMatch = [regex]::Match($legendText, "(?m)VWAP\s*S\b[^\d\n]{0,15}($pxPat)")
    $vwapSessionVal = if ($vwapSessionMatch.Success) { Parse-BrPoints $vwapSessionMatch.Groups[1].Value } else { 0.0 }

    $sampleVwapArr = @()
    $sampleLine = (($legBwLines + $legRawLines) | Where-Object { $_ -match "(?i)Samp[1lI]eVWAP" } | Select-Object -First 1)
    if ($sampleLine) {
        foreach ($sm in ([regex]::Matches($sampleLine, "($pxPat)"))) {
            $sampleVwapArr += (Parse-BrPoints $sm.Groups[1].Value)
        }
    }

    $vwapVal = if ($vwapDailyVal -gt 0) { $vwapDailyVal } elseif ($anchoredVwapVal -gt 0) { $anchoredVwapVal } elseif ($vwapSessionVal -gt 0) { $vwapSessionVal } else { 0.0 }

    $vwapBandsArr = @()
    $vwapBandLine = (($legBwLines + $legRawLines) | Where-Object { $_ -match "(?i)vw.p\s*b.nd|^-?Band\b" } | Select-Object -First 1)
    if ($vwapBandLine) {
        foreach ($vm in ([regex]::Matches($vwapBandLine, "($pxPat)"))) {
            $vwapBandsArr += (Parse-BrPoints $vm.Groups[1].Value)
        }
    }

    $ema9Val = 0.0; $ema21Val = 0.0; $ema200Val = 0.0
    $ema9Match = [regex]::Match($legendText, "(?im)M.{1,3}dia\s+M.{1,3}ve[li1]\s*(?:A\s*)?[\[\(1I]9[\]1Il\)]\s*($pxPat)")
    if ($ema9Match.Success) { $ema9Val = Parse-BrPoints $ema9Match.Groups[1].Value }
    $ema21Match = [regex]::Match($legendText, "(?im)M.{1,3}dia\s+M.{1,3}ve[li1]\s*(?:A\s*)?[\[\(1I]21[\]1Il\)]\s*([0-9]\.[0-9]{3},[0-9]{1,2}|[12][0-9]{2}\.[0-9]{3}|[0-9]{2}\.[0-9]{3}|[0-9]{4},[0-9]{1,2})")
    if ($ema21Match.Success) { $ema21Val = Parse-BrPoints $ema21Match.Groups[1].Value }
    $ema200Match = [regex]::Match($legendText, "(?im)M.{1,3}dia\s*M.{1,3}ve[li1][^\n]{0,12}[\[\(1I]?200[\]1Il\|)]?\s+([0-9]\.[0-9]{3},[0-9]{1,2}|[12]?[0-9]{2}\.[0-9]{3}|[0-9]{4},[0-9]{1,2})")
    if ($ema200Match.Success) { $ema200Val = Parse-BrPoints $ema200Match.Groups[1].Value }

    $atrUpper = 0.0; $atrLower = 0.0; $stopAtrVal = 0.0
    $frassonMatch = [regex]::Match($legendText, "(?im)(?:[FE]rasson\s*)?(?:AT\s*R|ATR)[^\d\n]{0,12}($pxPat)\s+($pxPat)")
    if ($frassonMatch.Success) {
        $v1 = Parse-BrPoints $frassonMatch.Groups[1].Value
        $v2 = Parse-BrPoints $frassonMatch.Groups[2].Value
        $atrUpper = [Math]::Max($v1, $v2)
        $atrLower = [Math]::Min($v1, $v2)
    }
    $stopAtrMatch = [regex]::Match($legendText, "(?im)Stop\s+ATR[^\r\n]{0,25}($pxPat)")
    if ($stopAtrMatch.Success) {
        $stopAtrVal = Parse-BrPoints $stopAtrMatch.Groups[1].Value
    }

    $adxVal = $null; $diPlusVal = $null; $diMinusVal = $null
    $adxMatch = [regex]::Match($legendText, "(?im)\bADX\s*[\[\(1I]?\d+[,\.]\d+[\]1Il\)]?\s+([0-9]{1,2}[,\.][0-9]{1,2})")
    if ($adxMatch.Success) { $adxVal = [double]($adxMatch.Groups[1].Value -replace ',', '.') }
    $diMatch = [regex]::Match($legendText, "(?im)DI\+\s*/\s*DI[-\.]\s*[\[\(1I]?\d+[\]1Il\)]?\s+([0-9]{1,2}[,\.][0-9]{1,2})\s+([0-9]{1,2}[,\.][0-9]{1,2})")
    if ($diMatch.Success) {
        $diPlusVal = [double]($diMatch.Groups[1].Value -replace ',', '.')
        $diMinusVal = [double]($diMatch.Groups[2].Value -replace ',', '.')
    }

    # TR - Pontos de Decisao (extracao geometrica na mesma linha Y, ordem ProfitPro: Abertura, Maxima, Minima, Fechamento, Ajuste)
    $dpObj = @{ available = $false; priorOpen = 0.0; priorHigh = 0.0; priorLow = 0.0; priorClose = 0.0; priorSettlement = 0.0 }
    $dpVals = @()
    if ($legBwWords -and $legBwWords.Count -gt 0) {
        $dpAnchor = $legBwWords | Where-Object { $_.text -match "(?i)^Pont" } | Select-Object -First 1
        if ($dpAnchor) {
            $dpRowWords = $legBwWords | Where-Object { [Math]::Abs($_.y - $dpAnchor.y) -le 18 -and $_.x -gt $dpAnchor.x } | Sort-Object x
            $dpRowStr = (($dpRowWords | ForEach-Object { $_.text }) -join " ") -replace "([0-9])\s*[:;]\s*([0-9]{3})", '$1.$2'
            foreach ($m in [regex]::Matches($dpRowStr, $pxPat)) {
                $v = Parse-BrPoints $m.Value
                if ($v -gt 0) { $dpVals += $v }
            }
        }
    }
    if ($dpVals.Count -ge 5) {
        $dpObj = @{
            available = $true
            priorOpen = $dpVals[0]
            priorHigh = [Math]::Max($dpVals[1], $dpVals[2])
            priorLow = [Math]::Min($dpVals[1], $dpVals[2])
            priorClose = $dpVals[3]
            priorSettlement = $dpVals[4]
        }
    } elseif ($dpVals.Count -ge 3) {
        $sortedDp = @($dpVals | Sort-Object)
        $dpObj = @{
            available = $true
            priorOpen = $dpVals[0]
            priorHigh = $sortedDp[$sortedDp.Count - 1]
            priorLow = $sortedDp[0]
            priorClose = if ($dpVals.Count -ge 4) { $dpVals[3] } else { $dpVals[0] }
            priorSettlement = if ($dpVals.Count -ge 4) { $dpVals[$dpVals.Count - 1] } else { 0.0 }
        }
    }

    $trBuyMatch   = [regex]::Match($legendText, "(?is)Agress.{1,5}\s*-?\s*C[o0i]mp\w*[^\d\n]{0,15}([0-9\.]+[\.,][0-9]{2})")
    $trSaldoMatch = [regex]::Match($legendText, "(?is)Agress.{1,5}\s*-?\s*:?Sald\w*[^\d-\n]{0,15}(-?[0-9\.]+[\.,][0-9oO]{2})")
    $trSellMatch  = [regex]::Match($legendText, "(?is)Agress.{1,5}\s*-?\s*Vend\w*[^\d\n]{0,15}([0-9\.]+[\.,][0-9]{2})")
    $trBuyVol     = if ($trBuyMatch.Success)   { Parse-FinVol ($trBuyMatch.Groups[1].Value -replace '[oO]', '0') } else { 0.0 }
    $trDeltaSaldo = if ($trSaldoMatch.Success) { Parse-FinVol ($trSaldoMatch.Groups[1].Value -replace '[oO]', '0') } else { 0.0 }
    $trSellVol    = if ($trSellMatch.Success)  { Parse-FinVol ($trSellMatch.Groups[1].Value -replace '[oO]', '0') } else { 0.0 }
    if ($trBuyVol -gt 0 -and $trDeltaSaldo -ne 0 -and $trSellVol -eq 0) { $trSellVol = [Math]::Max(0.0, $trBuyVol - $trDeltaSaldo) }
    elseif ($trSellVol -gt 0 -and $trDeltaSaldo -ne 0 -and $trBuyVol -eq 0) { $trBuyVol = [Math]::Max(0.0, $trSellVol + $trDeltaSaldo) }
    elseif ($trBuyVol -gt 0 -and $trSellVol -gt 0 -and $trDeltaSaldo -eq 0) { $trDeltaSaldo = $trBuyVol - $trSellVol }

    $deltaMatch   = [regex]::Match($legendText, "(?im)Cumulative\s+Delta[^\d-\n]{0,12}(-?[0-9\.]+[\.,][0-9]{2})")
    $volFinMatch  = [regex]::Match($legendText, "(?im)V[o0d]lume\s+Financeiro[^\d\n]{0,12}([0-9\.]+[\.,\s][0-9]{2})")
    $stochMatch   = [regex]::Match($legendText, "(?im)Estoc.{1,2}stico[^\d\n]{0,12}([0-9oO]+[\.,]\s*[0-9]{2}|0[0-9]{2})")
    $rsiPureMatch = [regex]::Match($legendText, "(?im)(?:IFR|RSI)(?!\s*\(RSI\)\s*Estoc)[^\d\n]{0,15}([0-9]{1,3},[0-9]{1,2})")
    $raviMatch    = [regex]::Match($legendText, "(?im)Ravi[^\n]*\s+(-?[0-9]+,[0-9]+)")

    $deltaNumeric = if ($deltaMatch.Success) { Parse-FinVol $deltaMatch.Groups[1].Value } elseif ($trDeltaSaldo -ne 0) { $trDeltaSaldo } else { 0.0 }
    $volFinNumeric = if ($volFinMatch.Success) { Parse-FinVol $volFinMatch.Groups[1].Value } else { 0.0 }
    $stochRsiVal = -1.0
    if ($stochMatch.Success) {
        $rawSt = ($stochMatch.Groups[1].Value -replace '[oO]', '0') -replace '\s+', ''
        if ($rawSt -match '^0([0-9]{2})$') { $stochRsiVal = [double]("0." + $Matches[1]) }
        else { $stochRsiVal = [double]($rawSt -replace ',', '.') }
    }
    $rsiVal = if ($rsiPureMatch.Success) { [double]($rsiPureMatch.Groups[1].Value -replace ',', '.') } elseif ($stochRsiVal -ge 0) { [Math]::Round($stochRsiVal * 100.0, 1) } else { 0.0 }

    # 4. Volume at Price (TVolumeAtPriceForm)
    $vapLevels = @()
    $vapPoc = 0.0; $vapVah = 0.0; $vapVal = 0.0
    if ($vapLines.Count -gt 0) {
        foreach ($vl in $vapLines) {
            $mv = [regex]::Match($vl, "([0-9]{2,3}\.[0-9]{3}|[0-9]{4},[0-9]{1,2})\s+([0-9]+(?:,[0-9]+)?)\s*(k|M)?")
            if ($mv.Success) {
                $p = Parse-BrPoints $mv.Groups[1].Value
                $qNum = [double]($mv.Groups[2].Value -replace ',', '.')
                $mult = if ($mv.Groups[3].Value -eq 'M') { 1000000.0 } elseif ($mv.Groups[3].Value -eq 'k') { 1000.0 } else { 1.0 }
                if ($p -gt 0 -and $qNum -gt 0) { $vapLevels += @{ price = $p; vol = ($qNum * $mult) } }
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

    # 5. Times & Trades (TTimesTradesForm -> corretoras na aba ativa + limitacao honesta de abas inativas)
    $brokers = @()
    if ($ttText.Length -gt 0) {
        $knownBrokers = "XP|UBS|Ideal|Safra|BTG|BGC Liquidez|CM Capital|Genial|Morgan|Goldman|Merrill|JP Morgan|Ita.|Bradesco|Santander|Terra|Toro|Clear|Rico|Nova Futura|Modal|Guide|Tullett|Necton|Warren|C6|Inter|Orama|Agora"
        $bmList = [regex]::Matches($ttText, "(?im)\b($knownBrokers)\b[^\d\n]{0,12}([0-9]+,[0-9]{1,2})\s+([0-9\.]+)\s+[^\d-\n]{0,6}(-?[0-9\.]+)\s+([0-9]{2,3}\.[0-9]{3})")
        foreach ($bm in $bmList) {
            $brokers += @{
                broker = $bm.Groups[1].Value.Trim()
                pct = [double]($bm.Groups[2].Value -replace ',', '.')
                finVol = ($bm.Groups[3].Value -replace '\.', '')
                qtyBalance = [double]($bm.Groups[4].Value -replace '\.', '')
                avgPrice = Parse-BrPoints $bm.Groups[5].Value
            }
        }
        if ($brokers.Count -eq 0) {
            $seenBrokers = @{}
            foreach ($bnm in ([regex]::Matches($ttText, "(?im)\b($knownBrokers)\b"))) {
                $bName = $bnm.Groups[1].Value.Trim()
                if (-not $seenBrokers.ContainsKey($bName)) {
                    $seenBrokers[$bName] = $true
                    $brokers += @{ broker = $bName; pct = 0.0; finVol = "0"; qtyBalance = 0.0; avgPrice = 0.0 }
                }
            }
        }
    }
    $ttActiveTab = if ($ttText -match "Evolu..o no Tempo|Saldo") { "Saldo" } elseif ($ttText -match "Compradores") { "Compradores" } elseif ($ttText -match "Vendedores") { "Vendedores" } elseif ($ttText -match "Ordem Original") { "Ordem Original" } else { "Desconhecida" }
    $ubsRow = $brokers | Where-Object { $_.broker -match "(?i)^UBS$" } | Select-Object -First 1
    $ubsDir = if ($null -ne $ubsRow -and $ubsRow.qtyBalance -gt 0) { "BUY" } elseif ($null -ne $ubsRow -and $ubsRow.qtyBalance -lt 0) { "SELL" } else { "NEUTRAL" }
    $ubsFlowObj = @{
        direction = $ubsDir
        qtyBalance = if ($null -ne $ubsRow) { $ubsRow.qtyBalance } else { 0.0 }
        pct = if ($null -ne $ubsRow) { $ubsRow.pct } else { 0.0 }
    }

    # 6. PowerMeters (Todos os Medidores de Agressao e Pressao inferiores)
    $pmLeftText = ($pmLeftLines -join " ").Trim()
    $pmRightText = ($pmRightLines -join "`n").Trim()
    $pmText = ($pmLines -join " ").Trim()
    $pmVals = @()
    foreach ($pmm in ([regex]::Matches(($pmLeftText + " " + ($pmRightLines -join " ")), "([0-9]+(?:,[0-9]+)?)\s*(k|M)\b"))) {
        $v = [double]($pmm.Groups[1].Value -replace ',', '.')
        if ($pmm.Groups[2].Value -eq 'M') { $v *= 1000000 }
        elseif ($pmm.Groups[2].Value -eq 'k') { $v *= 1000 }
        $pmVals += $v
    }

    $extractPowerNums = {
        param([string]$txt)
        $cleanTxt = ($txt -replace '(?<=[0-9])e(?=[0-9]{2})', ',')
        $nums = @()
        foreach ($m in ([regex]::Matches($cleanTxt, "\(\s*([0-9]{1,4}(?:,[0-9]{2,3})?)\s*([kKmM]?)\s*[\)\s]?"))) {
            $numPart = $m.Groups[1].Value
            $unitPart = $m.Groups[2].Value
            $inferredK = $false
            if ($numPart -match '^([0-9]+,[0-9]{2})0$' -and $unitPart -eq '') {
                $numPart = $Matches[1]
                $inferredK = $true
            }
            $vv = 0.0
            [double]::TryParse(($numPart -replace ',', '.'), [System.Globalization.NumberStyles]::Any, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$vv) | Out-Null
            if ($unitPart -eq 'M' -or $unitPart -eq 'm') { $vv *= 1000000 }
            elseif ($unitPart -eq 'k' -or $unitPart -eq 'K' -or $inferredK) { $vv *= 1000 }
            if ($vv -gt 0) { $nums += [Math]::Round($vv, 2) }
        }
        return ,$nums
    }

    $allPmLines = @($pmLeftLines) + @($pmRightLines) + @($pmLines)
    $leftColors = @($mdiInfo["leftBarColors"])
    $leftBuyVol = 0.0
    $leftSellVol = 0.0
    $leftBars = @()
    $rightMeters = @()
    $aggRow = $null
    $pressRow = $null
    $li = 0
    foreach ($pLine in $allPmLines) {
        $rmPct = [regex]::Match($pLine, "([0-9]{1,2})\s*%[^\d%]*([0-9]{1,2})\s*%")
        $rmSingle = if (-not $rmPct.Success -and ($pLine -match "(?i)Agress|Quant|Ofert")) { [regex]::Match($pLine, "([0-9]{1,2})\s*%") } else { $null }
        if ($rmPct.Success -or ($null -ne $rmSingle -and $rmSingle.Success)) {
            $rNums = & $extractPowerNums $pLine
            $bv = if ($rNums.Count -ge 2) { $rNums[0] } elseif ($rNums.Count -eq 1) { $rNums[0] } else { 0.0 }
            $sv = if ($rNums.Count -ge 2) { $rNums[$rNums.Count - 1] } else { 0.0 }
            $bp = if ($rmPct.Success) { [double]$rmPct.Groups[1].Value } else { [double]$rmSingle.Groups[1].Value }
            $sp = if ($rmPct.Success) { [double]$rmPct.Groups[2].Value } else { [Math]::Round(100.0 - $bp, 1) }
            if ($bp -ge 1 -and $bp -le 99 -and [Math]::Abs(($bp + $sp) - 100.0) -le 3.0) {
                $mObj = @{
                    line = $pLine
                    buyVol = $bv
                    buyPct = $bp
                    sellPct = $sp
                    sellVol = $sv
                }
                $rightMeters += $mObj
                if ($pLine -match "(?i)Agress") { $aggRow = $mObj }
                elseif ($pLine -match "(?i)Quant|Ofert" -and $null -eq $pressRow) { $pressRow = $mObj }
            }
        } elseif ($pLine -match "(?i)Ac.mulo|Saldo|Di.rio") {
            $lNums = & $extractPowerNums $pLine
            if ($lNums.Count -ge 1) {
                $mag = $lNums[0]
                $sideColor = if ($li -lt $leftColors.Count) { [string]$leftColors[$li] } else { if ($pLine -match "Di.rio") { "SELL" } else { "BUY" } }
                $leftBars += @{ line = $pLine; magnitude = $mag; side = $sideColor; isDaily = [bool]($pLine -match "Di.rio") }
                if ($sideColor -eq "BUY") { $leftBuyVol += $mag }
                elseif ($sideColor -eq "SELL") { $leftSellVol += $mag }
                elseif ($li -eq 0) { $leftBuyVol = $mag }
                else { $leftSellVol = $mag }
                $li++
            }
        }
    }
    $leftTotal = $leftBuyVol + $leftSellVol
    $leftBuyPct = if ($leftTotal -gt 0) { [Math]::Round(($leftBuyVol / $leftTotal) * 100.0, 1) } else { 0.0 }
    $leftSellPct = if ($leftTotal -gt 0) { [Math]::Round(100.0 - $leftBuyPct, 1) } else { 0.0 }

    if ($domBuyPct -eq 0 -and $null -ne $aggRow -and $aggRow.buyPct -gt 0) {
        $domBuyPct = $aggRow.buyPct
        $domSellPct = $aggRow.sellPct
        if ($aggRow.buyVol -gt 0) { $domSessionBuyContracts = $aggRow.buyVol }
        if ($aggRow.sellVol -gt 0) { $domSessionSellContracts = $aggRow.sellVol }
    }

    # Só usa a linha real "Agressor" para aggressionBuyPct (nunca mistura Quantidade/Ofertas!)
    $aggBuyPct = if ($null -ne $aggRow -and $aggRow.buyPct -gt 0) { $aggRow.buyPct } else { 0.0 }
    $aggSellPct = if ($null -ne $aggRow -and $aggRow.sellPct -gt 0) { $aggRow.sellPct } else { 0.0 }
    $pressBuyPct = if ($null -ne $pressRow -and $pressRow.buyPct -gt 0) { $pressRow.buyPct } elseif ($rightMeters.Count -ge 2) { $rightMeters[0].buyPct } elseif ($rightMeters.Count -ge 1) { $rightMeters[0].buyPct } else { $aggBuyPct }
    $pressSellPct = if ($pressBuyPct -gt 0) { [Math]::Round(100.0 - $pressBuyPct, 1) } else { $aggSellPct }

    $powerMetersObj = @{
        available = ($leftTotal -gt 0 -or $rightMeters.Count -gt 0)
        count = [int]$mdiInfo["powerMetersCount"]
        leftMeter = @{
            buyVol = $leftBuyVol
            sellVol = $leftSellVol
            buyPct = $leftBuyPct
            sellPct = $leftSellPct
            bars = $leftBars
        }
        rightMeters = $rightMeters
        aggressionBuyPct = $aggBuyPct
        aggressionSellPct = $aggSellPct
        pressureBuyPct = $pressBuyPct
        pressureSellPct = $pressSellPct
    }

    # Medidores de Agressao/Pressao do ativo par (WDO quando operando WIN) para correlacao inversa sem trocar grafico
    $peerAllLines = @($pmPeer0Lines) + @($pmPeer1Lines)
    $peerColors = @($mdiInfo["peerBarColors"])
    $pLeftBuy = 0.0; $pLeftSell = 0.0; $pLi = 0
    $pRightMeters = @(); $pAggRow = $null; $pPressRow = $null
    foreach ($pLine in $peerAllLines) {
        $rmPct = [regex]::Match($pLine, "([0-9]{1,2})\s*%[^\d%]*([0-9]{1,2})\s*%")
        $rmSingle = if (-not $rmPct.Success -and ($pLine -match "(?i)Agress|Quant|Ofert")) { [regex]::Match($pLine, "([0-9]{1,2})\s*%") } else { $null }
        if ($rmPct.Success -or ($null -ne $rmSingle -and $rmSingle.Success)) {
            $bp = if ($rmPct.Success) { [double]$rmPct.Groups[1].Value } else { [double]$rmSingle.Groups[1].Value }
            $sp = if ($rmPct.Success) { [double]$rmPct.Groups[2].Value } else { [Math]::Round(100.0 - $bp, 1) }
            $mObj = @{ line = $pLine; buyPct = $bp; sellPct = $sp }
            $pRightMeters += $mObj
            if ($pLine -match "(?i)Agress") { $pAggRow = $mObj }
            elseif ($pLine -match "(?i)Quant|Ofert" -and $null -eq $pPressRow) { $pPressRow = $mObj }
        } elseif ($pLine -match "(?i)Ac.mulo|Saldo|Di.rio") {
            $lNums = & $extractPowerNums $pLine
            if ($lNums.Count -ge 1) {
                $mag = $lNums[0]
                $sideColor = if ($pLi -lt $peerColors.Count) { [string]$peerColors[$pLi] } else { if ($pLine -match "Di.rio") { "SELL" } else { "BUY" } }
                if ($sideColor -eq "BUY") { $pLeftBuy += $mag }
                elseif ($sideColor -eq "SELL") { $pLeftSell += $mag }
                elseif ($pLi -eq 0) { $pLeftBuy = $mag }
                else { $pLeftSell = $mag }
                $pLi++
            }
        }
    }
    $pLeftTot = $pLeftBuy + $pLeftSell
    $pLeftBuyPct = if ($pLeftTot -gt 0) { [Math]::Round(($pLeftBuy / $pLeftTot) * 100.0, 1) } else { 0.0 }
    $pLeftSellPct = if ($pLeftTot -gt 0) { [Math]::Round(100.0 - $pLeftBuyPct, 1) } else { 0.0 }
    $pAggBuy = if ($null -ne $pAggRow -and $pAggRow.buyPct -gt 0) { $pAggRow.buyPct } elseif ($pRightMeters.Count -ge 1) { $pRightMeters[0].buyPct } elseif ($pLeftTot -gt 0) { $pLeftBuyPct } else { 0.0 }
    $pAggSell = if ($null -ne $pAggRow -and $pAggRow.sellPct -gt 0) { $pAggRow.sellPct } elseif ($pRightMeters.Count -ge 1) { $pRightMeters[0].sellPct } elseif ($pLeftTot -gt 0) { $pLeftSellPct } else { 0.0 }
    $pPressBuy = if ($null -ne $pPressRow -and $pPressRow.buyPct -gt 0) { $pPressRow.buyPct } elseif ($pRightMeters.Count -ge 1) { $pRightMeters[0].buyPct } else { $pAggBuy }
    $pPressSell = if ($pPressBuy -gt 0) { [Math]::Round(100.0 - $pPressBuy, 1) } else { $pAggSell }
    $peerPowerMetersObj = @{
        available = ($pLeftTot -gt 0 -or $pRightMeters.Count -gt 0)
        count = [int]$mdiInfo["peerPowerCount"]
        aggressionBuyPct = $pAggBuy
        aggressionSellPct = $pAggSell
        pressureBuyPct = $pPressBuy
        pressureSellPct = $pPressSell
    }

    $domTotalDepthAll = $totalBidDepth + $totalAskDepth
    $bookImbalancePct = if ($domTotalDepthAll -gt 0) { [Math]::Round(($totalBidDepth / $domTotalDepthAll) * 100.0, 1) } else { 50.0 }
    $superDomSummaryObj = @{
        available = ($domBids.Count -gt 0 -and $domAsks.Count -gt 0)
        bidDepthTotal = $totalBidDepth
        askDepthTotal = $totalAskDepth
        bookImbalancePct = $bookImbalancePct
        spreadPts = $spreadPts
        sessionBuyAggressionPct = $domBuyPct
        sessionSellAggressionPct = $domSellPct
        domLastPrice = $domLastPrice
    }

    # 7. Boleta direita completa (Fase 6: Conta, Qtd, Preco, Stop Of., Posicao, PnL)
    $openPosDetected = $false
    $openPosSide = $null
    $openPosQty = 0
    $configuredQty = 1
    $boletaOrderPrice = 0.0
    $stopOffsetPts = 0.0
    $targetOffsetPts = 0.0
    $hasStopProtection = $false
    $dayPnlText = ""
    $openPnlText = ""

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
                } elseif ($lineStr -match "(?i)Pre.o\s+([0-9]{2,3}\.[0-9]{3}|[0-9]{4},[0-9]{1,2})") {
                    $boletaOrderPrice = Parse-BrPoints $Matches[1]
                } elseif ($lineStr -match "(?i)\bQtd\s+([1-9][0-9]{0,2})\b") {
                    $configuredQty = [int]$Matches[1]
                }
            } else {
                if ($lineStr -match "\bQtd\s+([1-9][0-9]?)\s*([CV])?\b") {
                    $openPosDetected = $true
                    $openPosQty = [int]$Matches[1]
                    if ($Matches[2]) { $openPosSide = if ($Matches[2] -eq 'C') { 'BUY' } else { 'SELL' } }
                } elseif ($lineStr -match "\b([1-9][0-9]?)\s*([CV])\b") {
                    $openPosDetected = $true
                    if ($openPosQty -eq 0) { $openPosQty = [int]$Matches[1] }
                    if (-not $openPosSide) { $openPosSide = if ($Matches[2] -eq 'C') { 'BUY' } else { 'SELL' } }
                } elseif ($lineStr -match "Res\.\s*Aberto\s+(-?(?:R\$\s*)?[0-9\.]+,[0-9]{2})") {
                    $openPnlText = $Matches[1].Trim()
                    $openPnlDigits = ($openPnlText -replace '[^0-9,]', '')
                    if ($openPnlDigits -ne '0,00' -and $openPnlDigits -ne '') {
                        $openPosDetected = $true
                        if ($openPosQty -eq 0) { $openPosQty = $configuredQty }
                    }
                } elseif ($lineStr -match "Res\.\s*do\s*Dia\s+(-?(?:R\$\s*)?[0-9\.]+,[0-9]{2})") {
                    $dayPnlText = $Matches[1].Trim()
                } elseif ($lineStr -match "M.{1,2}dio\s+(?:R\$\s*)?([1-9][0-9]{1,2}\.[0-9]{3},[0-9]{2})") {
                    $openPosDetected = $true
                    if ($openPosQty -eq 0) { $openPosQty = $configuredQty }
                }
            }
        }
    }

    if (-not $openPosDetected) {
        if ($boletaText -match "(?is)Resultado.*\b([1-9][0-9]?)\s*([CV])\b") {
            $openPosDetected = $true
            $openPosQty = [int]$Matches[1]
            $openPosSide = if ($Matches[2] -eq 'C') { 'BUY' } else { 'SELL' }
        } elseif ($rawText -match "(?i)\b(Comprado|Vendido)\s*([1-9][0-9]?)?\b") {
            $openPosDetected = $true
            if ($Matches[2]) { $openPosQty = [int]$Matches[2] } else { $openPosQty = $configuredQty }
            if (-not $openPosSide) { $openPosSide = if ($Matches[1] -match "(?i)Comprado") { 'BUY' } else { 'SELL' } }
        } elseif ($rawText -match "(?i)\b(?:Compra|Venda|[CV])\s+Stop\s+[1-9][0-9]?\b") {
            $openPosDetected = $true
            if ($openPosQty -eq 0) { $openPosQty = $configuredQty }
        } elseif ($rawText -match "(?i)(?:Sim\.?|103042061|\|)\s*([CV])\s+([1-9][0-9]?)\b") {
            $openPosDetected = $true
            $openPosQty = [int]$Matches[2]
            if (-not $openPosSide) { $openPosSide = if ($Matches[1] -match "(?i)C") { 'BUY' } else { 'SELL' } }
        }
    }
    $boletaFlatConfirmed = (-not $openPosDetected) -and [bool]($boletaText -match "Resultado") -and [bool]($openPnlText -match "^-?(?:R\$\s*)?0,00$")

    if (-not $hasStopProtection -and ($boletaText -match "(?is)Stop\s*[0o]f\.?[^\d]{0,18}([1-9][0-9]{1,3})\b")) {
        $stopOffsetPts = [double]$Matches[1]
        $hasStopProtection = $true
    }

    $sw.Stop()

    $resObj = @{
        success = $true
        capturedAt = (Get-Date).ToString("o")
        latencyMs = $sw.ElapsedMilliseconds
        workerMode = "PERSISTENT_MULTI_MDI"
        process = @{
            pid = $mdiInfo["pid"]
            title = $mdiInfo["title"]
            className = $mdiInfo["className"]
            windowHandle = $mdiInfo["hwnd"]
            width = $mdiInfo["width"]
            height = $mdiInfo["height"]
        }
        mdiWindows = $mdiInfo["mdiWindows"]
        priceValidation = @{
            valid = $priceValid
            status = $priceStatus
            candleClose = $closeVal
            domLastPrice = $domLastPrice
            divergencePts = $priceDivergencePts
            maxAllowedPts = $maxPriceDivergence
            origin = $priceOrigin
            quality = if ($priceValid) { "VALIDADO_CRUZADO" } else { "REJEITADO_INCONSISTENTE" }
        }
        platformState = @{
            asset = $asset
            chartTitle = $chartTitle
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
            boletaOrderPrice = $boletaOrderPrice
            hasOpenPosition = $openPosDetected
            boletaFlatConfirmed = $boletaFlatConfirmed
            openPositionSide = $openPosSide
            openPositionQty = $openPosQty
            hasStopProtection = $hasStopProtection
            stopOffsetPts = $stopOffsetPts
            targetOffsetPts = $targetOffsetPts
            openPnlText = $openPnlText
            dayPnlText = $dayPnlText
        }
        marketData = @{
            candle = $candle
            vwap = $vwapVal
            vwapDaily = $vwapDailyVal
            anchoredVwap = $anchoredVwapVal
            anchoredVwapOrigin = $anchoredVwapAnchor
            vwapSession = $vwapSessionVal
            sampleVwap = $sampleVwapArr
            vwapBands = $vwapBandsArr
            ema9 = $ema9Val
            ema21 = $ema21Val
            ema200 = $ema200Val
            atrUpper = $atrUpper
            atrLower = $atrLower
            stopAtrLevel = $stopAtrVal
            adx = $adxVal
            diPlus = $diPlusVal
            diMinus = $diMinusVal
            decisionPoints = $dpObj
            poc = $vapPoc
            vah = $vapVah
            val = $vapVal
            vapLevelsCount = $vapLevels.Count
            tpoProfileStatus = "APENAS_GRAFICO_SEM_TABELA_NUMERICA"
            rsi = $rsiVal
            stochRsi = $stochRsiVal
            ravi = if ($raviMatch.Success) { [double]($raviMatch.Groups[1].Value -replace ',', '.') } else { 0.0 }
            cumulativeDelta = if ($deltaMatch.Success) { $deltaMatch.Groups[1].Value } elseif ($trSaldoMatch.Success) { $trSaldoMatch.Groups[1].Value } else { "" }
            cumulativeDeltaNumeric = $deltaNumeric
            financialVolume = $volFinNumeric
            candleBuyAggression = $trBuyVol
            candleSellAggression = $trSellVol
            candleDeltaSaldo = $trDeltaSaldo
            powerMeterValues = $pmVals
            powerMeters = $powerMetersObj
            peerPowerMeters = $peerPowerMetersObj
            powerMeterPixel = if ($mdiInfo.ContainsKey("powerMeterPixel")) { $mdiInfo["powerMeterPixel"] } else { @{ available = $false } }
            peerPowerMeterPixel = if ($mdiInfo.ContainsKey("peerPowerMeterPixel")) { $mdiInfo["peerPowerMeterPixel"] } else { @{ available = $false } }
            bookMapFlow = if ($mdiInfo.ContainsKey("bookMapFlow")) { $mdiInfo["bookMapFlow"] } else { @{ available = $false; direction = "NEUTRAL"; directionalScore = 0 } }
            superDomSummary = $superDomSummaryObj
            orderFlow = @{
                domAvailable = ($domBids.Count -gt 0 -and $domAsks.Count -gt 0)
                domL1Readable = $domL1Readable
                domL1Reason = $domL1Reason
                bestBid = $bestBid
                bestAsk = $bestAsk
                spreadPts = $spreadPts
                totalBidDepth = $totalBidDepth
                totalAskDepth = $totalAskDepth
                domClock = $domClock
                domLastPrice = $domLastPrice
                sessionTradesCount = $domTradesCount
                sessionBuyAggressionContracts = $domSessionBuyContracts
                sessionSellAggressionContracts = $domSessionSellContracts
                sessionBuyAggressionPct = $domBuyPct
                sessionSellAggressionPct = $domSellPct
                bids = $domBids
                asks = $domAsks
                bookMapAvailable = [bool]($mdiInfo["mdiWindows"]["TBookMapForm"])
                timesAndTradesVisible = [bool]($mdiInfo["mdiWindows"]["TTimesTradesForm"])
                timesAndTradesRows = @()
                timesAndTradesTabs = @{
                    activeTab = $ttActiveTab
                    brokersExtracted = $brokers
                    ubsFlow = $ubsFlowObj
                    inactiveTabsUnavailable = @("Negocios", "Ordem Original", "Compradores", "Vendedores", "Total", "Saldo")
                    programmaticSourceRequired = "ProfitDLL64.dll (SetTradeCallback)"
                }
            }
        }
        rawLinesCount = $lines.Count
        rawText = if ($rawText.Length -gt 12000) { $rawText.Substring(0, 12000) } else { $rawText }
        connectChatText = $connectChatText
        candleColorSignal = $mdiInfo["candleColorSignal"]
    }

    return ($resObj | ConvertTo-Json -Depth 6 -Compress)
}

if ($SingleShot) {
    Write-Output (Invoke-SingleCaptureCycle $TargetAsset)
    exit 0
}

Write-Output '{"ready":true}'
while ($true) {
    $cmd = [Console]::In.ReadLine()
    if ($null -eq $cmd) { break }
    $trim = $cmd.Trim().ToUpperInvariant()
    if ($trim -eq "QUIT" -or $trim -eq "EXIT") { break }
    if ($trim -match "^CAPTURE\s+(WIN|WDO)$") {
        Write-Output (Invoke-SingleCaptureCycle $Matches[1])
    } elseif ($trim -eq "CAPTURE" -or $trim -eq "") {
        Write-Output (Invoke-SingleCaptureCycle $TargetAsset)
    }
}
