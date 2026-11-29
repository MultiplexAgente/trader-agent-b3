using System;
using System.Runtime.InteropServices;

public class DpiChecker {
    [DllImport("gdi32.dll")] public static extern int GetDeviceCaps(IntPtr hdc, int nIndex);
    [DllImport("user32.dll")] public static extern IntPtr GetDC(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern int ReleaseDC(IntPtr hWnd, IntPtr hDC);
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();

    public static void Check() {
        SetProcessDPIAware();
        IntPtr hdc = GetDC(IntPtr.Zero);
        int logpixelsx = GetDeviceCaps(hdc, 88); // LOGPIXELSX
        int logpixelsy = GetDeviceCaps(hdc, 90); // LOGPIXELSY
        int horzres = GetDeviceCaps(hdc, 8);     // HORZRES (actual pixels)
        int vertres = GetDeviceCaps(hdc, 10);    // VERTRES (actual pixels)
        int desphorz = GetDeviceCaps(hdc, 118);  // DESKTOPHORZRES
        int despvert = GetDeviceCaps(hdc, 117);  // DESKTOPVERTRES
        ReleaseDC(IntPtr.Zero, hdc);

        Console.WriteLine("DPI=" + logpixelsx + " ActualPixels=" + horzres + "x" + vertres + " DesktopPixels=" + desphorz + "x" + despvert);
    }
}
