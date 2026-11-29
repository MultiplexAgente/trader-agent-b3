using System;
using System.Runtime.InteropServices;
using System.Threading;

public class HardShooter {
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);
    [DllImport("user32.dll")] public static extern bool SetThreadDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr hWnd, bool fAltTab);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
    [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT lpPoint);

    public struct POINT { public int X, Y; }

    [StructLayout(LayoutKind.Sequential)]
    public struct INPUT {
        public uint type;
        public MOUSEKEYBDHARDWAREINPUT mkhi;
    }

    [StructLayout(LayoutKind.Explicit)]
    public struct MOUSEKEYBDHARDWAREINPUT {
        [FieldOffset(0)] public MOUSEINPUT mi;
        [FieldOffset(0)] public KEYBDINPUT ki;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct MOUSEINPUT {
        public int dx;
        public int dy;
        public uint mouseData;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct KEYBDINPUT {
        public ushort wVk;
        public ushort wScan;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    public const uint INPUT_MOUSE    = 0;
    public const uint INPUT_KEYBOARD = 1;

    public const uint MOUSEEVENTF_MOVE     = 0x0001;
    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP   = 0x0004;
    public const uint MOUSEEVENTF_ABSOLUTE = 0x8000;

    public const uint KEYEVENTF_KEYUP = 0x0002;
    public const ushort VK_SHIFT = 0x10;
    public const ushort VK_C     = 0x43;
    public const ushort VK_SPACE = 0x20;
    public const ushort VK_RETURN = 0x0D;

    public static void FireBuyHard(IntPtr hWnd) {
        SetProcessDPIAware();
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);

            if (hWnd != IntPtr.Zero) {
                ShowWindow(hWnd, 3);
                BringWindowToTop(hWnd);
                SetForegroundWindow(hWnd);
                SwitchToThisWindow(hWnd, true);
                Thread.Sleep(200);
            }

            int targetX = 1727;
            int targetY = 542;

            int normX = (int)((targetX * 65535) / 1919);
            int normY = (int)((targetY * 65535) / 1079);

            SetCursorPos(targetX, targetY);
            Thread.Sleep(50);

            // 1. Move SendInput
            INPUT[] move = new INPUT[1];
            move[0].type = INPUT_MOUSE;
            move[0].mkhi.mi.dx = normX;
            move[0].mkhi.mi.dy = normY;
            move[0].mkhi.mi.dwFlags = MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_MOVE;
            SendInput(1, move, Marshal.SizeOf(typeof(INPUT)));
            Thread.Sleep(80);

            // 2. Down SendInput
            INPUT[] down = new INPUT[1];
            down[0].type = INPUT_MOUSE;
            down[0].mkhi.mi.dx = normX;
            down[0].mkhi.mi.dy = normY;
            down[0].mkhi.mi.dwFlags = MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_LEFTDOWN;
            SendInput(1, down, Marshal.SizeOf(typeof(INPUT)));
            Thread.Sleep(100);

            // 3. Up SendInput
            INPUT[] up = new INPUT[1];
            up[0].type = INPUT_MOUSE;
            up[0].mkhi.mi.dx = normX;
            up[0].mkhi.mi.dy = normY;
            up[0].mkhi.mi.dwFlags = MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_LEFTUP;
            SendInput(1, up, Marshal.SizeOf(typeof(INPUT)));
            Thread.Sleep(150);

            // 4. Double click SendInput
            SendInput(1, down, Marshal.SizeOf(typeof(INPUT)));
            Thread.Sleep(100);
            SendInput(1, up, Marshal.SizeOf(typeof(INPUT)));
            Thread.Sleep(150);

            // 5. Tecla Espaço via SendInput
            INPUT[] spaceDown = new INPUT[1];
            spaceDown[0].type = INPUT_KEYBOARD;
            spaceDown[0].mkhi.ki.wVk = VK_SPACE;
            SendInput(1, spaceDown, Marshal.SizeOf(typeof(INPUT)));
            Thread.Sleep(60);

            INPUT[] spaceUp = new INPUT[1];
            spaceUp[0].type = INPUT_KEYBOARD;
            spaceUp[0].mkhi.ki.wVk = VK_SPACE;
            spaceUp[0].mkhi.ki.dwFlags = KEYEVENTF_KEYUP;
            SendInput(1, spaceUp, Marshal.SizeOf(typeof(INPUT)));
            Thread.Sleep(100);

            // 6. Tecla Enter via SendInput
            INPUT[] enterDown = new INPUT[1];
            enterDown[0].type = INPUT_KEYBOARD;
            enterDown[0].mkhi.ki.wVk = VK_RETURN;
            SendInput(1, enterDown, Marshal.SizeOf(typeof(INPUT)));
            Thread.Sleep(60);

            INPUT[] enterUp = new INPUT[1];
            enterUp[0].type = INPUT_KEYBOARD;
            enterUp[0].mkhi.ki.wVk = VK_RETURN;
            enterUp[0].mkhi.ki.dwFlags = KEYEVENTF_KEYUP;
            SendInput(1, enterUp, Marshal.SizeOf(typeof(INPUT)));

            POINT cur;
            GetCursorPos(out cur);
            Console.WriteLine("HARD SHOOTER COMPLETED AT (" + cur.X + "," + cur.Y + ")");
        });
        th.Start();
        th.Join();
        CloseDesktop(hDesk);
    }
}
