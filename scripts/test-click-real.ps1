Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Threading;

public class TestClickReal {
    [DllImport("user32.dll")]
    public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);

    [DllImport("user32.dll")]
    public static extern bool SetThreadDesktop(IntPtr hDesktop);

    [DllImport("user32.dll")]
    public static extern bool CloseDesktop(IntPtr hDesktop);

    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll", CharSet = CharSet.Auto)]
    public static extern IntPtr SendMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll", CharSet = CharSet.Auto)]
    public static extern IntPtr PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern bool SetCursorPos(int X, int Y);

    [DllImport("user32.dll")]
    public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);

    public const uint WM_LBUTTONDOWN = 0x0201;
    public const uint WM_LBUTTONUP   = 0x0202;
    public const uint WM_ACTIVATE    = 0x0006;
    public const uint MK_LBUTTON     = 0x0001;

    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP   = 0x0004;

    public static void Click(IntPtr mainHwnd, IntPtr panelHwnd, int screenX, int screenY, int relX, int relY) {
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);

            SetForegroundWindow(mainHwnd);
            Thread.Sleep(50);

            IntPtr lParam = (IntPtr)((relY << 16) | (relX & 0xFFFF));

            // Envia para o TTransparentPanel
            SendMessage(panelHwnd, WM_LBUTTONDOWN, (IntPtr)MK_LBUTTON, lParam);
            Thread.Sleep(100);
            SendMessage(panelHwnd, WM_LBUTTONUP, IntPtr.Zero, lParam);
            Thread.Sleep(50);

            // Também move o cursor de hardware e clica
            SetCursorPos(screenX, screenY);
            mouse_event(MOUSEEVENTF_LEFTDOWN, (uint)screenX, (uint)screenY, 0, UIntPtr.Zero);
            Thread.Sleep(100);
            mouse_event(MOUSEEVENTF_LEFTUP, (uint)screenX, (uint)screenY, 0, UIntPtr.Zero);

            Console.WriteLine(string.Format("Clicked C Mercado on hWnd {0} at rel ({1}, {2}) and screen ({3}, {4})",
                panelHwnd, relX, relY, screenX, screenY));
        });
        th.Start();
        th.Join();
        CloseDesktop(hDesk);
    }
}
"@

$mainHwnd = [IntPtr]132794
$panelHwnd = [IntPtr]132964

# C Mercado: screen (1148, 361) -> rel (43, 177)
[TestClickReal]::Click($mainHwnd, $panelHwnd, 1148, 361, 43, 177)
