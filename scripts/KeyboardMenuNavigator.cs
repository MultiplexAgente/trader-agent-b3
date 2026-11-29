using System;
using System.Runtime.InteropServices;
using System.Threading;
using System.Drawing;
using System.Drawing.Imaging;

public class KeyboardMenuNavigator {
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);
    [DllImport("user32.dll")] public static extern bool SetThreadDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr hWnd, bool fAltTab);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

    public const byte VK_MENU    = 0x12; // ALT
    public const byte VK_RIGHT   = 0x27;
    public const byte VK_DOWN    = 0x28;
    public const byte VK_RETURN  = 0x0D;
    public const uint KEYEVENTF_KEYUP = 0x0002;

    public static void NavigateMenu(IntPtr hWnd, string shotPath) {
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

            // 1. Pressiona ALT para focar a barra de menus
            keybd_event(VK_MENU, 0, 0, UIntPtr.Zero);
            Thread.Sleep(60);
            keybd_event(VK_MENU, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
            Thread.Sleep(150);

            // 2. Seta para baixo para abrir o primeiro menu (Arquivo)
            keybd_event(VK_DOWN, 0, 0, UIntPtr.Zero);
            Thread.Sleep(40);
            keybd_event(VK_DOWN, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
            Thread.Sleep(150);

            // 3. 4 vezes seta para a direita: Gráfico -> Exibir -> Estudos -> Ferramentas
            for (int i = 0; i < 4; i++) {
                keybd_event(VK_RIGHT, 0, 0, UIntPtr.Zero);
                Thread.Sleep(50);
                keybd_event(VK_RIGHT, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
                Thread.Sleep(120);
            }

            Thread.Sleep(500);

            using (Bitmap bmp = new Bitmap(1920, 1080)) {
                using (Graphics g = Graphics.FromImage(bmp)) {
                    g.CopyFromScreen(0, 0, 0, 0, new Size(1920, 1080));
                }
                bmp.Save(shotPath, ImageFormat.Png);
            }
            Console.WriteLine("Menu Ferramentas navigated & saved to: " + shotPath);
        });
        th.Start();
        th.Join();
        CloseDesktop(hDesk);
    }
}
