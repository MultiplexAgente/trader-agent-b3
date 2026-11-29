$id = [System.Security.Principal.WindowsIdentity]::GetCurrent()
$principal = New-Object System.Security.Principal.WindowsPrincipal($id)
$isAdmin = $principal.IsInRole([System.Security.Principal.WindowsBuiltInRole]::Administrator)
Write-Host "Current process is Admin: $isAdmin"
$proc = Get-Process -Name "profitchart" -ErrorAction SilentlyContinue
Write-Host "ProfitChart PID: $($proc.Id) | Priority: $($proc.PriorityClass)"
