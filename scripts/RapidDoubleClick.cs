using System;
using System.Runtime.InteropServices;
using System.Threading;
using System.Drawing;
using System.Drawing.Imaging;

public class RapidDoubleClick {
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);
    [DllImport("user32.dll")] public static extern bool SetThreadDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr hWnd, bool fAltTab);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);
    [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

    public const uint MOUSEEVENTF_MOVE     = 0x0001;
    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP   = 0x0004;
    public const uint MOUSEEVENTF_ABSOLUTE = 0x8000;

    public const byte VK_SPACE  = 0x20;
    public const byte VK_RETURN = 0x0D;
    public const uint KEYEVENTF_KEYUP = 0x0002;

    public static void Fire(IntPtr hWnd, int targetX, int targetY, string shotPath) {
        SetProcessDPIAware();
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);

            if (hWnd != IntPtr.Zero) {
                ShowWindow(hWnd, 3);
                BringWindowToTop(hWnd);
                SetForegroundWindow(hWnd);
                SwitchToThisWindow(hWnd, true);
                Thread.Sleep(150);
            }

            uint normX = (uint)((targetX * 65535) / 1919);
            uint normY = (uint)((targetY * 65535) / 1079);

            // 1. Move cursor de forma absoluta
            mouse_event(MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_MOVE, normX, normY, 0, UIntPtr.Zero);
            Thread.Sleep(60);

            // 2. Clique 1 (Ativação / Primeiro clique)
            mouse_event(MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_MOVE | MOUSEEVENTF_LEFTDOWN, normX, normY, 0, UIntPtr.Zero);
            Thread.Sleep(50);
            mouse_event(MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_MOVE | MOUSEEVENTF_LEFTUP, normX, normY, 0, UIntPtr.Zero);
            Thread.Sleep(70);

            // 3. Clique 2 (Duplo clique rápido de confirmação / execução)
            mouse_event(MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_MOVE | MOUSEEVENTF_LEFTDOWN, normX, normY, 0, UIntPtr.Zero);
            Thread.Sleep(60);
            mouse_event(MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_MOVE | MOUSEEVENTF_LEFTUP, normX, normY, 0, UIntPtr.Zero);
            Thread.Sleep(100);

            // 4. Envia Enter e Espaço para o caso de confirmação modal ou foco
            keybd_event(VK_RETURN, 0, 0, UIntPtr.Zero);
            Thread.Sleep(40);
            keybd_event(VK_RETURN, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
            Thread.Sleep(60);
            keybd_event(VK_SPACE, 0, 0, UIntPtr.Zero);
            Thread.Sleep(40);
            keybd_event(VK_SPACE, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);

            Console.WriteLine("RAPID DOUBLE CLICK + ENTER + SPACE FIRED AT (" + targetX + "," + targetY + ")!");

            Thread.Sleep(800);

            using (Bitmap bmp = new Bitmap(1920, 1080)) {
                using (Graphics g = Graphics.FromImage(bmp)) {
                    g.CopyFromScreen(0, 0, 0, 0, new Size(1920, 1080));
                }
                bmp.Save(shotPath, ImageFormat.Png);
            }
            Console.WriteLine("Screenshot saved to " + shotPath);
        });
        th.Start();
        th.Join();
        CloseDesktop(hDesk);
    }
}
