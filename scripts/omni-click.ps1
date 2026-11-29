Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Threading;

public class OmniClicker {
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
    public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);

    [DllImport("user32.dll")]
    public static extern bool SetCursorPos(int X, int Y);

    public const uint WM_MOUSEMOVE   = 0x0200;
    public const uint WM_LBUTTONDOWN = 0x0201;
    public const uint WM_LBUTTONUP   = 0x0202;
    public const uint MK_LBUTTON     = 0x0001;

    public const uint MOUSEEVENTF_MOVE       = 0x0001;
    public const uint MOUSEEVENTF_LEFTDOWN   = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP     = 0x0004;
    public const uint MOUSEEVENTF_ABSOLUTE   = 0x8000;

    public static void SendOmniClick(int screenX, int screenY) {
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);

            IntPtr mainHwnd = (IntPtr)132794;
            IntPtr mdiHwnd  = (IntPtr)263666;
            IntPtr panelHwnd = (IntPtr)132964;

            SetForegroundWindow(mainHwnd);
            Thread.Sleep(100);

            // 1. Send to TTransparentPanel (132964)
            int relPnlX = screenX - 1105;
            int relPnlY = screenY - 184;
            IntPtr lpPanel = (IntPtr)((relPnlY << 16) | (relPnlX & 0xFFFF));

            SendMessage(panelHwnd, WM_MOUSEMOVE, IntPtr.Zero, lpPanel);
            SendMessage(panelHwnd, WM_LBUTTONDOWN, (IntPtr)MK_LBUTTON, lpPanel);
            Thread.Sleep(100);
            SendMessage(panelHwnd, WM_LBUTTONUP, IntPtr.Zero, lpPanel);
            Thread.Sleep(50);

            // 2. Send to MDI Form (263666)
            int relMdiX = screenX - 55;
            int relMdiY = screenY - 53;
            IntPtr lpMdi = (IntPtr)((relMdiY << 16) | (relMdiX & 0xFFFF));
            SendMessage(mdiHwnd, WM_MOUSEMOVE, IntPtr.Zero, lpMdi);
            SendMessage(mdiHwnd, WM_LBUTTONDOWN, (IntPtr)MK_LBUTTON, lpMdi);
            Thread.Sleep(100);
            SendMessage(mdiHwnd, WM_LBUTTONUP, IntPtr.Zero, lpMdi);
            Thread.Sleep(50);

            // 3. Normalized Hardware mouse_event
            SetCursorPos(screenX, screenY);
            Thread.Sleep(50);

            uint normX = (uint)((screenX * 65535) / 1280);
            uint normY = (uint)((screenY * 65535) / 720);

            mouse_event(MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_MOVE, normX, normY, 0, UIntPtr.Zero);
            Thread.Sleep(50);
            mouse_event(MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_LEFTDOWN, normX, normY, 0, UIntPtr.Zero);
            Thread.Sleep(120);
            mouse_event(MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_LEFTUP, normX, normY, 0, UIntPtr.Zero);

            Console.WriteLine(string.Format("OmniClick delivered to ({0}, {1}) | norm: ({2}, {3})", screenX, screenY, normX, normY));
        });
        th.Start();
        th.Join();
        CloseDesktop(hDesk);
    }
}
"@

Write-Host "Executando OmniClick no botao 'C Mercado' (1148, 362)..."
[OmniClicker]::SendOmniClick(1148, 362)
