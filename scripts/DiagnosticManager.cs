using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
using System.Drawing;
using System.Drawing.Imaging;

public class DiagnosticManager {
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

    public const byte VK_CONTROL = 0x11;
    public const byte VK_O       = 0x4F;
    public const uint KEYEVENTF_KEYUP = 0x0002;
    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP   = 0x0004;

    public static void CloseCalcAndFocusToro(IntPtr toroHwnd, string shotPath) {
        SetProcessDPIAware();

        // 1. Fecha calculadora se aberta
        Process[] procs = Process.GetProcessesByName("CalculatorApp");
        foreach (Process p in procs) {
            try { p.Kill(); } catch {}
        }
        procs = Process.GetProcessesByName("Calculator");
        foreach (Process p in procs) {
            try { p.Kill(); } catch {}
        }

        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);

            if (toroHwnd != IntPtr.Zero) {
                ShowWindow(toroHwnd, 3); // Maximize
                BringWindowToTop(toroHwnd);
                SetForegroundWindow(toroHwnd);
                SwitchToThisWindow(toroHwnd, true);
                Thread.Sleep(300);
            }

            using (Bitmap bmp = new Bitmap(1920, 1080)) {
                using (Graphics g = Graphics.FromImage(bmp)) {
                    g.CopyFromScreen(0, 0, 0, 0, new Size(1920, 1080));
                }
                bmp.Save(shotPath, ImageFormat.Png);
            }
            Console.WriteLine("Toro focused clean, saved: " + shotPath);
        });
        th.Start();
        th.Join();
        CloseDesktop(hDesk);
    }
}
