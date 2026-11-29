# Scan-Visible: List all visible top-level windows on the desktop
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
using System.Collections.Generic;

public class DesktopScanner {
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool IsWindowVisible(IntPtr hWnd);

    public static void ListVisible() {
        EnumWindows((hWnd, lParam) => {
            if (IsWindowVisible(hWnd)) {
                StringBuilder sb = new StringBuilder(256);
                GetWindowText(hWnd, sb, 256);
                string title = sb.ToString();
                if (!string.IsNullOrWhiteSpace(title)) {
                    uint pid;
                    GetWindowThreadProcessId(hWnd, out pid);
                    try {
                        var p = System.Diagnostics.Process.GetProcessById((int)pid);
                        Console.WriteLine(string.Format("PID {0} ({1}) | hWnd {2} | Title: '{3}'", pid, p.ProcessName, hWnd, title));
                    } catch {}
                }
            }
            return true;
        }, IntPtr.Zero);
    }
}
"@

[DesktopScanner]::ListVisible()
