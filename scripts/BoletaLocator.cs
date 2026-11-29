using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Threading;

public class BoletaLocator {
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);
    [DllImport("user32.dll")] public static extern bool SetThreadDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr hDesktop);

    public static void Locate() {
        SetProcessDPIAware();
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);
            using (Bitmap bmp = new Bitmap(1920, 1080)) {
                using (Graphics g = Graphics.FromImage(bmp)) {
                    g.CopyFromScreen(0, 0, 0, 0, new Size(1920, 1080));
                }

                // Salva a tela inteira atual para análise imediata
                bmp.Save("D:\\Desenvolvimento\\Projetos\\trader-agent-b3\\current-screen-live.png", System.Drawing.Imaging.ImageFormat.Png);

                // Procura na lateral direita (X > 1500)
                int minX = 9999, maxX = 0, minY = 9999, maxY = 0;
                int count = 0;

                for (int y = 400; y < 800; y++) {
                    for (int x = 1500; x < 1920; x++) {
                        Color c = bmp.GetPixel(x, y);
                        // Laranja exato do botão C Mercado: R > 220, G entre 150 e 195, B < 40
                        if (c.R > 220 && c.G > 150 && c.G < 195 && c.B < 40) {
                            if (x < minX) minX = x;
                            if (x > maxX) maxX = x;
                            if (y < minY) minY = y;
                            if (y > maxY) maxY = y;
                            count++;
                        }
                    }
                }

                Console.WriteLine("BOLETA ORANGE (X>1500): Count=" + count + " X=[" + minX + "," + maxX + "] Y=[" + minY + "," + maxY + "]");
                if (count > 0) {
                    Console.WriteLine("EXACT C MERCADO CENTER: (" + ((minX+maxX)/2) + ", " + ((minY+maxY)/2) + ")");
                }
            }
        });
        th.Start();
        th.Join();
        CloseDesktop(hDesk);
    }
}
