Add-Type -AssemblyName System.Drawing
$bmp = [System.Drawing.Bitmap]::FromFile('D:\Desenvolvimento\Projetos\trader-agent-b3\proof-1920.png')

# V Mercado (Verde: G > 120, R < 100, B < 100)
$vMinX = 9999; $vMaxX = 0; $vMinY = 9999; $vMaxY = 0;
# Cancelar ordens + Zerar (Vermelho: R > 180, G < 80, B < 80)
$zMinX = 9999; $zMaxX = 0; $zMinY = 9999; $zMaxY = 0;

for ($x = 1600; $x -lt 1900; $x++) {
    for ($y = 450; $y -lt 720; $y++) {
        $c = $bmp.GetPixel($x, $y)
        if ($c.G -gt 130 -and $c.R -lt 80 -and $c.B -lt 80) {
            if ($x -lt $vMinX) { $vMinX = $x }
            if ($x -gt $vMaxX) { $vMaxX = $x }
            if ($y -lt $vMinY) { $vMinY = $y }
            if ($y -gt $vMaxY) { $vMaxY = $y }
        }
        if ($c.R -gt 180 -and $c.G -lt 80 -and $c.B -lt 80) {
            if ($x -lt $zMinX) { $zMinX = $x }
            if ($x -gt $zMaxX) { $zMaxX = $x }
            if ($y -lt $zMinY) { $zMinY = $y }
            if ($y -gt $zMaxY) { $zMaxY = $y }
        }
    }
}

$bmp.Dispose()

Write-Output "V Mercado Box: X=[$vMinX, $vMaxX] Y=[$vMinY, $vMaxY] Center: ($([int](($vMinX + $vMaxX)/2)), $([int](($vMinY + $vMaxY)/2)))"
Write-Output "Zerar Box: X=[$zMinX, $zMaxX] Y=[$zMinY, $zMaxY] Center: ($([int](($zMinX + $zMaxX)/2)), $([int](($zMinY + $zMaxY)/2)))"
