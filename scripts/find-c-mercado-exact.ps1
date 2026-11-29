Add-Type -ReferencedAssemblies "System.Drawing" @"
using System;
using System.Drawing;

public class PixelFinder {
    public static void Scan(string path) {
        using (Bitmap bmp = new Bitmap(path)) {
            Console.WriteLine("Image dimensions: " + bmp.Width + "x" + bmp.Height);
            
            // Check bounding box of C Mercado (orange) around X: 1100-1200, Y: 300-420
            int minX = int.MaxValue, maxX = int.MinValue;
            int minY = int.MaxValue, maxY = int.MinValue;
            int count = 0;

            for (int y = 250; y < 450; y++) {
                for (int x = 1100; x < 1200; x++) {
                    Color c = bmp.GetPixel(x, y);
                    // Orange button C Mercado: high R, medium G, low B
                    if (c.R > 220 && c.G > 140 && c.G < 200 && c.B < 60) {
                        if (x < minX) minX = x;
                        if (x > maxX) maxX = x;
                        if (y < minY) minY = y;
                        if (y > maxY) maxY = y;
                        count++;
                    }
                }
            }

            Console.WriteLine(string.Format("C Mercado Orange Pixels Found: {0}", count));
            if (count > 0) {
                int centerX = (minX + maxX) / 2;
                int centerY = (minY + maxY) / 2;
                Console.WriteLine(string.Format("Bounding Box: X=[{0} to {1}], Y=[{2} to {3}]", minX, maxX, minY, maxY));
                Console.WriteLine(string.Format("EXACT CENTER OF C MERCADO: ({0}, {1})", centerX, centerY));
            }
        }
    }
}
"@

[PixelFinder]::Scan("D:\Desenvolvimento\Projetos\trader-agent-b3\screenshots\toro_preview.png")
