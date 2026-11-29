Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
using System.Collections.Generic;

public class InputDesktopWalker {
    public delegate bool EnumDesktopWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);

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

    public const uint GENERIC_ALL = 0x10000000;

    public static void Scan() {
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF); // DESKTOP_ALL
        if (hDesk == IntPtr.Zero) {
            Console.WriteLine("Could not open input desktop");
            return;
        }
        Console.WriteLine("Input Desktop opened: " + hDesk);
        int count = 0;
        EnumDesktopWindows(hDesk, (hWnd, lParam) => {
            uint pid;
            GetWindowThreadProcessId(hWnd, out pid);
            StringBuilder sbTitle = new StringBuilder(256);
            GetWindowText(hWnd, sbTitle, 256);
            StringBuilder sbCls = new StringBuilder(256);
            GetClassName(hWnd, sbCls, 256);
            bool vis = IsWindowVisible(hWnd);
            string title = sbTitle.ToString();
            string cls = sbCls.ToString();
            if (title.Length > 0 || cls.Contains("Profit") || cls.Contains("Toro") || pid == 11820) {
                Console.WriteLine(string.Format("PID {0} | hWnd: {1} | Vis: {2} | Cls: '{3}' | Title: '{4}'", pid, hWnd, vis, cls, title));
            }
            count++;
            return true;
        }, IntPtr.Zero);
        Console.WriteLine("Total windows inspected: " + count);
    }
}
"@
[InputDesktopWalker]::Scan()
