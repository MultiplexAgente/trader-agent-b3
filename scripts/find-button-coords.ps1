Add-Type -AssemblyName System.Drawing
$bmp = [System.Drawing.Bitmap]::FromFile('D:\Desenvolvimento\Projetos\trader-agent-b3\screenshots\before_trade.png')

$cMinX = 9999; $cMaxX = 0; $cMinY = 9999; $cMaxY = 0;
$zMinX = 9999; $zMaxX = 0; $zMinY = 9999; $zMaxY = 0;

for ($x = 800; $x -lt 1100; $x++) {
    for ($y = 480; $y -lt 680; $y++) {
        $c = $bmp.GetPixel($x, $y)
        # C Mercado (Laranja/Amarelo: R > 220, G > 150, B < 60)
        if ($c.R -gt 220 -and $c.G -gt 150 -and $c.B -lt 60) {
            if ($x -lt $cMinX) { $cMinX = $x }
            if ($x -gt $cMaxX) { $cMaxX = $x }
            if ($y -lt $cMinY) { $cMinY = $y }
            if ($y -gt $cMaxY) { $cMaxY = $y }
        }
        # Zerar (Vermelho: R > 200, G < 60, B < 60)
        if ($c.R -gt 200 -and $c.G -lt 60 -and $c.B -lt 60) {
            if ($x -lt $zMinX) { $zMinX = $x }
            if ($x -gt $zMaxX) { $zMaxX = $x }
            if ($y -lt $zMinY) { $zMinY = $y }
            if ($y -gt $zMaxY) { $zMaxY = $y }
        }
    }
}
$bmp.Dispose()
Write-Output "C Mercado Box: X=[$cMinX, $cMaxX] Y=[$cMinY, $cMaxY] Center: ($([int](($cMinX + $cMaxX)/2)), $([int](($cMinY + $cMaxY)/2)))"
Write-Output "Zerar Box: X=[$zMinX, $zMaxX] Y=[$zMinY, $zMaxY] Center: ($([int](($zMinX + $zMaxX)/2)), $([int](($zMinY + $zMaxY)/2)))"
