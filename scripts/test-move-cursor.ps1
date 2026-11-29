Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

[System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point(1727, 542)
Write-Output "Cursor Position set to: $([System.Windows.Forms.Cursor]::Position.ToString())"
