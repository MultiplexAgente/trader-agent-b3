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
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr hWnd, bool fAltTab);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);
    [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);
    [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
    [DllImport("user32.dll", CharSet = CharSet.Auto)] public static extern IntPtr PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

    public const uint MOUSEEVENTF_MOVE     = 0x0001;
    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP   = 0x0004;
    public const uint MOUSEEVENTF_ABSOLUTE = 0x8000;

    public const uint WM_LBUTTONDOWN = 0x0201;
    public const uint WM_LBUTTONUP   = 0x0202;
    public const uint MK_LBUTTON     = 0x0001;

    public const byte VK_SPACE  = 0x20;
    public const byte VK_RETURN = 0x0D;
    public const uint KEYEVENTF_KEYUP = 0x0002;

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

        // Coordenadas calibradas em 1920x1080 (DPI 150%)
        public int BuyBtnX { get; set; }
        public int BuyBtnY { get; set; }
        public int SellBtnX { get; set; }
        public int SellBtnY { get; set; }
        public int ZerarBtnX { get; set; }
        public int ZerarBtnY { get; set; }
    }

    public static WindowLayout ScanToro(uint pid) {
        SetProcessDPIAware();
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        WindowLayout layout = new WindowLayout();
        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);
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

                    if (sCls == "TProfitChartForm" || sTitle.Contains("Toro Trader") || sTitle.Contains("ProfitChart")) {
                        layout.MainHandle = hWnd.ToInt64();
                        layout.Title = sTitle;
                        RECT r;
                        GetWindowRect(hWnd, out r);
                        layout.MainLeft = r.Left;
                        layout.MainTop = r.Top;
                        layout.MainWidth = r.Right - r.Left;
                        layout.MainHeight = r.Bottom - r.Top;

                        // Coordenadas calibradas
                        layout.BuyBtnX = 1727;
                        layout.BuyBtnY = 542;
                        layout.SellBtnX = 1846;
                        layout.SellBtnY = 542;
                        layout.ZerarBtnX = 1785;
                        layout.ZerarBtnY = 660;

                        EnumChildWindows(hWnd, (hChild, lChildParam) => {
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
        SetProcessDPIAware();
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        bool ok = false;
        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);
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
        CloseDesktop(hDesk);
        return ok;
    }

    public static bool Click(IntPtr mainHwnd, IntPtr panelHwnd, int screenX, int screenY, int relX, int relY) {
        SetProcessDPIAware();
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        bool ok = false;
        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);

            if (mainHwnd != IntPtr.Zero) {
                ShowWindow(mainHwnd, 3);
                BringWindowToTop(mainHwnd);
                SetForegroundWindow(mainHwnd);
                SwitchToThisWindow(mainHwnd, true);
                Thread.Sleep(120);
            }
            
            // Normalização absoluta 0..65535 para tela 1920x1080
            uint normX = (uint)((screenX * 65535) / 1919);
            uint normY = (uint)((screenY * 65535) / 1079);

            // 1. Move cursor para o botão
            mouse_event(MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_MOVE, normX, normY, 0, UIntPtr.Zero);
            Thread.Sleep(80);

            // 2. Clique de ativação do painel
            mouse_event(MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_LEFTDOWN, normX, normY, 0, UIntPtr.Zero);
            Thread.Sleep(60);
            mouse_event(MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_LEFTUP, normX, normY, 0, UIntPtr.Zero);
            Thread.Sleep(100);

            // 3. Clique real do botão
            mouse_event(MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_LEFTDOWN, normX, normY, 0, UIntPtr.Zero);
            Thread.Sleep(80);
            mouse_event(MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_LEFTUP, normX, normY, 0, UIntPtr.Zero);
            Thread.Sleep(80);

            // 4. PostMessage direto para a boleta (VCL)
            if (panelHwnd != IntPtr.Zero) {
                IntPtr lParam = (IntPtr)((relY << 16) | (relX & 0xFFFF));
                PostMessage(panelHwnd, WM_LBUTTONDOWN, (IntPtr)MK_LBUTTON, lParam);
                Thread.Sleep(40);
                PostMessage(panelHwnd, WM_LBUTTONUP, IntPtr.Zero, lParam);
            }

            // 5. Pressiona Espaço para disparar caso esteja focado
            keybd_event(VK_SPACE, 0, 0, UIntPtr.Zero);
            Thread.Sleep(40);
            keybd_event(VK_SPACE, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);

            ok = true;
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
        Write-Output ($layout | ConvertTo-Json -Compress)
    }
    "capture" {
        $ok = [Win32Worker]::Capture([IntPtr]$X, $OutputFile)
        Write-Output ($ok | ConvertTo-Json)
    }
    { $_ -in "click", "click_buy", "click_sell", "click_zerar", "buy", "sell", "zerar" } {
        $layout = [Win32Worker]::ScanToro($toroPid)
        $mainHwnd = [IntPtr]$layout.MainHandle
        $panelHwnd = [IntPtr]$layout.PanelHandle
        $targetX = $X
        $targetY = $Y
        $relX = 65
        $relY = 267

        $effectiveTarget = $Target.ToLower()
        if ($Action.ToLower() -eq "click_buy" -or $Action.ToLower() -eq "buy") { $effectiveTarget = "buy" }
        elseif ($Action.ToLower() -eq "click_sell" -or $Action.ToLower() -eq "sell") { $effectiveTarget = "sell" }
        elseif ($Action.ToLower() -eq "click_zerar" -or $Action.ToLower() -eq "zerar") { $effectiveTarget = "zerar" }

        if ($effectiveTarget -eq "buy") {
            $targetX = $layout.BuyBtnX
            $targetY = $layout.BuyBtnY
            $relX = 65
            $relY = 267
        } elseif ($effectiveTarget -eq "sell") {
            $targetX = $layout.SellBtnX
            $targetY = $layout.SellBtnY
            $relX = 184
            $relY = 267
        } elseif ($effectiveTarget -eq "zerar") {
            $targetX = $layout.ZerarBtnX
            $targetY = $layout.ZerarBtnY
            $relX = 123
            $relY = 385
        }

        $ok = [Win32Worker]::Click($mainHwnd, $panelHwnd, $targetX, $targetY, $relX, $relY)
        Write-Output (@{ success = $ok; action = $effectiveTarget; x = $targetX; y = $targetY } | ConvertTo-Json -Compress)
    }
}
