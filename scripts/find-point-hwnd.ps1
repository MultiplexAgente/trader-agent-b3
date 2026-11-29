Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public class PointHwndFinder {
    [DllImport("user32.dll")]
    public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);

    [DllImport("user32.dll")]
    public static extern bool SetThreadDesktop(IntPtr hDesktop);

    [DllImport("user32.dll")]
    public static extern bool CloseDesktop(IntPtr hDesktop);

    [StructLayout(LayoutKind.Sequential)]
    public struct POINT {
        public int X;
        public int Y;
    }

    [DllImport("user32.dll")]
    public static extern IntPtr WindowFromPoint(POINT Point);

    [DllImport("user32.dll", CharSet = CharSet.Auto)]
    public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

    [DllImport("user32.dll", CharSet = CharSet.Auto)]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    public static void Find(int x, int y) {
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);
            POINT pt = new POINT { X = x, Y = y };
            IntPtr targetHwnd = WindowFromPoint(pt);
            StringBuilder cls = new StringBuilder(256);
            GetClassName(targetHwnd, cls, 256);
            StringBuilder title = new StringBuilder(256);
            GetWindowText(targetHwnd, title, 256);
            RECT r;
            GetWindowRect(targetHwnd, out r);
            Console.WriteLine(string.Format("At ({0}, {1}) -> hWnd: {2} | Cls: '{3}' | Title: '{4}' | Rect: ({5}, {6}, {7}x{8})",
                x, y, targetHwnd, cls.ToString(), title.ToString(), r.Left, r.Top, r.Right - r.Left, r.Bottom - r.Top));
        });
        th.Start();
        th.Join();
        CloseDesktop(hDesk);
    }
}
"@

Write-Host "Verificando controle em C Mercado (1148, 361):"
[PointHwndFinder]::Find(1148, 361)

Write-Host "Verificando controle em V Mercado (1213, 356):"
[PointHwndFinder]::Find(1213, 356)

Write-Host "Verificando controle em Cancelar + Zerar (1186, 436):"
[PointHwndFinder]::Find(1186, 436)
