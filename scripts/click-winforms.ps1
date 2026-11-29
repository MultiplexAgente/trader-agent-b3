Add-Type -ReferencedAssemblies "System.Windows.Forms", "System.Drawing" @"
using System;
using System.Runtime.InteropServices;
using System.Threading;

public class WinFormsClicker {
    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);

    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP   = 0x0004;

    public static void ClickScreen(IntPtr hWnd, int x, int y) {
        SetForegroundWindow(hWnd);
        Thread.Sleep(200);

        System.Windows.Forms.Cursor.Position = new System.Drawing.Point(x, y);
        Thread.Sleep(150);

        mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
        Thread.Sleep(150);
        mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);
        Thread.Sleep(200);

        Console.WriteLine("Cursor at: " + System.Windows.Forms.Cursor.Position);
    }
}
"@

$proc = Get-Process -Name "profitchart" -ErrorAction SilentlyContinue
[WinFormsClicker]::ClickScreen([IntPtr]132794, 1148, 362)
