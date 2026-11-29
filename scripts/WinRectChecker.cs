using System;
using System.Runtime.InteropServices;
using System.Threading;

public class WinRectChecker {
    [DllImport("user32.dll")] public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);
    [DllImport("user32.dll")] public static extern bool SetThreadDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr hWnd, out RECT lpRect);

    public struct RECT { public int Left, Top, Right, Bottom; }

    public static void Check(IntPtr hWnd) {
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);
            RECT r, c;
            GetWindowRect(hWnd, out r);
            GetClientRect(hWnd, out c);
            Console.WriteLine("WindowRect: (" + r.Left + ", " + r.Top + ") -> (" + r.Right + ", " + r.Bottom + ") Size: " + (r.Right - r.Left) + "x" + (r.Bottom - r.Top));
            Console.WriteLine("ClientRect: (" + c.Left + ", " + c.Top + ") -> (" + c.Right + ", " + c.Bottom + ") Size: " + (c.Right - c.Left) + "x" + (c.Bottom - c.Top));
        });
        th.Start();
        th.Join();
        CloseDesktop(hDesk);
    }
}
