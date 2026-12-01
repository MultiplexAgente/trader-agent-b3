param(
    [string]$Action = "scan",
    [string]$Target = "chart",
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
    [DllImport("user32.dll")] public static extern bool SetPhysicalCursorPos(int X, int Y);
    [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP   = 0x0004;

    public class WindowLayout {
        public long MainHandle { get; set; }
        public long PanelHandle { get; set; }
        public long MdiHandle { get; set; }
        public string Title { get; set; }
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
                if (prev - start >= 10) bands.Add(new int[] { start, prev });
                start = ys[i];
                prev = ys[i];
            }
        }
        if (prev - start >= 10) bands.Add(new int[] { start, prev });
        return bands;
    }

    public static bool LocateBoletaButtonsFromScreen(RECT chartRect, out int buyX, out int buyY, out int sellX, out int sellY, out int zerarX, out int zerarY) {
        buyX = 0; buyY = 0; sellX = 0; sellY = 0; zerarX = 0; zerarY = 0;
        int cw = chartRect.Right - chartRect.Left;
        int ch = chartRect.Bottom - chartRect.Top;
        if (cw < 350 || ch < 250) return false;

        int stripW = Math.Min(300, Math.Max(180, (int)(cw * 0.26)));
        int stripLeft = chartRect.Right - stripW;
        int stripTop = chartRect.Top;

        using (Bitmap bmp = new Bitmap(stripW, ch, PixelFormat.Format32bppArgb)) {
            using (Graphics g = Graphics.FromImage(bmp)) {
                g.CopyFromScreen(stripLeft, stripTop, 0, 0, new Size(stripW, ch), CopyPixelOperation.SourceCopy);
            }
            var yellowYs = new List<int>();
            var greenYs = new List<int>();
            var redYs = new List<int>();
            int yellowXSum = 0, yellowCnt = 0;
            int greenXSum = 0, greenCnt = 0;
            int redXSum = 0, redCnt = 0;

            for (int y = (int)(ch * 0.25); y < (int)(ch * 0.90); y += 2) {
                int yRowHits = 0, gRowHits = 0, rRowHits = 0;
                for (int x = 8; x < stripW - 8; x += 4) {
                    Color c = bmp.GetPixel(x, y);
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

            // Na boleta Chart Trading do ProfitPro:
            // Faixa 0 amarela = 'C Stop' | Faixa 1 amarela = 'C Mercado'
            // Faixa 0 verde   = 'V Limite' | Faixa 1 verde = 'V Mercado'
            // Faixa 0 vermelha = 'Zerar'
            if (yBands.Count >= 2 && yellowCnt > 0) {
                int avgX = yellowXSum / yellowCnt;
                int midY = (yBands[1][0] + yBands[1][1]) / 2;
                buyX = stripLeft + avgX;
                buyY = stripTop + midY;
            } else if (yBands.Count == 1 && yellowCnt > 0) {
                buyX = stripLeft + (yellowXSum / yellowCnt);
                buyY = stripTop + (yBands[0][0] + yBands[0][1]) / 2;
            }

            if (gBands.Count >= 2 && greenCnt > 0) {
                int avgX = greenXSum / greenCnt;
                int midY = (gBands[1][0] + gBands[1][1]) / 2;
                sellX = stripLeft + avgX;
                sellY = stripTop + midY;
            } else if (gBands.Count == 1 && greenCnt > 0) {
                sellX = stripLeft + (greenXSum / greenCnt);
                sellY = stripTop + (gBands[0][0] + gBands[0][1]) / 2;
            }

            if (rBands.Count >= 1 && redCnt > 0) {
                int avgX = redXSum / redCnt;
                int midY = (rBands[0][0] + rBands[0][1]) / 2;
                zerarX = stripLeft + avgX;
                zerarY = stripTop + midY;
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
                                    layout.MdiHandle = hChild.ToInt64();
                                }
                            }
                            return true;
                        }, IntPtr.Zero);

                        int bx, by, sx, sy, zx, zy;
                        if (LocateBoletaButtonsFromScreen(bestChartRect, out bx, out by, out sx, out sy, out zx, out zy)) {
                            layout.BuyBtnX = bx; layout.BuyBtnY = by;
                            layout.SellBtnX = sx; layout.SellBtnY = sy;
                            layout.ZerarBtnX = zx; layout.ZerarBtnY = zy;
                        } else {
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

    public static Dictionary<string, object> ExecuteBoletaButtonClick(IntPtr mainHwnd, string command) {
        SetProcessDPIAware();
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        var res = new Dictionary<string, object>();
        res["success"] = false;
        res["action"] = command;

        Thread th = new Thread(() => {
            if (hDesk != IntPtr.Zero) SetThreadDesktop(hDesk);

            if (mainHwnd != IntPtr.Zero) {
                if (IsIconic(mainHwnd)) ShowWindow(mainHwnd, 9); // SW_RESTORE sem alterar tamanho definido pelo usuario
                BringWindowToTop(mainHwnd);
                SetForegroundWindow(mainHwnd);
                SwitchToThisWindow(mainHwnd, true);
                Thread.Sleep(180);
            }

            RECT chartRect;
            GetWindowRect(mainHwnd, out chartRect);
            long bestArea = 0;
            EnumChildWindows(mainHwnd, (hChild, lp) => {
                if (!IsWindowVisible(hChild)) return true;
                StringBuilder cCls = new StringBuilder(128);
                GetClassName(hChild, cCls, 128);
                if (cCls.ToString() == "TKoTMDIForm") {
                    RECT cr;
                    if (GetWindowRect(hChild, out cr)) {
                        long a = (long)Math.Max(0, cr.Right - cr.Left) * Math.Max(0, cr.Bottom - cr.Top);
                        if (a > bestArea) { bestArea = a; chartRect = cr; }
                    }
                }
                return true;
            }, IntPtr.Zero);

            int bx, by, sx, sy, zx, zy;
            bool located = LocateBoletaButtonsFromScreen(chartRect, out bx, out by, out sx, out sy, out zx, out zy);
            int clickX = 0, clickY = 0;
            if (command == "buy") { clickX = bx; clickY = by; }
            else if (command == "sell") { clickX = sx; clickY = sy; }
            else if (command == "zerar") { clickX = zx; clickY = zy; }

            if (!located || clickX <= 0 || clickY <= 0) {
                res["error"] = "Botao da boleta Chart Trading nao localizado na tela.";
                return;
            }

            SetPhysicalCursorPos(clickX, clickY);
            Thread.Sleep(50);
            mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
            Thread.Sleep(45);
            mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);
            Thread.Sleep(80);

            res["success"] = true;
            res["method"] = "BOLETA_DIRECT_BUTTON_CLICK";
            res["clickX"] = clickX;
            res["clickY"] = clickY;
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
        $res = [Win32Worker]::ExecuteBoletaButtonClick($mainHwnd, "buy")
        Write-Output ($res | ConvertTo-Json -Compress)
    }
    { $_ -in "click_sell", "sell" } {
        $layout = [Win32Worker]::ScanToro($toroPid)
        $mainHwnd = [IntPtr]$layout.MainHandle
        $res = [Win32Worker]::ExecuteBoletaButtonClick($mainHwnd, "sell")
        Write-Output ($res | ConvertTo-Json -Compress)
    }
    { $_ -in "click_zerar", "zerar" } {
        $layout = [Win32Worker]::ScanToro($toroPid)
        $mainHwnd = [IntPtr]$layout.MainHandle
        $res = [Win32Worker]::ExecuteBoletaButtonClick($mainHwnd, "zerar")
        Write-Output ($res | ConvertTo-Json -Compress)
    }
}
