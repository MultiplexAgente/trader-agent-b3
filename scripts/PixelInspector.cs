using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Threading;

public class PixelInspector {
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);
    [DllImport("user32.dll")] public static extern bool SetThreadDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr hDesktop);

    public static void Inspect(int x, int y) {
        SetProcessDPIAware();
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);
            using (Bitmap bmp = new Bitmap(1920, 1080)) {
                using (Graphics g = Graphics.FromImage(bmp)) {
                    g.CopyFromScreen(0, 0, 0, 0, new Size(1920, 1080));
                }
                Color c = bmp.GetPixel(x, y);
                Console.WriteLine("Pixel at (" + x + "," + y + "): R=" + c.R + " G=" + c.G + " B=" + c.B + " Hex=" + c.Name);

                // Imprime uma vizinhança de 5x5 ao redor de (x, y)
                Console.WriteLine("--- Vizinhos em X de " + (x-20) + " a " + (x+20) + " ---");
                for (int dx = -40; dx <= 40; dx += 10) {
                    Color cn = bmp.GetPixel(x + dx, y);
                    Console.WriteLine("Offset X=" + dx + " (" + (x+dx) + "," + y + "): R=" + cn.R + " G=" + cn.G + " B=" + cn.B);
                }
            }
        });
        th.Start();
        th.Join();
        CloseDesktop(hDesk);
    }
}
