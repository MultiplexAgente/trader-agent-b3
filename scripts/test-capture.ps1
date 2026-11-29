Add-Type -ReferencedAssemblies "System.Drawing" @"
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Threading;

public class ScreenShooter {
    [DllImport("user32.dll")]
    public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);

    [DllImport("user32.dll")]
    public static extern bool SetThreadDesktop(IntPtr hDesktop);

    [DllImport("user32.dll")]
    public static extern bool CloseDesktop(IntPtr hDesktop);

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("user32.dll")]
    public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);

    public static bool CaptureWindow(IntPtr hWnd, string outputPath) {
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        bool success = false;

        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);
            RECT r;
            GetWindowRect(hWnd, out r);
            int width = r.Right - r.Left;
            int height = r.Bottom - r.Top;
            if (width <= 0 || height <= 0) {
                width = 1278;
                height = 680;
            }

            using (Bitmap bmp = new Bitmap(width, height, PixelFormat.Format32bppArgb)) {
                using (Graphics g = Graphics.FromImage(bmp)) {
                    IntPtr hdc = g.GetHdc();
                    bool pwOk = PrintWindow(hWnd, hdc, 2);
                    g.ReleaseHdc(hdc);

                    if (!pwOk) {
                        try {
                            g.CopyFromScreen(r.Left, r.Top, 0, 0, new Size(width, height), CopyPixelOperation.SourceCopy);
                        } catch {}
                    }
                }
                bmp.Save(outputPath, ImageFormat.Png);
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

$outDir = "D:\Desenvolvimento\Projetos\trader-agent-b3\screenshots"
if (!(Test-Path $outDir)) { New-Item -ItemType Directory -Path $outDir -Force }
$outFile = "$outDir\toro_preview.png"

$ok = [ScreenShooter]::CaptureWindow([IntPtr]132794, $outFile)
Write-Host "Capture result: $ok -> $outFile (Exists: $(Test-Path $outFile), Size: $((Get-Item $outFile -ErrorAction SilentlyContinue).Length))"
