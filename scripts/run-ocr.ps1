param(
    [string]$ImagePath = "D:\Desenvolvimento\Projetos\trader-agent-b3\screenshots\toro_preview_2.png",
    [int]$CropX = 0,
    [int]$CropY = 0,
    [int]$CropW = 0,
    [int]$CropH = 0
)

Add-Type -AssemblyName System.Runtime.WindowsRuntime
Add-Type -AssemblyName System.Drawing

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { 
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' 
})[0]

function Await($WinRtTask, $ResultType) {
    $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
    $netTask = $asTask.Invoke($null, @($WinRtTask))
    $netTask.Wait(-1) | Out-Null
    $netTask.Result
}

[Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics,ContentType=WindowsRuntime] | Out-Null
[Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime] | Out-Null
[Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime] | Out-Null

# Se houver crop, recorta primeiro
$targetPath = $ImagePath
if ($CropW -gt 0 -and $CropH -gt 0) {
    $src = [System.Drawing.Image]::FromFile($ImagePath)
    $cropRect = New-Object System.Drawing.Rectangle($CropX, $CropY, $CropW, $CropH)
    $bmpCrop = New-Object System.Drawing.Bitmap($CropW, $CropH)
    $g = [System.Drawing.Graphics]::FromImage($bmpCrop)
    $g.DrawImage($src, 0, 0, $cropRect, [System.Drawing.GraphicsUnit]::Pixel)
    $g.Dispose()
    $src.Dispose()
    $targetPath = "D:\Desenvolvimento\Projetos\trader-agent-b3\screenshots\crop_temp.png"
    $bmpCrop.Save($targetPath, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmpCrop.Dispose()
}

$fileTask = [Windows.Storage.StorageFile]::GetFileFromPathAsync($targetPath)
$file = Await $fileTask ([Windows.Storage.StorageFile])

$streamTask = $file.OpenAsync([Windows.Storage.FileAccessMode]::Read)
$stream = Await $streamTask ([Windows.Storage.Streams.IRandomAccessStream])

$decoderTask = [Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)
$decoder = Await $decoderTask ([Windows.Graphics.Imaging.BitmapDecoder])

$softBmpTask = $decoder.GetSoftwareBitmapAsync()
$softBmp = Await $softBmpTask ([Windows.Graphics.Imaging.SoftwareBitmap])

$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
$ocrTask = $engine.RecognizeAsync($softBmp)
$ocrResult = Await $ocrTask ([Windows.Media.Ocr.OcrResult])

Write-Output "--- OCR EXTRACTED TEXT ---"
foreach ($line in $ocrResult.Lines) {
    Write-Output $line.Text
}
Write-Output "--------------------------"
