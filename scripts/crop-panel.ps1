Add-Type -ReferencedAssemblies "System.Drawing" @"
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Threading;

public class PanelCropper {
    [DllImport("user32.dll")]
    public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);

    [DllImport("user32.dll")]
    public static extern bool SetThreadDesktop(IntPtr hDesktop);

    [DllImport("user32.dll")]
    public static extern bool CloseDesktop(IntPtr hDesktop);

    [DllImport("user32.dll")]
    public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);

    public static void Crop(IntPtr hWnd, string outputPath) {
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);
            using (Bitmap bmp = new Bitmap(168, 129, PixelFormat.Format32bppArgb)) {
                using (Graphics g = Graphics.FromImage(bmp)) {
                    IntPtr hdc = g.GetHdc();
                    bool pwOk = PrintWindow(hWnd, hdc, 2);
                    g.ReleaseHdc(hdc);
                }
                bmp.Save(outputPath, ImageFormat.Png);
            }
        });
        th.Start();
        th.Join();
        CloseDesktop(hDesk);
    }
}
"@

$outFile = "D:\Desenvolvimento\Projetos\trader-agent-b3\screenshots\chart_trading_panel.png"
[PanelCropper]::Crop([IntPtr]198362, $outFile)
Write-Host "Panel cropped. Size: $((Get-Item $outFile).Length)"
