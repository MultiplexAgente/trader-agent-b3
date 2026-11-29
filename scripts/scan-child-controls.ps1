Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
using System.Threading;
using System.Collections.Generic;

public class ChildScanner {
    public delegate bool EnumChildProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);

    [DllImport("user32.dll")]
    public static extern bool SetThreadDesktop(IntPtr hDesktop);

    [DllImport("user32.dll")]
    public static extern bool CloseDesktop(IntPtr hDesktop);

    [DllImport("user32.dll")]
    public static extern bool EnumChildWindows(IntPtr hWndParent, EnumChildProc lpEnumFunc, IntPtr lParam);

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

    public static void ScanChildren(IntPtr parentHwnd) {
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);
            int count = 0;
            EnumChildWindows(parentHwnd, (hWnd, lParam) => {
                count++;
                StringBuilder title = new StringBuilder(256);
                GetWindowText(hWnd, title, 256);
                StringBuilder cls = new StringBuilder(256);
                GetClassName(hWnd, cls, 256);
                RECT r;
                GetWindowRect(hWnd, out r);
                bool vis = IsWindowVisible(hWnd);
                string t = title.ToString();
                string c = cls.ToString();
                if (vis || t.Length > 0 || c.Contains("Button") || c.Contains("Edit") || c.Contains("Chart")) {
                    Console.WriteLine(string.Format("Child hWnd {0} | Vis: {1} | Cls: '{2}' | Title: '{3}' | Rect: ({4},{5},{6}x{7})",
                        hWnd, vis, c, t, r.Left, r.Top, r.Right - r.Left, r.Bottom - r.Top));
                }
                return true;
            }, IntPtr.Zero);
            Console.WriteLine("Total children found: " + count);
        });
        th.Start();
        th.Join();
        CloseDesktop(hDesk);
    }
}
"@

$mainHwnd = [IntPtr]132794
[ChildScanner]::ScanChildren($mainHwnd)
