# Scan-Threads: Scan all windows across threads of profitchart.exe
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
using System.Collections.Generic;

public class ThreadWinScanner {
    public delegate bool EnumThreadDelegate(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern bool EnumThreadWindows(int dwThreadId, EnumThreadDelegate lpfn, IntPtr lParam);

    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Auto)]
    public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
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

    public static void ScanProcessThreads(int pid) {
        var proc = System.Diagnostics.Process.GetProcessById(pid);
        int total = 0;
        foreach (System.Diagnostics.ProcessThread th in proc.Threads) {
            EnumThreadWindows(th.Id, (hWnd, lParam) => {
                total++;
                StringBuilder title = new StringBuilder(256);
                GetWindowText(hWnd, title, 256);
                StringBuilder cls = new StringBuilder(256);
                GetClassName(hWnd, cls, 256);
                bool vis = IsWindowVisible(hWnd);
                RECT r;
                GetWindowRect(hWnd, out r);
                Console.WriteLine(string.Format("Thread {0} -> hWnd: {1}, Visible: {2}, Class: '{3}', Title: '{4}', Rect: ({5},{6},{7},{8})",
                    th.Id, hWnd, vis, cls, title, r.Left, r.Top, r.Right - r.Left, r.Bottom - r.Top));
                return true;
            }, IntPtr.Zero);
        }
        Console.WriteLine(string.Format("Total windows found: {0}", total));
    }
}
"@

$proc = Get-Process -Name "profitchart" -ErrorAction SilentlyContinue
if ($proc) {
    [ThreadWinScanner]::ScanProcessThreads($proc.Id)
} else {
    Write-Host "profitchart.exe not found"
}
