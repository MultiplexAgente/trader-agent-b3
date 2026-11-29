Add-Type -ReferencedAssemblies "System.Drawing" @"
using System;
using System.Drawing;

public class AllButtonsFinder {
    public static void Scan(string path) {
        using (Bitmap bmp = new Bitmap(path)) {
            // V Mercado (green): X around 1180-1270, Y: 330-390
            int minX_V = int.MaxValue, maxX_V = int.MinValue, minY_V = int.MaxValue, maxY_V = int.MinValue, countV = 0;
            // Zerar (red): X around 1100-1270, Y: 420-470
            int minX_Z = int.MaxValue, maxX_Z = int.MinValue, minY_Z = int.MaxValue, maxY_Z = int.MinValue, countZ = 0;

            for (int y = 300; y < 500; y++) {
                for (int x = 1100; x < 1270; x++) {
                    Color c = bmp.GetPixel(x, y);
                    // Green: V Mercado
                    if (c.R < 60 && c.G > 140 && c.B < 100) {
                        if (x < minX_V) minX_V = x; if (x > maxX_V) maxX_V = x;
                        if (y < minY_V) minY_V = y; if (y > maxY_V) maxY_V = y;
                        countV++;
                    }
                    // Red: Cancelar ordens + Zerar
                    if (c.R > 180 && c.G < 70 && c.B < 70) {
                        if (x < minX_Z) minX_Z = x; if (x > maxX_Z) maxX_Z = x;
                        if (y < minY_Z) minY_Z = y; if (y > maxY_Z) maxY_Z = y;
                        countZ++;
                    }
                }
            }

            if (countV > 0) {
                Console.WriteLine(string.Format("V MERCADO: Center ({0}, {1}) | Box: [{2}-{3}, {4}-{5}]",
                    (minX_V + maxX_V)/2, (minY_V + maxY_V)/2, minX_V, maxX_V, minY_V, maxY_V));
            }
            if (countZ > 0) {
                Console.WriteLine(string.Format("CANCELAR + ZERAR: Center ({0}, {1}) | Box: [{2}-{3}, {4}-{5}]",
                    (minX_Z + maxX_Z)/2, (minY_Z + maxY_Z)/2, minX_Z, maxX_Z, minY_Z, maxY_Z));
            }
        }
    }
}
"@

[AllButtonsFinder]::Scan("D:\Desenvolvimento\Projetos\trader-agent-b3\screenshots\toro_preview.png")
