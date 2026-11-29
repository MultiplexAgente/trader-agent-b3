using System;
using System.Runtime.InteropServices;
using System.Threading;

public class VclSender {
    [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

    public const uint WM_LBUTTONDOWN = 0x0201;
    public const uint WM_LBUTTONUP   = 0x0202;
    public const uint MK_LBUTTON     = 0x0001;

    public static int MakeLParam(int LoWord, int HiWord) {
        return (HiWord << 16) | (LoWord & 0xffff);
    }

    public static void Send(IntPtr panelHwnd, int clientX, int clientY) {
        IntPtr lParam = (IntPtr)MakeLParam(clientX, clientY);
        Console.WriteLine("Sending WM_LBUTTONDOWN & UP to " + panelHwnd.ToInt64() + " at (" + clientX + "," + clientY + ")");
        SendMessage(panelHwnd, WM_LBUTTONDOWN, (IntPtr)MK_LBUTTON, lParam);
        Thread.Sleep(80);
        SendMessage(panelHwnd, WM_LBUTTONUP, IntPtr.Zero, lParam);
    }
}
