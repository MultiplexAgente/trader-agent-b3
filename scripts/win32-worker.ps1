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
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Threading;
using System.Collections.Generic;

public class Win32Worker {
    public delegate bool EnumDesktopWindowsProc(IntPtr hWnd, IntPtr lParam);
    public delegate bool EnumChildProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);

    [DllImport("user32.dll")]
    public static extern bool SetThreadDesktop(IntPtr hDesktop);

    [DllImport("user32.dll")]
    public static extern bool CloseDesktop(IntPtr hDesktop);

    [DllImport("user32.dll")]
    public static extern bool EnumDesktopWindows(IntPtr hDesktop, EnumDesktopWindowsProc lpfn, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern bool EnumChildWindows(IntPtr hWndParent, EnumChildProc lpEnumFunc, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll", CharSet = CharSet.Auto)]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll", CharSet = CharSet.Auto)]
    public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool BringWindowToTop(IntPtr hWnd);

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("user32.dll")]
    public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);

    [DllImport("user32.dll")]
    public static extern bool SetCursorPos(int X, int Y);

    [DllImport("user32.dll")]
    public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);

    [DllImport("user32.dll", CharSet = CharSet.Auto)]
    public static extern IntPtr PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll", CharSet = CharSet.Auto)]
    public static extern IntPtr SendMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP   = 0x0004;

    public const uint WM_LBUTTONDOWN = 0x0201;
    public const uint WM_LBUTTONUP   = 0x0202;
    public const uint MK_LBUTTON     = 0x0001;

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

        // Computed button coordinates
        public int BuyBtnX { get; set; }
        public int BuyBtnY { get; set; }

        public int SellBtnX { get; set; }
        public int SellBtnY { get; set; }

        public int ZerarBtnX { get; set; }
        public int ZerarBtnY { get; set; }

        public int InvertBtnX { get; set; }
        public int InvertBtnY { get; set; }
    }

    public static WindowLayout ScanToro(uint targetPid) {
        WindowLayout layout = new WindowLayout();
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        if (hDesk == IntPtr.Zero) return layout;

        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);
            EnumDesktopWindows(hDesk, (hWnd, lParam) => {
                uint p;
                GetWindowThreadProcessId(hWnd, out p);
                if (targetPid == 0 || p == targetPid) {
                    StringBuilder cls = new StringBuilder(256);
                    GetClassName(hWnd, cls, 256);
                    StringBuilder title = new StringBuilder(256);
                    GetWindowText(hWnd, title, 256);

                    if (cls.ToString().Contains("ProfitChart") || title.ToString().Contains("Toro Trader") || title.ToString().Contains("Profit")) {
                        layout.MainHandle = hWnd.ToInt64();
                        layout.Title = title.ToString();
                        RECT r;
                        GetWindowRect(hWnd, out r);
                        layout.MainLeft = r.Left;
                        layout.MainTop = r.Top;
                        layout.MainWidth = r.Right - r.Left;
                        layout.MainHeight = r.Bottom - r.Top;

                        EnumChildWindows(hWnd, (hChild, lP) => {
                            StringBuilder childCls = new StringBuilder(256);
                            GetClassName(hChild, childCls, 256);
                            string cc = childCls.ToString();
                            if (cc == "TChartTradingPanel") {
                                layout.PanelHandle = hChild.ToInt64();
                                RECT pr;
                                GetWindowRect(hChild, out pr);
                                layout.PanelLeft = pr.Left;
                                layout.PanelTop = pr.Top;
                                layout.PanelWidth = pr.Right - pr.Left;
                                layout.PanelHeight = pr.Bottom - pr.Top;

                                layout.BuyBtnX = pr.Left + 42;
                                layout.BuyBtnY = pr.Top + 96;

                                layout.SellBtnX = pr.Left + 125;
                                layout.SellBtnY = pr.Top + 96;

                                layout.ZerarBtnX = pr.Left + 125;
                                layout.ZerarBtnY = pr.Top + 50;

                                layout.InvertBtnX = pr.Left + 42;
                                layout.InvertBtnY = pr.Top + 50;
                            } else if (cc == "TKoTMDIForm") {
                                layout.MdiHandle = hChild.ToInt64();
                            }
                            return true;
                        }, IntPtr.Zero);
                    }
                }
                return true;
            }, IntPtr.Zero);
        });
        th.Start();
        th.Join();
        CloseDesktop(hDesk);
        return layout;
    }

    public static bool Capture(IntPtr hWnd, string path) {
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        bool ok = false;
        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);
            RECT r;
            GetWindowRect(hWnd, out r);
            int w = r.Right - r.Left;
            int h = r.Bottom - r.Top;
            if (w <= 0 || h <= 0) { w = 1278; h = 680; }

            using (Bitmap bmp = new Bitmap(w, h, PixelFormat.Format32bppArgb)) {
                using (Graphics g = Graphics.FromImage(bmp)) {
                    IntPtr hdc = g.GetHdc();
                    bool pw = PrintWindow(hWnd, hdc, 2);
                    g.ReleaseHdc(hdc);
                    if (!pw) {
                        try {
                            g.CopyFromScreen(r.Left, r.Top, 0, 0, new Size(w, h), CopyPixelOperation.SourceCopy);
                        } catch {}
                    }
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

    public static bool Click(IntPtr mainHwnd, IntPtr panelHwnd, int screenX, int screenY, int relX, int relY) {
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        bool ok = false;
        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);
            
            if (panelHwnd != IntPtr.Zero) {
                IntPtr lParam = (IntPtr)((relY << 16) | (relX & 0xFFFF));
                PostMessage(panelHwnd, WM_LBUTTONDOWN, (IntPtr)MK_LBUTTON, lParam);
                Thread.Sleep(45);
                PostMessage(panelHwnd, WM_LBUTTONUP, IntPtr.Zero, lParam);
                ok = true;
            }

            try {
                SetCursorPos(screenX, screenY);
                mouse_event(MOUSEEVENTF_LEFTDOWN, (uint)screenX, (uint)screenY, 0, UIntPtr.Zero);
                Thread.Sleep(35);
                mouse_event(MOUSEEVENTF_LEFTUP, (uint)screenX, (uint)screenY, 0, UIntPtr.Zero);
                ok = true;
            } catch {}
        });
        th.Start();
        th.Join();
        CloseDesktop(hDesk);
        return ok;
    }
}
"@

