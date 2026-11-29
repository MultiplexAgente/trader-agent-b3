using System;
using System.Runtime.InteropServices;
using System.Threading;
using System.Drawing;
using System.Drawing.Imaging;

public class TestAltC {
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);
    [DllImport("user32.dll")] public static extern bool SetThreadDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr hWnd, bool fAltTab);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
    [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);
    [DllImport("user32.dll")] public static extern bool SetPhysicalCursorPos(int X, int Y);

    public const byte VK_MENU    = 0x12; // ALT
    public const byte VK_C       = 0x43; // C
    public const byte VK_V       = 0x56; // V
    public const uint KEYEVENTF_KEYUP = 0x0002;
    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP   = 0x0004;

    public static void FireAltC(IntPtr hWnd, string shotPath) {
        SetProcessDPIAware();
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);

            if (hWnd != IntPtr.Zero) {
                ShowWindow(hWnd, 3);
                BringWindowToTop(hWnd);
                SetForegroundWindow(hWnd);
                SwitchToThisWindow(hWnd, true);
                Thread.Sleep(250);
            }

            // 1. Clica no meio do gráfico (X=1000, Y=400) para garantir foco ativo no Chart Trading
            SetPhysicalCursorPos(1000, 400);
            Thread.Sleep(80);
            mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
            Thread.Sleep(50);
            mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);
            Thread.Sleep(200);

            // 2. Dispara atalho nativo de Compra a Mercado: ALT + C
            Console.WriteLine("Pressionando ALT + C...");
            keybd_event(VK_MENU, 0, 0, UIntPtr.Zero);
            Thread.Sleep(60);
            keybd_event(VK_C, 0, 0, UIntPtr.Zero);
            Thread.Sleep(80);
            keybd_event(VK_C, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
            Thread.Sleep(40);
            keybd_event(VK_MENU, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);

            Console.WriteLine("ALT + C disparado!");

            Thread.Sleep(1200);

            using (Bitmap bmp = new Bitmap(1920, 1080)) {
                using (Graphics g = Graphics.FromImage(bmp)) {
                    g.CopyFromScreen(0, 0, 0, 0, new Size(1920, 1080));
                }
                bmp.Save(shotPath, ImageFormat.Png);
            }
            Console.WriteLine("Saved screenshot to " + shotPath);
        });
        th.Start();
        th.Join();
        CloseDesktop(hDesk);
    }
}
