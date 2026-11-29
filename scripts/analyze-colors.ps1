Add-Type -ReferencedAssemblies "System.Drawing" @"
using System;
using System.Drawing;

public class ColorAnalyzer {
    public static void Analyze(string path) {
        using (Bitmap bmp = new Bitmap(path)) {
            Console.WriteLine("Image dimensions: " + bmp.Width + "x" + bmp.Height);
            for (int y = 5; y < bmp.Height; y += 15) {
                for (int x = 10; x < bmp.Width; x += 30) {
                    Color c = bmp.GetPixel(x, y);
                    Console.WriteLine(string.Format("({0}, {1}) -> R:{2} G:{3} B:{4} [Hex: #{2:X2}{3:X2}{4:X2}]", x, y, c.R, c.G, c.B));
                }
            }
        }
    }
}
"@

[ColorAnalyzer]::Analyze("D:\Desenvolvimento\Projetos\trader-agent-b3\screenshots\chart_trading_panel.png")
