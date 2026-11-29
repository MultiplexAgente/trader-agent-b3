param(
    [string]$Action = "BUY"
)

$csPath = "D:\Desenvolvimento\Projetos\trader-agent-b3\scripts\ForceExecutor.cs"
$csCode = Get-Content -Raw -Path $csPath

Add-Type -TypeDefinition $csCode

Write-Output "Iniciando disparo com garantia de foco nativo..."
$result = [TraderAgent.ForceExecutor]::ExecuteAction($Action)
Write-Output $result
