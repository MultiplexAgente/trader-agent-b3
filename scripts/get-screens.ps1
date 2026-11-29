Add-Type -AssemblyName System.Windows.Forms
foreach ($s in [System.Windows.Forms.Screen]::AllScreens) {
    Write-Output "Screen: $($s.DeviceName) Bounds: $($s.Bounds.ToString()) Primary: $($s.Primary)"
}

$proc = Get-Process -Name "profitchart" -ErrorAction SilentlyContinue
if ($proc) {
    Write-Output "Process PID: $($proc.Id)"
}
