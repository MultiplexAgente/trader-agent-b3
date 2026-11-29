# Scan-Windows: Detecção profunda de todas as janelas do Toro Trader / ProfitChart
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
using System.Collections.Generic;

public class Win32Scanner {
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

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

    public class WindowInfo {
        public long Handle { get; set; }
        public uint ProcessId { get; set; }
        public string Title { get; set; }
        public string ClassName { get; set; }
        public bool Visible { get; set; }
        public int Left { get; set; }
        public int Top { get; set; }
        public int Width { get; set; }
        public int Height { get; set; }
    }

    public static List<WindowInfo> Scan(uint targetPid) {
        var list = new List<WindowInfo>();
        EnumWindows((hWnd, lParam) => {
            uint pid;
            GetWindowThreadProcessId(hWnd, out pid);
            if (targetPid == 0 || pid == targetPid) {
                StringBuilder title = new StringBuilder(512);
                GetWindowText(hWnd, title, 512);
                StringBuilder cls = new StringBuilder(512);
                GetClassName(hWnd, cls, 512);
                bool visible = IsWindowVisible(hWnd);
                RECT r;
                GetWindowRect(hWnd, out r);

                list.Add(new WindowInfo {
                    Handle = hWnd.ToInt64(),
                    ProcessId = pid,
                    Title = title.ToString(),
                    ClassName = cls.ToString(),
                    Visible = visible,
                    Left = r.Left,
                    Top = r.Top,
                    Width = r.Right - r.Left,
                    Height = r.Bottom - r.Top
                });
            }
            return true;
        }, IntPtr.Zero);
        return list;
    }
}
"@

$profitProcs = Get-Process -Name "profitchart" -ErrorAction SilentlyContinue
$targetPid = if ($profitProcs) { [uint32]$profitProcs[0].Id } else { [uint32]0 }

$windows = [Win32Scanner]::Scan($targetPid)

$results = @{
    ProfitchartRunning = ($profitProcs -ne $null)
    ProfitchartPid = $targetPid
    TotalWindows = $windows.Count
    Windows = $windows
}

$results | ConvertTo-Json -Depth 4
