using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Threading;

public class OrangeFinder {
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);
    [DllImport("user32.dll")] public static extern bool SetThreadDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr hDesktop);

    public static void FindAll() {
        SetProcessDPIAware();
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);
            using (Bitmap bmp = new Bitmap(1920, 1080)) {
                using (Graphics g = Graphics.FromImage(bmp)) {
                    g.CopyFromScreen(0, 0, 0, 0, new Size(1920, 1080));
                }

                int minX = 9999, maxX = 0, minY = 9999, maxY = 0;
                int count = 0;

                for (int y = 0; y < 1080; y++) {
                    for (int x = 0; x < 1920; x++) {
                        Color c = bmp.GetPixel(x, y);
                        // Laranja do botão C Mercado: R > 215, G entre 145 e 195, B < 55
                        if (c.R > 215 && c.G > 145 && c.G < 195 && c.B < 55) {
                            if (x < minX) minX = x;
                            if (x > maxX) maxX = x;
                            if (y < minY) minY = y;
                            if (y > maxY) maxY = y;
                            count++;
                        }
                    }
                }

                if (count > 0) {
                    Console.WriteLine("ORANGE FOUND: Count=" + count + " X=[" + minX + "," + maxX + "] Y=[" + minY + "," + maxY + "] Center=(" + ((minX+maxX)/2) + "," + ((minY+maxY)/2) + ")");
                } else {
                    Console.WriteLine("NO ORANGE PIXELS FOUND ON THE ENTIRE SCREEN!");
                }
            }
        });
        th.Start();
        th.Join();
        CloseDesktop(hDesk);
    }
}
