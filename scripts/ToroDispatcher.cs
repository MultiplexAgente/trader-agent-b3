using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Drawing;
using System.Drawing.Imaging;

public class ToroDispatcher {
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
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern int GetSystemMetrics(int nIndex);

    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP   = 0x0004;

    public static string ExecuteAndCapture(string action, string screenshotPath) {
        string status = "";
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        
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
                status = "ERROR: Toro Trader window not found";
                return;
            }

            // Garante foco total e restauração se minimizado
            ShowWindow(toroHwnd, 3); // SW_SHOWMAXIMIZED
            Thread.Sleep(150);
            BringWindowToTop(toroHwnd);
            SetForegroundWindow(toroHwnd);
            SwitchToThisWindow(toroHwnd, true);
            Thread.Sleep(300);

            // Coordenadas calibradas na tela 1280x720:
            int targetX = 1148;
            int targetY = 362; // C Mercado

            if (action == "SELL") {
                targetX = 1231;
                targetY = 362; // V Mercado
            } else if (action == "ZERAR") {
                targetX = 1189;
                targetY = 443; // Cancelar ordens + Zerar
            }

            // 1. Move cursor
            SetCursorPos(targetX, targetY);
            Thread.Sleep(100);

            // 2. Clique de ativação da boleta
            mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
            Thread.Sleep(60);
            mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);
            Thread.Sleep(150);

            // 3. Clique real no botão
            mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
            Thread.Sleep(80);
            mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);
            Thread.Sleep(120);

            // 4. Clique redundante
            mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
            Thread.Sleep(80);
            mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);

            status = "EXECUTED_" + action + "_AT_(" + targetX + "," + targetY + ")";

            // Captura tela 1200ms após o clique para gravar a execução
            Thread.Sleep(1200);

            try {
                int w = GetSystemMetrics(0); // SM_CXSCREEN
                int h = GetSystemMetrics(1); // SM_CYSCREEN
                using (Bitmap bmp = new Bitmap(w, h)) {
                    using (Graphics g = Graphics.FromImage(bmp)) {
                        g.CopyFromScreen(0, 0, 0, 0, new Size(w, h));
                    }
                    bmp.Save(screenshotPath, ImageFormat.Png);
                    status += " | SCREENSHOT_SAVED: " + screenshotPath;
                }
            } catch (Exception ex) {
                status += " | SCREENSHOT_ERROR: " + ex.Message;
            }
        });

        th.Start();
        th.Join();
        CloseDesktop(hDesk);

        return status;
    }
}
