using System;
using System.Runtime.InteropServices;
using System.Threading;

public class AbsoluteClicker {
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);
    [DllImport("user32.dll")] public static extern bool SetThreadDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);
    [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT lpPoint);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr hWnd, bool fAltTab);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    public struct POINT { public int X, Y; }

    public const uint MOUSEEVENTF_MOVE     = 0x0001;
    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP   = 0x0004;
    public const uint MOUSEEVENTF_ABSOLUTE = 0x8000;

    public static void ClickAt(IntPtr targetHwnd, int screenX, int screenY) {
        SetProcessDPIAware();
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);

            if (targetHwnd != IntPtr.Zero) {
                ShowWindow(targetHwnd, 3);
                BringWindowToTop(targetHwnd);
                SetForegroundWindow(targetHwnd);
                SwitchToThisWindow(targetHwnd, true);
                Thread.Sleep(150);
            }

            // Normaliza para 0..65535 (1920x1080)
            uint normX = (uint)((screenX * 65535) / 1919);
            uint normY = (uint)((screenY * 65535) / 1079);

            Console.WriteLine("Target physical (" + screenX + "," + screenY + ") -> Normalized: (" + normX + "," + normY + ")");

            // 1. Move para o botão de forma absoluta
            mouse_event(MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_MOVE, normX, normY, 0, UIntPtr.Zero);
            Thread.Sleep(100);

            POINT p1;
            GetCursorPos(out p1);
            Console.WriteLine("Cursor after ABSOLUTE MOVE: (" + p1.X + "," + p1.Y + ")");

            // 2. Clique de ativação
            mouse_event(MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_LEFTDOWN, normX, normY, 0, UIntPtr.Zero);
            Thread.Sleep(80);
            mouse_event(MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_LEFTUP, normX, normY, 0, UIntPtr.Zero);
            Thread.Sleep(150);

            // 3. Clique de disparo da ordem
            mouse_event(MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_LEFTDOWN, normX, normY, 0, UIntPtr.Zero);
            Thread.Sleep(100);
            mouse_event(MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_LEFTUP, normX, normY, 0, UIntPtr.Zero);

            Console.WriteLine("CLICK COMPLETED AT (" + p1.X + "," + p1.Y + ")");
        });
        th.Start();
        th.Join();
        CloseDesktop(hDesk);
    }
}
