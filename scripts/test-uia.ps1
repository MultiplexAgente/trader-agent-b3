Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$proc = Get-Process -Name "profitchart" -ErrorAction SilentlyContinue
if (-not $proc) {
    Write-Output "ProfitChart não encontrado"
    exit
}

$element = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]132794)
if (-not $element) {
    Write-Output "Não foi possível obter AutomationElement da janela principal"
    exit
}

Write-Output "AutomationElement obtido: $($element.Current.Name)"

# Procura todos os botões e elementos
$condition = [System.Windows.Automation.Condition]::TrueCondition
$allChildren = $element.FindAll([System.Windows.Automation.TreeScope]::Descendants, $condition)

Write-Output "Total elementos encontrados: $($allChildren.Count)"

foreach ($child in $allChildren) {
    $name = $child.Current.Name
    $cls = $child.Current.ClassName
    $ctrlType = $child.Current.ControlType.ProgrammaticName

    if ($name -like "*Mercado*" -or $name -like "*Compra*" -or $name -like "*Venda*" -or $name -like "*Zerar*" -or $name -like "*C Mercado*") {
        Write-Output "MATCH: Name='$name' | Cls='$cls' | Type='$ctrlType'"
        try {
            $invokePattern = $child.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
            if ($invokePattern) {
                Write-Output "INVOKING: $name"
                $invokePattern.Invoke()
                Write-Output "INVOKE SUCCESSFUL!"
            }
        } catch {
            Write-Output "Invoke failed: $_"
        }
    }
}
