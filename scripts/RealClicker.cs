using System;
using System.Runtime.InteropServices;
using System.Threading;

public class RealClicker {
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);
    [DllImport("user32.dll")] public static extern bool SetThreadDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr hWnd, bool fAltTab);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);
    [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT lpPoint);
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);

    public struct POINT { public int X, Y; }

    public const uint MOUSEEVENTF_MOVE     = 0x0001;
    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP   = 0x0004;
    public const uint MOUSEEVENTF_ABSOLUTE = 0x8000;

    public static void ClickReal(IntPtr hWnd, int targetX, int targetY) {
        SetProcessDPIAware();
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);

            if (hWnd != IntPtr.Zero) {
                ShowWindow(hWnd, 3);
                BringWindowToTop(hWnd);
                SetForegroundWindow(hWnd);
                SwitchToThisWindow(hWnd, true);
                Thread.Sleep(200);
            }

            // Normalização 0..65535
            uint normX = (uint)((targetX * 65535) / 1919);
            uint normY = (uint)((targetY * 65535) / 1079);

            // 1. Move cursor com SetCursorPos E mouse_event com MOVE|ABSOLUTE
            SetCursorPos(targetX, targetY);
            mouse_event(MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_MOVE, normX, normY, 0, UIntPtr.Zero);
            Thread.Sleep(100);

            POINT pBefore;
            GetCursorPos(out pBefore);
            Console.WriteLine("Cursor physically verified at: (" + pBefore.X + ", " + pBefore.Y + ")");

            // 2. Dispara LEFTDOWN COM MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE
            mouse_event(MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_MOVE | MOUSEEVENTF_LEFTDOWN, normX, normY, 0, UIntPtr.Zero);
            Thread.Sleep(120); // Segura o botão pressionado 120ms como um humano

            // 3. Dispara LEFTUP COM MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE
            mouse_event(MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_MOVE | MOUSEEVENTF_LEFTUP, normX, normY, 0, UIntPtr.Zero);
            Thread.Sleep(150);

            // 4. Segundo clique rápido de confirmação
            mouse_event(MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_MOVE | MOUSEEVENTF_LEFTDOWN, normX, normY, 0, UIntPtr.Zero);
            Thread.Sleep(120);
            mouse_event(MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_MOVE | MOUSEEVENTF_LEFTUP, normX, normY, 0, UIntPtr.Zero);

            POINT pAfter;
            GetCursorPos(out pAfter);
            Console.WriteLine("CLIQUE DISPARADO COM SUCESSO EM: (" + pAfter.X + ", " + pAfter.Y + ")");
        });
        th.Start();
        th.Join();
        CloseDesktop(hDesk);
    }
}
