Add-Type -AssemblyName System.Drawing
$full = [System.Drawing.Bitmap]::FromFile('D:\Desenvolvimento\Projetos\trader-agent-b3\menu-shot.png')

$minY = 9999; $maxY = 0; $minX = 9999; $maxX = 0
for ($y = 25; $y -lt 1000; $y++) {
    for ($x = 200; $x -lt 500; $x++) {
        $c = $full.GetPixel($x, $y)
        # Borda ou fundo do menu
        if ($c.R -gt 32 -and $c.R -lt 48 -and $c.G -gt 34 -and $c.G -lt 50 -and $c.B -gt 38 -and $c.B -lt 55) {
            if ($x -lt $minX) { $minX = $x }
            if ($x -gt $maxX) { $maxX = $x }
            if ($y -lt $minY) { $minY = $y }
            if ($y -gt $maxY) { $maxY = $y }
        }
    }
}
$full.Dispose()
Write-Output "Menu Box: X=[$minX, $maxX] Y=[$minY, $maxY]"
