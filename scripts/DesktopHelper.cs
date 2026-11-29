using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public class DesktopHelper {
    [DllImport("user32.dll")] public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);
    [DllImport("user32.dll")] public static extern bool SetThreadDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr hDesktop);
    
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
    [DllImport("user32.dll")] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr hWnd, bool fAltTab);
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
    [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();

    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP   = 0x0004;

    public static void ListWindowsAndBringToro() {
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);
            IntPtr toroHwnd = IntPtr.Zero;

            EnumWindows((hWnd, lParam) => {
                StringBuilder title = new StringBuilder(256);
                GetWindowText(hWnd, title, 256);
                StringBuilder cls = new StringBuilder(256);
                GetClassName(hWnd, cls, 256);
                uint pid;
                GetWindowThreadProcessId(hWnd, out pid);

                if (IsWindowVisible(hWnd) && (title.ToString().Contains("Toro") || cls.ToString().Contains("Profit") || title.ToString().Contains("Profit"))) {
                    Console.WriteLine("FOUND PROFITCHART: hWnd=" + hWnd + " Cls=" + cls + " Title=" + title);
                    toroHwnd = hWnd;
                }
                return true;
            }, IntPtr.Zero);

            if (toroHwnd != IntPtr.Zero) {
                Console.WriteLine("BRINGING TORO TO FOREGROUND...");
                ShowWindow(toroHwnd, 3); // SW_MAXIMIZE
                Thread.Sleep(150);
                BringWindowToTop(toroHwnd);
                SetForegroundWindow(toroHwnd);
                SwitchToThisWindow(toroHwnd, true);
                Thread.Sleep(300);

                IntPtr fg = GetForegroundWindow();
                StringBuilder fgTitle = new StringBuilder(256);
                GetWindowText(fg, fgTitle, 256);
                Console.WriteLine("CURRENT FOREGROUND: hWnd=" + fg + " Title=" + fgTitle);
            } else {
                Console.WriteLine("TORO NOT FOUND IN ENUM");
            }
        });
        th.Start();
        th.Join();
        CloseDesktop(hDesk);
    }
}