$profitProc = Get-Process -Name "profitchart" -ErrorAction SilentlyContinue
$toroPid = if ($profitProc) { [uint32]$profitProc.Id } else { [uint32]0 }

switch ($Action.ToLower()) {
    "scan" {
        $layout = [Win32Worker]::ScanToro($toroPid)
        $layout | ConvertTo-Json
    }
    "capture" {
        $layout = [Win32Worker]::ScanToro($toroPid)
        $hwnd = if ($Target -eq "panel" -and $layout.PanelHandle -ne 0) { [IntPtr]$layout.PanelHandle } else { [IntPtr]$layout.MainHandle }
        if ($hwnd -eq [IntPtr]::Zero) { $hwnd = [IntPtr]132794 }
        if ([string]::IsNullOrWhiteSpace($OutputFile)) {
            $OutputFile = "D:\Desenvolvimento\Projetos\trader-agent-b3\screenshots\current.png"
        }
        $dir = [System.IO.Path]::GetDirectoryName($OutputFile)
        if (!(Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force }
        $res = [Win32Worker]::Capture($hwnd, $OutputFile)
        @{ Success = $res; File = $OutputFile; Timestamp = (Get-Date).ToString("o") } | ConvertTo-Json
    }
    "click_buy" {
        $layout = [Win32Worker]::ScanToro($toroPid)
        $relX = 42
        $relY = 96
        $res = [Win32Worker]::Click([IntPtr]$layout.MainHandle, [IntPtr]$layout.PanelHandle, $layout.BuyBtnX, $layout.BuyBtnY, $relX, $relY)
        @{ Success = $res; Action = "BUY_MARKET"; Button = "C Mercado"; Coords = @{ X = $layout.BuyBtnX; Y = $layout.BuyBtnY } } | ConvertTo-Json
    }
    "click_sell" {
        $layout = [Win32Worker]::ScanToro($toroPid)
        $relX = 125
        $relY = 96
        $res = [Win32Worker]::Click([IntPtr]$layout.MainHandle, [IntPtr]$layout.PanelHandle, $layout.SellBtnX, $layout.SellBtnY, $relX, $relY)
        @{ Success = $res; Action = "SELL_MARKET"; Button = "V Mercado"; Coords = @{ X = $layout.SellBtnX; Y = $layout.SellBtnY } } | ConvertTo-Json
    }
    "click_zerar" {
        $layout = [Win32Worker]::ScanToro($toroPid)
        $relX = 125
        $relY = 50
        $res = [Win32Worker]::Click([IntPtr]$layout.MainHandle, [IntPtr]$layout.PanelHandle, $layout.ZerarBtnX, $layout.ZerarBtnY, $relX, $relY)
        @{ Success = $res; Action = "CANCELAR_ZERAR"; Button = "Cancelar ordens + Zerar"; Coords = @{ X = $layout.ZerarBtnX; Y = $layout.ZerarBtnY } } | ConvertTo-Json
    }
}
