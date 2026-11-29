Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$imgPath = 'C:\Users\antho\.gemini\antigravity\brain\b8b98196-f2a1-4b24-971d-7ade9016ee07\.user_uploaded\media_1795988073701_1588e60b.jpg'
$img = [System.Drawing.Image]::FromFile($imgPath)

[PSCustomObject]@{
    ScreenWidth = $bounds.Width
    ScreenHeight = $bounds.Height
    ImgWidth = $img.Width
    ImgHeight = $img.Height
} | ConvertTo-Json

$img.Dispose()
