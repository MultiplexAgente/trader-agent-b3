using System;
using System.Runtime.InteropServices;
using System.Threading;

public class FocusChartAndClick {
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);
    [DllImport("user32.dll")] public static extern bool SetThreadDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr hWnd, bool fAltTab);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);
    [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

    public const uint MOUSEEVENTF_MOVE     = 0x0001;
    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP   = 0x0004;
    public const uint MOUSEEVENTF_ABSOLUTE = 0x8000;

    public const byte VK_SHIFT = 0x10;
    public const byte VK_C     = 0x43;
    public const uint KEYEVENTF_KEYUP = 0x0002;

    public static void Execute() {
        SetProcessDPIAware();
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);

            // 1. Move para o centro do gráfico (x=1000, y=350) e clica para focar o gráfico
            uint chartNormX = (uint)((1000 * 65535) / 1919);
            uint chartNormY = (uint)((350 * 65535) / 1079);
            mouse_event(MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_MOVE, chartNormX, chartNormY, 0, UIntPtr.Zero);
            Thread.Sleep(80);
            mouse_event(MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_LEFTDOWN, chartNormX, chartNormY, 0, UIntPtr.Zero);
            Thread.Sleep(50);
            mouse_event(MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_LEFTUP, chartNormX, chartNormY, 0, UIntPtr.Zero);
            Thread.Sleep(150);

            // 2. Move para o botão C Mercado (1727, 542)
            uint buyNormX = (uint)((1727 * 65535) / 1919);
            uint buyNormY = (uint)((542 * 65535) / 1079);
            mouse_event(MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_MOVE, buyNormX, buyNormY, 0, UIntPtr.Zero);
            Thread.Sleep(100);

            // 3. Clique físico no C Mercado
            mouse_event(MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_LEFTDOWN, buyNormX, buyNormY, 0, UIntPtr.Zero);
            Thread.Sleep(80);
            mouse_event(MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_LEFTUP, buyNormX, buyNormY, 0, UIntPtr.Zero);
            Thread.Sleep(120);

            // 4. Também pressiona Shift + C
            keybd_event(VK_SHIFT, 0, 0, UIntPtr.Zero);
            Thread.Sleep(40);
            keybd_event(VK_C, 0, 0, UIntPtr.Zero);
            Thread.Sleep(60);
            keybd_event(VK_C, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
            keybd_event(VK_SHIFT, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);

            Console.WriteLine("Chart focused + C Mercado clicked + Shift+C fired!");
        });
        th.Start();
        th.Join();
        CloseDesktop(hDesk);
    }
}
