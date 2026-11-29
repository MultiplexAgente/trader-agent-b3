using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Drawing;
using System.Drawing.Imaging;

public class NativeTrader150 {
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);
    [DllImport("user32.dll")] public static extern bool SetThreadDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr hDesktop);
    
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
    [DllImport("user32.dll")] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr hWnd, bool fAltTab);
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
    [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);
    [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    public struct RECT { public int Left, Top, Right, Bottom; }

    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP   = 0x0004;

    public const byte VK_SHIFT = 0x10;
    public const byte VK_C     = 0x43;
    public const byte VK_V     = 0x56;
    public const uint KEYEVENTF_KEYUP = 0x0002;

    public static string ExecuteTrade(string action, string shotPath) {
        SetProcessDPIAware();
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        string result = "";

        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);
            IntPtr toroHwnd = IntPtr.Zero;

            EnumWindows((hWnd, lParam) => {
                StringBuilder title = new StringBuilder(256);
                GetWindowText(hWnd, title, 256);
                StringBuilder cls = new StringBuilder(256);
                GetClassName(hWnd, cls, 256);

                if (IsWindowVisible(hWnd) && (cls.ToString() == "TProfitChartForm" || title.ToString().Contains("Toro Trader"))) {
                    toroHwnd = hWnd;
                    return false;
                }
                return true;
            }, IntPtr.Zero);

            if (toroHwnd == IntPtr.Zero) {
                result = "ERROR: Toro Trader não encontrado";
                return;
            }

            // Garante foco
            ShowWindow(toroHwnd, 3); // Maximize
            Thread.Sleep(100);
            BringWindowToTop(toroHwnd);
            SetForegroundWindow(toroHwnd);
            SwitchToThisWindow(toroHwnd, true);
            Thread.Sleep(200);

            RECT r;
            GetWindowRect(toroHwnd, out r);
            Console.WriteLine("Toro Window Rect (Physical): (" + r.Left + "," + r.Top + ") -> (" + r.Right + "," + r.Bottom + ") " + (r.Right-r.Left) + "x" + (r.Bottom-r.Top));

            // No monitor 1920x1080 (150% DPI):
            // C Mercado: X = 1722, Y = 543
            // V Mercado: X = 1846, Y = 543
            // Cancelar ordens + Zerar: X = 1783, Y = 665
            int px = 1722;
            int py = 543;
            byte key = VK_C;

            if (action == "SELL") {
                px = 1846;
                py = 543;
                key = VK_V;
            } else if (action == "ZERAR") {
                px = 1783;
                py = 665;
            }

            Console.WriteLine("Clicking physical at (" + px + "," + py + ")...");
            SetCursorPos(px, py);
            Thread.Sleep(100);

            // Clique 1: Ativação
            mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
            Thread.Sleep(60);
            mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);
            Thread.Sleep(120);

            // Clique 2: Disparo
            mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
            Thread.Sleep(80);
            mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);
            Thread.Sleep(120);

            // Teclado nativo Nelogica
            if (action == "BUY" || action == "SELL") {
                keybd_event(VK_SHIFT, 0, 0, UIntPtr.Zero);
                Thread.Sleep(40);
                keybd_event(key, 0, 0, UIntPtr.Zero);
                Thread.Sleep(60);
                keybd_event(key, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
                keybd_event(VK_SHIFT, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
            }

            Thread.Sleep(1000);

            // Screenshot real em 1920x1080
            try {
                using (Bitmap bmp = new Bitmap(1920, 1080)) {
                    using (Graphics g = Graphics.FromImage(bmp)) {
                        g.CopyFromScreen(0, 0, 0, 0, new Size(1920, 1080));
                    }
                    bmp.Save(shotPath, ImageFormat.Png);
                    result = "SUCCESS: Disparado " + action + " em (" + px + "," + py + ") | Shot: " + shotPath;
                }
            } catch (Exception ex) {
                result = "DISPATCHED, erro screenshot: " + ex.Message;
            }
        });

        th.Start();
        th.Join();
        CloseDesktop(hDesk);

        return result;
    }
}
