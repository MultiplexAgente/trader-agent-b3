Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Threading;
using System.Text;

public class ProfitDirectClicker {
    [DllImport("user32.dll")]
    public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);

    [DllImport("user32.dll")]
    public static extern bool SetThreadDesktop(IntPtr hDesktop);

    [DllImport("user32.dll")]
    public static extern bool CloseDesktop(IntPtr hDesktop);

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("kernel32.dll")]
    public static extern uint GetCurrentThreadId();

    [DllImport("user32.dll")]
    public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);

    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern IntPtr SetActiveWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern IntPtr SetFocus(IntPtr hWnd);

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("user32.dll", CharSet = CharSet.Auto)]
    public static extern IntPtr PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll", CharSet = CharSet.Auto)]
    public static extern IntPtr SendMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern bool SetCursorPos(int X, int Y);

    [DllImport("user32.dll")]
    public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);

    public const uint WM_LBUTTONDOWN = 0x0201;
    public const uint WM_LBUTTONUP   = 0x0202;
    public const uint MK_LBUTTON     = 0x0001;

    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP   = 0x0004;

    public static void ClickPanel(IntPtr mainHwnd, IntPtr panelHwnd, int screenX, int screenY) {
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);
            
            uint targetPid;
            uint targetThread = GetWindowThreadProcessId(mainHwnd, out targetPid);
            uint currentThread = GetCurrentThreadId();

            AttachThreadInput(currentThread, targetThread, true);
            SetForegroundWindow(mainHwnd);
            SetActiveWindow(mainHwnd);
            SetFocus(mainHwnd);

            RECT pr;
            GetWindowRect(panelHwnd, out pr);
            Console.WriteLine(string.Format("Panel Rect: ({0}, {1}) to ({2}, {3})", pr.Left, pr.Top, pr.Right, pr.Bottom));

            // Relativo ao painel:
            int relX = screenX - pr.Left;
            int relY = screenY - pr.Top;
            Console.WriteLine(string.Format("Screen: ({0}, {1}) | Rel to Panel: ({2}, {3})", screenX, screenY, relX, relY));

            IntPtr lParam = (IntPtr)((relY << 16) | (relX & 0xFFFF));

            // 1. PostMessage direto para o painel
            PostMessage(panelHwnd, WM_LBUTTONDOWN, (IntPtr)MK_LBUTTON, lParam);
            Thread.Sleep(80);
            PostMessage(panelHwnd, WM_LBUTTONUP, IntPtr.Zero, lParam);
            Thread.Sleep(80);

            // 2. Hardware mouse_event físico
            SetCursorPos(screenX, screenY);
            Thread.Sleep(50);
            mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
            Thread.Sleep(100);
            mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);

            AttachThreadInput(currentThread, targetThread, false);
            Console.WriteLine("Clicks sent!");
        });
        th.Start();
        th.Join();
        CloseDesktop(hDesk);
    }
}
"@

$mainHwnd = [IntPtr]132794
$panelHwnd = [IntPtr]198362

# C Mercado está em (1148, 361)
Write-Host "Disparando clique direto em C Mercado..."
[ProfitDirectClicker]::ClickPanel($mainHwnd, $panelHwnd, 1148, 361)
