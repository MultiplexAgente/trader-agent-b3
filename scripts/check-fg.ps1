Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public class FgFinder {
    [DllImport("user32.dll")]
    public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);
    [DllImport("user32.dll")]
    public static extern bool SetThreadDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")]
    public static extern bool CloseDesktop(IntPtr hDesktop);

    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll", CharSet = CharSet.Auto)]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    public static void Check() {
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        Thread th = new Thread(() => {
            SetThreadDesktop(hDesk);
            IntPtr fg = GetForegroundWindow();
            StringBuilder sb = new StringBuilder(256);
            GetWindowText(fg, sb, 256);
            Console.WriteLine(string.Format("Foreground hWnd: {0} | Title: '{1}'", fg, sb.ToString()));
        });
        th.Start();
        th.Join();
        CloseDesktop(hDesk);
    }
}
"@

[FgFinder]::Check()
