Add-Type -ReferencedAssemblies "System.Drawing" @"
using System;
using System.Drawing;

public class ImageButtonLocator {
    public static void Locate(string imgPath) {
        using (Bitmap bmp = new Bitmap(imgPath)) {
            Console.WriteLine("Image size: " + bmp.Width + "x" + bmp.Height);
            
            // Search in right 25% of the image (X from bmp.Width * 0.75 to bmp.Width)
            int startX = (int)(bmp.Width * 0.75);
            int startY = (int)(bmp.Height * 0.35);
            int endY = (int)(bmp.Height * 0.75);

            // Find orange/yellow (C Mercado) and green (V Mercado) and red (Zerar)
            // Orange: high R, medium G, low B (e.g. R > 200, G between 100 and 180, B < 60)
            // Green: low R, high G, low B (e.g. R < 100, G > 120, B < 100)
            // Red: high R, low G, low B (e.g. R > 180, G < 80, B < 80)

            int buyXSum = 0, buyYSum = 0, buyCount = 0;
            int sellXSum = 0, sellYSum = 0, sellCount = 0;
            int zerarXSum = 0, zerarYSum = 0, zerarCount = 0;

            for (int y = startY; y < endY; y++) {
                for (int x = startX; x < bmp.Width; x++) {
                    Color c = bmp.GetPixel(x, y);
                    
                    // C Mercado (Orange button)
                    if (c.R > 210 && c.G > 130 && c.G < 190 && c.B < 60) {
                        buyXSum += x;
                        buyYSum += y;
                        buyCount++;
                    }
                    // V Mercado (Green button)
                    else if (c.R < 60 && c.G > 140 && c.B < 100) {
                        sellXSum += x;
                        sellYSum += y;
                        sellCount++;
                    }
                    // Cancelar + Zerar (Red button)
                    else if (c.R > 180 && c.G < 70 && c.B < 70) {
                        zerarXSum += x;
                        zerarYSum += y;
                        zerarCount++;
                    }
                }
            }

            Console.WriteLine(string.Format("Image Coords (1024x576):"));
            if (buyCount > 0) {
                int bx = buyXSum / buyCount;
                int by = buyYSum / buyCount;
                Console.WriteLine(string.Format("  -> C Mercado (Orange): ({0}, {1}) [Count: {2}]", bx, by, buyCount));
                // Scale to 1280x720:
                double scaleX = 1280.0 / bmp.Width;
                double scaleY = 720.0 / bmp.Height;
                Console.WriteLine(string.Format("  -> Scaled to 1280x720: ({0:F0}, {1:F0})", bx * scaleX, by * scaleY));
            }
            if (sellCount > 0) {
                int sx = sellXSum / sellCount;
                int sy = sellYSum / sellCount;
                Console.WriteLine(string.Format("  -> V Mercado (Green): ({0}, {1}) [Count: {2}]", sx, sy, sellCount));
                double scaleX = 1280.0 / bmp.Width;
                double scaleY = 720.0 / bmp.Height;
                Console.WriteLine(string.Format("  -> Scaled to 1280x720: ({0:F0}, {1:F0})", sx * scaleX, sy * scaleY));
            }
            if (zerarCount > 0) {
                int zx = zerarXSum / zerarCount;
                int zy = zerarYSum / zerarCount;
                Console.WriteLine(string.Format("  -> Cancelar ordens + Zerar (Red): ({0}, {1}) [Count: {2}]", zx, zy, zerarCount));
                double scaleX = 1280.0 / bmp.Width;
                double scaleY = 720.0 / bmp.Height;
                Console.WriteLine(string.Format("  -> Scaled to 1280x720: ({0:F0}, {1:F0})", zx * scaleX, zy * scaleY));
            }
        }
    }
}
"@

$imgPath = 'C:\Users\antho\.gemini\antigravity\brain\b8b98196-f2a1-4b24-971d-7ade9016ee07\.user_uploaded\media_1795988073701_1588e60b.jpg'
[ImageButtonLocator]::Locate($imgPath)
