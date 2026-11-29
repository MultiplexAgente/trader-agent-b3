using System;
using System.Text;
using System.Runtime.InteropServices;
using System.Threading;

namespace TraderAgent {
    public class ForceExecutor {
        public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
        [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
        [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
        [DllImport("user32.dll")] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
        [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
        [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
        [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
        [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
        [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr hWnd, bool fAltTab);
        [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
        [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);
        [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
        [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
        [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
        [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();

        public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
        public const uint MOUSEEVENTF_LEFTUP   = 0x0004;
        public const int  SW_RESTORE           = 9;
        public const int  SW_SHOWMAXIMIZED     = 3;

        public static IntPtr FindProfitChartWindow() {
            IntPtr result = IntPtr.Zero;
            EnumWindows((hWnd, lParam) => {
                StringBuilder cls = new StringBuilder(256);
                GetClassName(hWnd, cls, 256);
                StringBuilder title = new StringBuilder(256);
                GetWindowText(hWnd, title, 256);

                string c = cls.ToString();
                string t = title.ToString();

                if (c == "TProfitChartForm" || (t.Contains("Toro Trader") && IsWindowVisible(hWnd))) {
                    result = hWnd;
                    return false;
                }
                return true;
            }, IntPtr.Zero);

            return result;
        }

        public static string ExecuteAction(string action) {
            IntPtr hWnd = FindProfitChartWindow();
            if (hWnd == IntPtr.Zero) {
                return "ERROR: Janela do Toro Trader (TProfitChartForm) não encontrada.";
            }

            uint procId;
            uint targetThread = GetWindowThreadProcessId(hWnd, out procId);
            uint currentThread = GetCurrentThreadId();

            // Anexa threads para garantir transferência absoluta de foco
            AttachThreadInput(currentThread, targetThread, true);

            ShowWindow(hWnd, SW_SHOWMAXIMIZED);
            Thread.Sleep(80);
            BringWindowToTop(hWnd);
            SetForegroundWindow(hWnd);
            SwitchToThisWindow(hWnd, true);
            Thread.Sleep(200);

            AttachThreadInput(currentThread, targetThread, false);

            IntPtr fg = GetForegroundWindow();

            // Coordenadas dos botões no Toro Trader (resolução 1280x720 calibrada):
            int x = 1148;
            int y = 362; // Default: C Mercado

            if (action == "SELL") {
                x = 1231;
                y = 362; // V Mercado
            } else if (action == "ZERAR") {
                x = 1189;
                y = 443; // Cancelar ordens + Zerar
            }

            // 1. Move cursor com precisão
            SetCursorPos(x, y);
            Thread.Sleep(100);

            // 2. Primeiro clique (foco na boleta Chart Trading)
            mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
            Thread.Sleep(60);
            mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);
            Thread.Sleep(120);

            // 3. Segundo clique (disparo real da ordem a mercado)
            mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
            Thread.Sleep(80);
            mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);
            Thread.Sleep(150);

            // 4. Terceiro clique de garantia
            mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
            Thread.Sleep(80);
            mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);

            return "SUCCESS: Action=" + action + " hWnd=" + hWnd.ToInt64() + " fg=" + fg.ToInt64() + " Clicked=(" + x + "," + y + ")";
        }
    }
}
