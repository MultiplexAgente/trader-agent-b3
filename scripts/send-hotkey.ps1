param(
    [string]$Key = "+c"
)

Add-Type -AssemblyName System.Windows.Forms
$proc = Get-Process -Name "profitchart" -ErrorAction SilentlyContinue
if (-not $proc) {
    Write-Output "ProfitChart não encontrado"
    exit 1
}

$wshell = New-Object -ComObject WScript.Shell
$activated = $wshell.AppActivate($proc.Id)
Write-Output "AppActivate: $activated"
Start-Sleep -Milliseconds 400

# Envia atalho
[System.Windows.Forms.SendKeys]::SendWait($Key)
Write-Output "Atalho $Key enviado com sucesso!"
