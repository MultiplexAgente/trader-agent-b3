using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Drawing;
using System.Drawing.Imaging;

public class DirectTrader {
    [DllImport("user32.dll")] public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);
    [DllImport("user32.dll")] public static extern bool SetThreadDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr hWnd, bool fAltTab);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
    [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT lpPoint);
    [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);
    [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
    [DllImport("user32.dll")] public static extern int GetSystemMetrics(int nIndex);

    public struct POINT { public int X, Y; }

    public const uint WM_LBUTTONDOWN = 0x0201;
    public const uint WM_LBUTTONUP   = 0x0202;
    public const uint MK_LBUTTON     = 0x0001;

    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP   = 0x0004;

    public const byte VK_SHIFT = 0x10;
    public const byte VK_C     = 0x43;
    public const byte VK_V     = 0x56;
    public const uint KEYEVENTF_KEYUP = 0x0002;

    public static int MakeLParam(int LoWord, int HiWord) {
        return (HiWord << 16) | (LoWord & 0xffff);
    }

    public static void FireAction(IntPtr mainHwnd, IntPtr panelHwnd, string action, string shotPath) {
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);

            // 1. Foco absoluto
            ShowWindow(mainHwnd, 3);
            BringWindowToTop(mainHwnd);
            SetForegroundWindow(mainHwnd);
            SwitchToThisWindow(mainHwnd, true);
            Thread.Sleep(200);

            int screenX = 1148;
            int screenY = 362;
            int clientX = 40;
            int clientY = 179;
            byte key = VK_C;

            if (action == "SELL") {
                screenX = 1231;
                clientX = 123;
                key = VK_V;
            } else if (action == "ZERAR") {
                screenX = 1189;
                screenY = 443;
                clientX = 81;
                clientY = 260;
            }

            // 2. Hardware click no botão
            SetCursorPos(screenX, screenY);
            Thread.Sleep(80);
            mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
            Thread.Sleep(60);
            mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);
            Thread.Sleep(100);

            // 3. PostMessage direto para a boleta (TTransparentPanel)
            IntPtr lParam = (IntPtr)MakeLParam(clientX, clientY);
            PostMessage(panelHwnd, WM_LBUTTONDOWN, (IntPtr)MK_LBUTTON, lParam);
            Thread.Sleep(50);
            PostMessage(panelHwnd, WM_LBUTTONUP, IntPtr.Zero, lParam);
            Thread.Sleep(80);

            // 4. Teclado se compra ou venda
            if (action == "BUY" || action == "SELL") {
                keybd_event(VK_SHIFT, 0, 0, UIntPtr.Zero);
                Thread.Sleep(50);
                keybd_event(key, 0, 0, UIntPtr.Zero);
                Thread.Sleep(50);
                keybd_event(key, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
                keybd_event(VK_SHIFT, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
            }

            Console.WriteLine("EXECUTED: " + action + " at (" + screenX + "," + screenY + ")");

            Thread.Sleep(800);

            // 5. Captura a tela inteira com CopyFromScreen
            try {
                int w = GetSystemMetrics(0);
                int h = GetSystemMetrics(1);
                using (Bitmap bmp = new Bitmap(w, h)) {
                    using (Graphics g = Graphics.FromImage(bmp)) {
                        g.CopyFromScreen(0, 0, 0, 0, new Size(w, h));
                    }
                    bmp.Save(shotPath, ImageFormat.Png);
                    Console.WriteLine("SHOT_SAVED: " + shotPath);
                }
            } catch (Exception ex) {
                Console.WriteLine("SHOT_ERR: " + ex.Message);
            }
        });
        th.Start();
        th.Join();
        CloseDesktop(hDesk);
    }
}
