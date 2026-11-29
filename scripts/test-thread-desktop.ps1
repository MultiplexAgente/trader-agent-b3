Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
using System.Threading;

public class DesktopHelper {
    public delegate bool EnumDesktopWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);

    [DllImport("user32.dll")]
    public static extern bool SetThreadDesktop(IntPtr hDesktop);

    [DllImport("user32.dll")]
    public static extern bool CloseDesktop(IntPtr hDesktop);

    [DllImport("user32.dll")]
    public static extern bool EnumDesktopWindows(IntPtr hDesktop, EnumDesktopWindowsProc lpfn, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll", CharSet = CharSet.Auto)]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll", CharSet = CharSet.Auto)]
    public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hWnd);

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    public static void RunOnFreshThread() {
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        Console.WriteLine("OpenInputDesktop: " + hDesk);

        Thread th = new Thread(() => {
            bool ok = SetThreadDesktop(hDesk);
            Console.WriteLine("New thread SetThreadDesktop: " + ok);

            EnumDesktopWindows(hDesk, (hWnd, lParam) => {
                uint pid;
                GetWindowThreadProcessId(hWnd, out pid);
                if (pid == 11820) {
                    StringBuilder title = new StringBuilder(256);
                    GetWindowText(hWnd, title, 256);
                    StringBuilder cls = new StringBuilder(256);
                    GetClassName(hWnd, cls, 256);
                    RECT r;
                    GetWindowRect(hWnd, out r);
                    bool vis = IsWindowVisible(hWnd);
                    Console.WriteLine(string.Format("Toro hWnd {0} | Vis: {1} | Cls: '{2}' | Title: '{3}' | Rect: ({4},{5},{6}x{7})",
                        hWnd, vis, cls, title, r.Left, r.Top, r.Right - r.Left, r.Bottom - r.Top));
                }
                return true;
            }, IntPtr.Zero);
        });
        th.Start();
        th.Join();
        CloseDesktop(hDesk);
    }
}
"@

[DesktopHelper]::RunOnFreshThread()
