param(
    [string]$Action = "scan",
    [string]$Target = "chart",
    [string]$Asset = "WIN",
    [int]$X = 0,
    [int]$Y = 0,
    [string]$OutputFile = ""
)

Add-Type -ReferencedAssemblies "System.Drawing" @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Threading;

public class Win32Worker {
    public delegate bool EnumDesktopWindowsProc(IntPtr hWnd, IntPtr lParam);
    public delegate bool EnumChildProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);
    [DllImport("user32.dll")] public static extern bool SetThreadDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern bool EnumDesktopWindows(IntPtr hDesktop, EnumDesktopWindowsProc lpfn, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr hWndParent, EnumChildProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
    [DllImport("user32.dll", CharSet = CharSet.Auto)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
    [DllImport("user32.dll", CharSet = CharSet.Auto)] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr hWnd, bool fAltTab);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);
    [DllImport("user32.dll")] public static extern bool SetPhysicalCursorPos(int X, int Y);
    [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);
    [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
    private const uint WM_MDIACTIVATE = 0x0222;

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    public const byte VK_MENU = 0x12; // ALT
    public const byte VK_C    = 0x43; // C
    public const byte VK_V    = 0x56; // V
    public const byte VK_Z    = 0x5A; // Z
    public const uint KEYEVENTF_KEYUP = 0x0002;
    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP   = 0x0004;

    public class WindowLayout {
        public long MainHandle { get; set; }
        public long PanelHandle { get; set; }
        public long MdiHandle { get; set; }
        public string Title { get; set; }
        public bool ButtonsLocatedByPixel { get; set; }
        public int MainLeft { get; set; }
        public int MainTop { get; set; }
        public int MainWidth { get; set; }
        public int MainHeight { get; set; }
        public int PanelLeft { get; set; }
        public int PanelTop { get; set; }
        public int PanelWidth { get; set; }
        public int PanelHeight { get; set; }
        public int BuyBtnX { get; set; }
        public int BuyBtnY { get; set; }
        public int SellBtnX { get; set; }
        public int SellBtnY { get; set; }
        public int ZerarBtnX { get; set; }
        public int ZerarBtnY { get; set; }
    }

    private static List<int[]> GroupRows(List<int> ys) {
        var bands = new List<int[]>();
        if (ys.Count == 0) return bands;
        ys.Sort();
        int start = ys[0], prev = ys[0];
        for (int i = 1; i < ys.Count; i++) {
            if (ys[i] - prev <= 5) {
                prev = ys[i];
            } else {
                if (prev - start >= 8) bands.Add(new int[] { start, prev });
                start = ys[i];
                prev = ys[i];
            }
        }
        if (prev - start >= 8) bands.Add(new int[] { start, prev });
        return bands;
    }

    // Usa PrintWindow diretamente no TKoTMDIForm (100% imune a janelas de outros apps na frente!)
    public static bool LocateBoletaButtonsViaPrintWindow(IntPtr chartHwnd, RECT chartRect, out int buyX, out int buyY, out int sellX, out int sellY, out int zerarX, out int zerarY) {
        buyX = 0; buyY = 0; sellX = 0; sellY = 0; zerarX = 0; zerarY = 0;
        if (chartHwnd == IntPtr.Zero) return false;
        int cw = chartRect.Right - chartRect.Left;
        int ch = chartRect.Bottom - chartRect.Top;
        if (cw < 350 || ch < 250) return false;

        using (Bitmap fullChart = new Bitmap(cw, ch, PixelFormat.Format32bppArgb)) {
            using (Graphics g = Graphics.FromImage(fullChart)) {
                IntPtr hdc = g.GetHdc();
                PrintWindow(chartHwnd, hdc, 2);
                g.ReleaseHdc(hdc);
            }

            // Verifica se PrintWindow renderizou na escala logica (DPI virtualization dentro do bitmap)
            int actualRightEdge = cw - 1;
            for (int x = cw - 1; x >= (int)(cw * 0.5); x -= 4) {
                Color cTest = fullChart.GetPixel(x, (int)(ch * 0.35));
                if (cTest.R > 8 || cTest.G > 8 || cTest.B > 8) {
                    actualRightEdge = x;
                    break;
                }
            }
            double scaleX = actualRightEdge > 200 ? (double)cw / (double)(actualRightEdge + 1) : 1.0;
            if (scaleX < 1.02 || scaleX > 2.2) scaleX = 1.0;
            double scaleY = scaleX;

            int bmpRight = (int)Math.Round(cw / scaleX);
            int bmpHeight = (int)Math.Round(ch / scaleY);
            int stripW = Math.Min(280, Math.Max(150, (int)(bmpRight * 0.24)));
            int stripStartX = Math.Max(0, bmpRight - stripW);

            var yellowYs = new List<int>();
            var greenYs = new List<int>();
            var redYs = new List<int>();
            long yellowXSum = 0, yellowCnt = 0;
            long greenXSum = 0, greenCnt = 0;
            long redXSum = 0, redCnt = 0;

            for (int y = (int)(bmpHeight * 0.28); y < Math.Min(fullChart.Height - 2, (int)(bmpHeight * 0.90)); y += 2) {
                int yRowHits = 0, gRowHits = 0, rRowHits = 0;
                for (int x = stripStartX + 4; x < Math.Min(fullChart.Width - 2, bmpRight - 4); x += 3) {
                    Color c = fullChart.GetPixel(x, y);
                    if (c.R > 200 && c.G > 135 && c.B < 55) {
                        yRowHits++; yellowXSum += x; yellowCnt++;
                    } else if (c.R < 65 && c.G > 130 && c.B < 110) {
                        gRowHits++; greenXSum += x; greenCnt++;
                    } else if (c.R > 180 && c.G < 68 && c.B < 68) {
                        rRowHits++; redXSum += x; redCnt++;
                    }
                }
                if (yRowHits >= 5) yellowYs.Add(y);
                if (gRowHits >= 5) greenYs.Add(y);
                if (rRowHits >= 8) redYs.Add(y);
            }

            var yBands = GroupRows(yellowYs);
            var gBands = GroupRows(greenYs);
            var rBands = GroupRows(redYs);

            if (yBands.Count >= 2 && yellowCnt > 0) {
                double bxBmp = (double)yellowXSum / yellowCnt;
                double byBmp = (yBands[1][0] + yBands[1][1]) / 2.0;
                buyX = chartRect.Left + (int)Math.Round(bxBmp * scaleX);
                buyY = chartRect.Top + (int)Math.Round(byBmp * scaleY);
            }
            if (gBands.Count >= 2 && greenCnt > 0) {
                double sxBmp = (double)greenXSum / greenCnt;
                double syBmp = (gBands[1][0] + gBands[1][1]) / 2.0;
                sellX = chartRect.Left + (int)Math.Round(sxBmp * scaleX);
                sellY = chartRect.Top + (int)Math.Round(syBmp * scaleY);
            }
            if (rBands.Count >= 1 && redCnt > 0) {
                double zxBmp = (double)redXSum / redCnt;
                double zyBmp = (rBands[0][0] + rBands[0][1]) / 2.0;
                zerarX = chartRect.Left + (int)Math.Round(zxBmp * scaleX);
                zerarY = chartRect.Top + (int)Math.Round(zyBmp * scaleY);
            }

            return (buyX > 0 && sellX > 0);
        }
    }

    public static WindowLayout ScanToro(uint pid) {
        SetProcessDPIAware();
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        WindowLayout layout = new WindowLayout();
        Thread th = new Thread(() => {
            if (hDesk != IntPtr.Zero) SetThreadDesktop(hDesk);
            EnumDesktopWindows(hDesk, (hWnd, lParam) => {
                uint wPid;
                GetWindowThreadProcessId(hWnd, out wPid);
                if ((pid == 0 || wPid == pid) && IsWindowVisible(hWnd)) {
                    StringBuilder title = new StringBuilder(256);
                    GetWindowText(hWnd, title, 256);
                    StringBuilder cls = new StringBuilder(256);
                    GetClassName(hWnd, cls, 256);

                    string sTitle = title.ToString();
                    string sCls = cls.ToString();

                    if (sCls == "TProfitChartForm" || sTitle.Contains("Toro Trader") || sTitle.Contains("Profit")) {
                        layout.MainHandle = hWnd.ToInt64();
                        layout.Title = sTitle;
                        RECT r;
                        GetWindowRect(hWnd, out r);
                        layout.MainLeft = r.Left;
                        layout.MainTop = r.Top;
                        layout.MainWidth = r.Right - r.Left;
                        layout.MainHeight = r.Bottom - r.Top;

                        IntPtr bestChartHwnd = hWnd;
                        RECT bestChartRect = r;
                        long bestArea = 0;

                        EnumChildWindows(hWnd, (hChild, lChildParam) => {
                            if (!IsWindowVisible(hChild)) return true;
                            StringBuilder childCls = new StringBuilder(256);
                            GetClassName(hChild, childCls, 256);
                            string cc = childCls.ToString();

                            if (cc == "TTransparentPanel") {
                                RECT pr;
                                GetWindowRect(hChild, out pr);
                                int pw = pr.Right - pr.Left;
                                int ph = pr.Bottom - pr.Top;
                                if (pw > 150 && ph > 200) {
                                    layout.PanelHandle = hChild.ToInt64();
                                    layout.PanelLeft = pr.Left;
                                    layout.PanelTop = pr.Top;
                                    layout.PanelWidth = pw;
                                    layout.PanelHeight = ph;
                                }
                            } else if (cc == "TKoTMDIForm") {
                                RECT cr;
                                GetWindowRect(hChild, out cr);
                                long a = (long)Math.Max(0, cr.Right - cr.Left) * Math.Max(0, cr.Bottom - cr.Top);
                                if (a > bestArea) {
                                    bestArea = a;
                                    bestChartRect = cr;
                                    bestChartHwnd = hChild;
                                    layout.MdiHandle = hChild.ToInt64();
                                }
                            }
                            return true;
                        }, IntPtr.Zero);

                        int bx, by, sx, sy, zx, zy;
                        if (LocateBoletaButtonsViaPrintWindow(bestChartHwnd, bestChartRect, out bx, out by, out sx, out sy, out zx, out zy)) {
                            layout.ButtonsLocatedByPixel = true;
                            layout.BuyBtnX = bx; layout.BuyBtnY = by;
                            layout.SellBtnX = sx; layout.SellBtnY = sy;
                            layout.ZerarBtnX = zx; layout.ZerarBtnY = zy;
                        } else {
                            layout.ButtonsLocatedByPixel = false;
                            layout.BuyBtnX = bestChartRect.Right - 190;
                            layout.BuyBtnY = bestChartRect.Top + (int)((bestChartRect.Bottom - bestChartRect.Top) * 0.56);
                            layout.SellBtnX = bestChartRect.Right - 65;
                            layout.SellBtnY = layout.BuyBtnY;
                            layout.ZerarBtnX = bestChartRect.Right - 128;
                            layout.ZerarBtnY = bestChartRect.Top + (int)((bestChartRect.Bottom - bestChartRect.Top) * 0.66);
                        }
                    }
                }
                return true;
            }, IntPtr.Zero);
        });
        th.Start();
        th.Join();
        if (hDesk != IntPtr.Zero) CloseDesktop(hDesk);
        return layout;
    }

    public static bool Capture(IntPtr hWnd, string path) {
        SetProcessDPIAware();
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        bool ok = false;
        Thread th = new Thread(() => {
            if (hDesk != IntPtr.Zero) SetThreadDesktop(hDesk);
            RECT r;
            GetWindowRect(hWnd, out r);
            int w = r.Right - r.Left;
            int h = r.Bottom - r.Top;
            if (w <= 0 || h <= 0) { w = 1920; h = 1080; }

            using (Bitmap bmp = new Bitmap(w, h, PixelFormat.Format32bppArgb)) {
                using (Graphics g = Graphics.FromImage(bmp)) {
                    try {
                        g.CopyFromScreen(r.Left, r.Top, 0, 0, new Size(w, h), CopyPixelOperation.SourceCopy);
                    } catch {}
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

    public static Dictionary<string, object> ExecuteKeyboardTrade(IntPtr mainHwnd, string command) {
        return ExecuteKeyboardTrade(mainHwnd, command, "WIN");
    }

    public static Dictionary<string, object> ExecuteKeyboardTrade(IntPtr mainHwnd, string command, string targetAsset) {
        if (string.IsNullOrEmpty(targetAsset)) targetAsset = "WIN";
        SetProcessDPIAware();
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        var res = new Dictionary<string, object>();
        res["success"] = false;
        res["action"] = command;
        res["asset"] = targetAsset;

        Thread th = new Thread(() => {
            if (hDesk != IntPtr.Zero) SetThreadDesktop(hDesk);

            if (mainHwnd != IntPtr.Zero) {
                if (IsIconic(mainHwnd)) ShowWindow(mainHwnd, 9);
                keybd_event(VK_MENU, 0, 0, UIntPtr.Zero);
                keybd_event(VK_MENU, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
                BringWindowToTop(mainHwnd);
                SetForegroundWindow(mainHwnd);
                SwitchToThisWindow(mainHwnd, true);
                Thread.Sleep(200);
            }

            // PROTECAO ESTRITA DE BOLETA (Estrat., Preco, Stop Of., Qtd, 1/2/3, Total):
            // Foca EXCLUSIVAMENTE a metade esquerda do grafico principal 5Min (TKoTMDIForm),
            // estritamente fora da coluna da boleta a direita, e NUNCA envia teclas numericas/Tab/Backspace.
            int focusX = 620;
            int focusY = 210;
            int chartLeft = 354;
            int chartRight = 1244;
            RECT chartRect;
            IntPtr targetChartHwnd = IntPtr.Zero;
            IntPtr anyChartHwnd = IntPtr.Zero;
            if (mainHwnd != IntPtr.Zero) {
                long bestMatchArea = 0;
                long bestAnyArea = 0;
                int anyLeft = chartLeft, anyRight = chartRight, anyFocusX = focusX, anyFocusY = focusY;
                EnumChildWindows(mainHwnd, (hChild, lp) => {
                    if (!IsWindowVisible(hChild)) return true;
                    StringBuilder cCls = new StringBuilder(128);
                    GetClassName(hChild, cCls, 128);
                    if (cCls.ToString() == "TKoTMDIForm") {
                        StringBuilder cTtl = new StringBuilder(256);
                        GetWindowText(hChild, cTtl, 256);
                        string ttlUp = cTtl.ToString().ToUpperInvariant();
                        bool isWdoTarget = string.Equals(targetAsset, "WDO", StringComparison.OrdinalIgnoreCase);
                        bool matchesAsset = isWdoTarget
                            ? (ttlUp.Contains("WDO") || ttlUp.Contains("DOL") || ttlUp.Contains("DOLAR") || ttlUp.Contains("DÓLAR"))
                            : (ttlUp.Contains("WIN") || ttlUp.Contains("IND") || ttlUp.Contains("IBOVESPA"));

                        RECT cr;
                        if (GetWindowRect(hChild, out cr)) {
                            int cw = Math.Max(0, cr.Right - cr.Left);
                            int ch = Math.Max(0, cr.Bottom - cr.Top);
                            long a = (long)cw * ch;
                            int candFx = cr.Left + (int)(cw * 0.35);
                            // Clica na barra inferior de datas (09/dez | 10/dez) — ZERO linhas de indicadores, ZERO candles, ZERO boleta!
                            int candFy = Math.Max(cr.Top + 40, cr.Bottom - 45);
                            if (matchesAsset && a > bestMatchArea) {
                                bestMatchArea = a;
                                targetChartHwnd = hChild;
                                chartRect = cr;
                                chartLeft = chartRect.Left;
                                chartRight = chartRect.Right;
                                focusX = candFx;
                                focusY = candFy;
                            }
                            if (a > bestAnyArea) {
                                bestAnyArea = a;
                                anyChartHwnd = hChild;
                                anyLeft = cr.Left;
                                anyRight = cr.Right;
                                anyFocusX = candFx;
                                anyFocusY = candFy;
                            }
                        }
                    }
                    return true;
                }, IntPtr.Zero);
                if (bestMatchArea == 0 && bestAnyArea > 0) {
                    targetChartHwnd = anyChartHwnd;
                    chartLeft = anyLeft;
                    chartRight = anyRight;
                    focusX = anyFocusX;
                    focusY = anyFocusY;
                }
            }

            if (targetChartHwnd != IntPtr.Zero) {
                IntPtr mdiClient = GetParent(targetChartHwnd);
                if (mdiClient != IntPtr.Zero) {
                    SendMessage(mdiClient, WM_MDIACTIVATE, targetChartHwnd, IntPtr.Zero);
                }
                BringWindowToTop(targetChartHwnd);
                Thread.Sleep(120);
            }

            // Bloqueio absoluto da regiao da boleta direita (ultimos 380px do grafico)
            int boletaForbiddenLeft = chartRight - 380;
            if (focusX >= boletaForbiddenLeft) {
                focusX = Math.Max(chartLeft + 120, boletaForbiddenLeft - 120);
            }
            if (focusX >= boletaForbiddenLeft) {
                res["error"] = "BLOQUEIO_BOLETA: Coordenada de foco invadiria a area protegida da boleta.";
                res["boletaProtected"] = true;
                return;
            }

            SetPhysicalCursorPos(focusX, focusY);
            Thread.Sleep(50);
            mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
            Thread.Sleep(40);
            mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);
            Thread.Sleep(90);

            // Envia ESC (0x1B) para fechar qualquer barra flutuante de edicao de indicador antes do atalho
            const byte VK_ESCAPE = 0x1B;
            keybd_event(VK_ESCAPE, 0, 0, UIntPtr.Zero);
            Thread.Sleep(35);
            keybd_event(VK_ESCAPE, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
            Thread.Sleep(70);

            byte targetKey = 0;
            string shortcutLabel = "";
            if (command == "buy") { targetKey = VK_C; shortcutLabel = "ALT+C"; }
            else if (command == "sell") { targetKey = VK_V; shortcutLabel = "ALT+V"; }
            else if (command == "zerar") { targetKey = VK_Z; shortcutLabel = "ALT+Z"; }

            if (targetKey != VK_C && targetKey != VK_V && targetKey != VK_Z) {
                res["error"] = "Comando de teclado bloqueado fora da whitelist (ALT+C/ALT+V/ALT+Z): " + command;
                res["boletaProtected"] = true;
                return;
            }

            keybd_event(VK_MENU, 0, 0, UIntPtr.Zero);
            Thread.Sleep(50);
            keybd_event(targetKey, 0, 0, UIntPtr.Zero);
            Thread.Sleep(80);
            keybd_event(targetKey, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
            Thread.Sleep(40);
            keybd_event(VK_MENU, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
            Thread.Sleep(80);

            res["success"] = true;
            res["method"] = "KEYBOARD_NATIVE";
            res["shortcut"] = shortcutLabel;
            res["boletaProtected"] = true;
            res["focusX"] = focusX;
            res["focusY"] = focusY;
        });
        th.Start();
        th.Join();
        if (hDesk != IntPtr.Zero) CloseDesktop(hDesk);
        return res;
    }
}
"@

$profitProc = Get-Process -Name "profitchart" -ErrorAction SilentlyContinue | Select-Object -First 1
$toroPid = if ($profitProc) { [uint32]$profitProc.Id } else { [uint32]0 }

switch ($Action.ToLower()) {
    "scan" {
        $layout = [Win32Worker]::ScanToro($toroPid)
        Write-Output ($layout | ConvertTo-Json -Compress)
    }
    "capture" {
        $ok = [Win32Worker]::Capture([IntPtr]$X, $OutputFile)
        Write-Output ($ok | ConvertTo-Json)
    }
    { $_ -in "click_buy", "buy" } {
        $layout = [Win32Worker]::ScanToro($toroPid)
        $mainHwnd = [IntPtr]$layout.MainHandle
        $res = [Win32Worker]::ExecuteKeyboardTrade($mainHwnd, "buy", $Asset)
        Write-Output ($res | ConvertTo-Json -Compress)
    }
    { $_ -in "click_sell", "sell" } {
        $layout = [Win32Worker]::ScanToro($toroPid)
        $mainHwnd = [IntPtr]$layout.MainHandle
        $res = [Win32Worker]::ExecuteKeyboardTrade($mainHwnd, "sell", $Asset)
        Write-Output ($res | ConvertTo-Json -Compress)
    }
    { $_ -in "click_zerar", "zerar" } {
        $layout = [Win32Worker]::ScanToro($toroPid)
        $mainHwnd = [IntPtr]$layout.MainHandle
        $res = [Win32Worker]::ExecuteKeyboardTrade($mainHwnd, "zerar", $Asset)
        Write-Output ($res | ConvertTo-Json -Compress)
    }
}
