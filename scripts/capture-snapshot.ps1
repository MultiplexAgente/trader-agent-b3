param(
    [string]$OutFile = "D:\Desenvolvimento\Projetos\trader-agent-b3\screenshots\toro_preview_2.png"
)

Add-Type -ReferencedAssemblies "System.Drawing" @"
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Threading;

public class WindowCapturer {
    [DllImport("user32.dll")] public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);
    [DllImport("user32.dll")] public static extern bool SetThreadDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);

    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, System.Text.StringBuilder lpString, int nMaxCount);
    [DllImport("user32.dll")] public static extern int GetClassName(IntPtr hWnd, System.Text.StringBuilder lpString, int nMaxCount);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    public static IntPtr FindToroWindow() {
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        IntPtr result = IntPtr.Zero;
        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);
            EnumWindows((hWnd, lParam) => {
                var title = new System.Text.StringBuilder(256);
                GetWindowText(hWnd, title, 256);
                var cls = new System.Text.StringBuilder(256);
                GetClassName(hWnd, cls, 256);
                if (IsWindowVisible(hWnd) && (title.ToString().Contains("Toro") || cls.ToString().Contains("Profit"))) {
                    result = hWnd;
                }
                return true;
            }, IntPtr.Zero);
        });
        th.Start();
        th.Join();
        CloseDesktop(hDesk);
        return result;
    }

    public static bool Capture(string path) {
        IntPtr hWnd = FindToroWindow();
        if (hWnd == IntPtr.Zero) return false;

        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        bool success = false;
        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);
            RECT r;
            GetWindowRect(hWnd, out r);
            int w = r.Right - r.Left;
            int h = r.Bottom - r.Top;
            if (w <= 0 || h <= 0) return;

            using (Bitmap bmp = new Bitmap(w, h, PixelFormat.Format32bppArgb)) {
                using (Graphics g = Graphics.FromImage(bmp)) {
                    IntPtr hdc = g.GetHdc();
                    PrintWindow(hWnd, hdc, 2);
                    g.ReleaseHdc(hdc);
                }
                bmp.Save(path, ImageFormat.Png);
                success = true;
            }
        });
        th.Start();
        th.Join();
        CloseDesktop(hDesk);
        return success;
    }
}
"@

$dir = [System.IO.Path]::GetDirectoryName($OutFile)
if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force }
$res = [WindowCapturer]::Capture($OutFile)
Write-Output "Capture success: $res -> $OutFile"
