Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Threading;

public class CursorTester {
    [DllImport("user32.dll")]
    public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);
    [DllImport("user32.dll")]
    public static extern bool SetThreadDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")]
    public static extern bool CloseDesktop(IntPtr hDesktop);

    [StructLayout(LayoutKind.Sequential)]
    public struct POINT {
        public int X;
        public int Y;
    }

    [DllImport("user32.dll")]
    public static extern bool GetCursorPos(out POINT lpPoint);

    [DllImport("user32.dll")]
    public static extern bool SetCursorPos(int X, int Y);

    public static void Test() {
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);
            POINT p1;
            GetCursorPos(out p1);
            Console.WriteLine(string.Format("Initial Cursor: ({0}, {1})", p1.X, p1.Y));

            SetCursorPos(1148, 361);
            Thread.Sleep(50);

            POINT p2;
            GetCursorPos(out p2);
            Console.WriteLine(string.Format("After SetCursorPos(1148, 361): ({0}, {1})", p2.X, p2.Y));
        });
        th.Start();
        th.Join();
        CloseDesktop(hDesk);
    }
}
"@

[CursorTester]::Test()
