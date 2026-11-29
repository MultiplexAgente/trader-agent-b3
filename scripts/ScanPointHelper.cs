using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public class ScanPointHelper {
    [DllImport("user32.dll")] public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);
    [DllImport("user32.dll")] public static extern bool SetThreadDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT Point);
    [DllImport("user32.dll")] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
    [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    public struct POINT { public int X, Y; }

    public static void Scan() {
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);
            int[] ys = new int[] { 140, 200, 250, 300, 360, 400, 440, 500 };
            foreach (int y in ys) {
                POINT p = new POINT { X = 1150, Y = y };
                IntPtr h = WindowFromPoint(p);
                StringBuilder cls = new StringBuilder(256);
                GetClassName(h, cls, 256);
                StringBuilder title = new StringBuilder(256);
                GetWindowText(h, title, 256);
                Console.WriteLine("Y=" + y + " -> hWnd=" + h + " Cls=" + cls + " Title='" + title + "'");
            }
        });
        th.Start();
        th.Join();
        CloseDesktop(hDesk);
    }
}
