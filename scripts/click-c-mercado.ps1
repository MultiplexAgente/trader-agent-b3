Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Threading;

public class ToroClicker {
    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    public static extern bool SetCursorPos(int X, int Y);

    [DllImport("user32.dll")]
    public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);

    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP   = 0x0004;
    public const int SW_RESTORE = 9;

    public static void ClickAt(IntPtr hWnd, int x, int y) {
        if (hWnd != IntPtr.Zero) {
            ShowWindow(hWnd, SW_RESTORE);
            SetForegroundWindow(hWnd);
            Thread.Sleep(100);
        }

        SetCursorPos(x, y);
        Thread.Sleep(50);
        mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
        Thread.Sleep(120); // 120ms para registrar no framework Delphi do ProfitChart
        mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);
    }
}
"@

$proc = Get-Process -Name "profitchart" -ErrorAction SilentlyContinue
$hwnd = if ($proc) { [IntPtr]$proc.MainWindowHandle } else { [IntPtr]::Zero }
if ($hwnd -eq [IntPtr]::Zero) { $hwnd = [IntPtr]132794 }

Write-Host "Clicando no botao 'C Mercado' em (1148, 361)..."
[ToroClicker]::ClickAt($hwnd, 1148, 361)
Write-Host "Clique enviado!"
