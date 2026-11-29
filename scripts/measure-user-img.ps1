Add-Type -AssemblyName System.Drawing
$path = "C:/Users/antho/.gemini/antigravity/brain/b8b98196-f2a1-4b24-971d-7ade9016ee07/.user_uploaded/media_1795991506210_3063dfc8.jpg"
$bmp = [System.Drawing.Bitmap]::FromFile($path)
Write-Output "Image Size: $($bmp.Width) x $($bmp.Height)"

# Detecta botão C Mercado (Laranja) e V Mercado (Verde)
$cMinX = 9999; $cMaxX = 0; $cMinY = 9999; $cMaxY = 0
$vMinX = 9999; $vMaxX = 0; $vMinY = 9999; $vMaxY = 0

for ($x = [int]($bmp.Width * 0.75); $x -lt $bmp.Width; $x++) {
    for ($y = [int]($bmp.Height * 0.3); $y -lt [int]($bmp.Height * 0.8); $y++) {
        $pixel = $bmp.GetPixel($x, $y)
        # Laranja (C Mercado): R > 200, G ~ 150..190, B < 60
        if ($pixel.R -gt 210 -and $pixel.G -gt 130 -and $pixel.G -lt 200 -and $pixel.B -lt 60) {
            if ($x -lt $cMinX) { $cMinX = $x }
            if ($x -gt $cMaxX) { $cMaxX = $x }
            if ($y -lt $cMinY) { $cMinY = $y }
            if ($y -gt $cMaxY) { $cMaxY = $y }
        }
        # Verde (V Mercado): G > 130, R < 80, B < 80
        if ($pixel.G -gt 130 -and $pixel.R -lt 80 -and $pixel.B -lt 80) {
            if ($x -lt $vMinX) { $vMinX = $x }
            if ($x -gt $vMaxX) { $vMaxX = $x }
            if ($y -lt $vMinY) { $vMinY = $y }
            if ($y -gt $vMaxY) { $vMaxY = $y }
        }
    }
}

$bmp.Dispose()

Write-Output "C Mercado Box: X=[$cMinX, $cMaxX] Y=[$cMinY, $cMaxY] Center: ($([int](($cMinX + $cMaxX)/2)), $([int](($cMinY + $cMaxY)/2)))"
Write-Output "V Mercado Box: X=[$vMinX, $vMaxX] Y=[$vMinY, $vMaxY] Center: ($([int](($vMinX + $vMaxX)/2)), $([int](($vMinY + $vMaxY)/2)))"
