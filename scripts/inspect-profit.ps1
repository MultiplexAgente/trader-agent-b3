Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
using System.Collections.Generic;

public class ProfitWindowInspector {
    public delegate bool EnumChildProc(IntPtr hWnd, IntPtr lParam);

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

    public static void Inspect(IntPtr mainHwnd) {
        RECT r;
        GetWindowRect(mainHwnd, out r);
        Console.WriteLine(string.Format("Main Window Rect: Left={0}, Top={1}, Right={2}, Bottom={3}, Width={4}, Height={5}",
            r.Left, r.Top, r.Right, r.Bottom, r.Right - r.Left, r.Bottom - r.Top));

        int childCount = 0;
        EnumChildWindows(mainHwnd, (hChild, lParam) => {
            childCount++;
            StringBuilder title = new StringBuilder(256);
            GetWindowText(hChild, title, 256);
            StringBuilder cls = new StringBuilder(256);
            GetClassName(hChild, cls, 256);
            bool vis = IsWindowVisible(hChild);
            RECT cr;
            GetWindowRect(hChild, out cr);
            string t = title.ToString();
            string c = cls.ToString();
            if (t.Length > 0 || c.Contains("Button") || c.Contains("Edit") || c.Contains("Static") || c.Contains("Chart") || c.Contains("Speed")) {
                Console.WriteLine(string.Format("Child hWnd {0} | Vis: {1} | Cls: '{2}' | Title: '{3}' | Rect: ({4},{5},{6},{7})",
                    hChild, vis, c, t, cr.Left, cr.Top, cr.Right - cr.Left, cr.Bottom - cr.Top));
            }
            return true;
        }, IntPtr.Zero);
        Console.WriteLine("Total child windows: " + childCount);
    }
}
"@

$mainHwnd = [IntPtr]132794
[ProfitWindowInspector]::Inspect($mainHwnd)
