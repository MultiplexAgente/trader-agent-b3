Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
using System.Collections.Generic;

public class WindowTreeWalker {
    [DllImport("user32.dll")]
    public static extern IntPtr GetDesktopWindow();

    [DllImport("user32.dll")]
    public static extern IntPtr GetWindow(IntPtr hWnd, uint uCmd);

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll", CharSet = CharSet.Auto)]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll", CharSet = CharSet.Auto)]
    public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hWnd);

    public const uint GW_CHILD = 5;
    public const uint GW_HWNDNEXT = 2;

    public static void Walk(uint targetPid) {
        IntPtr hDesktop = GetDesktopWindow();
        IntPtr hWnd = GetWindow(hDesktop, GW_CHILD);
        int count = 0;
        while (hWnd != IntPtr.Zero) {
            uint pid;
            GetWindowThreadProcessId(hWnd, out pid);
            if (targetPid == 0 || pid == targetPid) {
                StringBuilder title = new StringBuilder(256);
                GetWindowText(hWnd, title, 256);
                StringBuilder cls = new StringBuilder(256);
                GetClassName(hWnd, cls, 256);
                bool vis = IsWindowVisible(hWnd);
                Console.WriteLine(string.Format("hWnd: {0} | PID: {1} | Vis: {2} | Cls: '{3}' | Title: '{4}'", hWnd, pid, vis, cls, title));
                count++;
            }
            hWnd = GetWindow(hWnd, GW_HWNDNEXT);
        }
        Console.WriteLine(string.Format("Done. Found {0} windows matching PID {1}", count, targetPid));
    }
}
"@

$proc = Get-Process -Name "profitchart" -ErrorAction SilentlyContinue
$pidToFind = if ($proc) { [uint32]$proc.Id } else { [uint32]0 }
[WindowTreeWalker]::Walk($pidToFind)
