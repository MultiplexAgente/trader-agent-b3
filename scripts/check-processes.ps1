$procs = Get-Process
foreach ($p in $procs) {
    if ($p.MainWindowTitle -and $p.MainWindowTitle.Length -gt 0) {
        [PSCustomObject]@{
            Id = $p.Id
            ProcessName = $p.ProcessName
            Title = $p.MainWindowTitle
        }
    }
}
