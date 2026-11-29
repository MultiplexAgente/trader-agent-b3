Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Threading;

public class HardwareInputSender {
    [DllImport("user32.dll")]
    public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);

    [DllImport("user32.dll")]
    public static extern bool SetThreadDesktop(IntPtr hDesktop);

    [DllImport("user32.dll")]
    public static extern bool CloseDesktop(IntPtr hDesktop);

    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool BringWindowToTop(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [StructLayout(LayoutKind.Sequential)]
    struct MOUSEINPUT {
        public int dx;
        public int dy;
        public uint mouseData;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Explicit)]
    struct INPUT {
        [FieldOffset(0)] public int type;
        [FieldOffset(8)] public MOUSEINPUT mi;
    }

    [DllImport("user32.dll", SetLastError = true)]
    static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

    const int INPUT_MOUSE = 0;
    const uint MOUSEEVENTF_MOVE = 0x0001;
    const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    const uint MOUSEEVENTF_LEFTUP = 0x0004;
    const uint MOUSEEVENTF_ABSOLUTE = 0x8000;
    const int SW_RESTORE = 9;

    [DllImport("user32.dll")]
    public static extern int GetSystemMetrics(int nIndex);

    public static void SendHardwareClick(IntPtr hWnd, int x, int y) {
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);

            ShowWindow(hWnd, SW_RESTORE);
            BringWindowToTop(hWnd);
            SetForegroundWindow(hWnd);
            Thread.Sleep(150);

            int screenW = GetSystemMetrics(0); // SM_CXSCREEN
            int screenH = GetSystemMetrics(1); // SM_CYSCREEN

            // Convert to normalized coordinates (0 to 65535)
            int normX = (int)((x * 65535.0f) / screenW);
            int normY = (int)((y * 65535.0f) / screenH);

            INPUT[] move = new INPUT[1];
            move[0].type = INPUT_MOUSE;
            move[0].mi.dx = normX;
            move[0].mi.dy = normY;
            move[0].mi.dwFlags = MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE;
            SendInput(1, move, Marshal.SizeOf(typeof(INPUT)));
            Thread.Sleep(80);

            INPUT[] down = new INPUT[1];
            down[0].type = INPUT_MOUSE;
            down[0].mi.dx = normX;
            down[0].mi.dy = normY;
            down[0].mi.dwFlags = MOUSEEVENTF_LEFTDOWN | MOUSEEVENTF_ABSOLUTE;
            SendInput(1, down, Marshal.SizeOf(typeof(INPUT)));
            Thread.Sleep(120);

            INPUT[] up = new INPUT[1];
            up[0].type = INPUT_MOUSE;
            up[0].mi.dx = normX;
            up[0].mi.dy = normY;
            up[0].mi.dwFlags = MOUSEEVENTF_LEFTUP | MOUSEEVENTF_ABSOLUTE;
            SendInput(1, up, Marshal.SizeOf(typeof(INPUT)));
            Thread.Sleep(80);

            Console.WriteLine(string.Format("Hardware SendInput click at ({0}, {1}) -> norm ({2}, {3}) on screen {4}x{5}",
                x, y, normX, normY, screenW, screenH));
        });
        th.Start();
        th.Join();
        CloseDesktop(hDesk);
    }
}
"@

$mainHwnd = [IntPtr]132794
Write-Host "Disparando SendInput no botao 'C Mercado' em (1148, 361)..."
[HardwareInputSender]::SendHardwareClick($mainHwnd, 1148, 361)
