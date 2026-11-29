param(
    [string]$Action = "BUY"
)

$csPath = "D:\Desenvolvimento\Projetos\trader-agent-b3\scripts\ToroDispatcher.cs"
$csCode = Get-Content -Raw -Path $csPath

Add-Type -TypeDefinition $csCode -ReferencedAssemblies System.Drawing.dll

$screenshotPath = "D:\Desenvolvimento\Projetos\trader-agent-b3\execution-proof.png"

Write-Output "Disparando $Action no Toro Trader com foco garantido..."
$res = [ToroDispatcher]::ExecuteAndCapture($Action, $screenshotPath)
Write-Output $res
