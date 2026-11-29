Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;

public class WinStationTest {
    [DllImport("user32.dll")]
    public static extern IntPtr GetProcessWindowStation();

    [DllImport("user32.dll")]
    public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);

    [DllImport("user32.dll")]
    public static extern bool SetThreadDesktop(IntPtr hDesktop);

    [DllImport("user32.dll")]
    public static extern bool CloseDesktop(IntPtr hDesktop);

    public const uint GENERIC_ALL = 0x10000000;

    public static void Test() {
        IntPtr hWinsta = GetProcessWindowStation();
        Console.WriteLine("Process Window Station: " + hWinsta);
        IntPtr hDesk = OpenInputDesktop(0, false, GENERIC_ALL);
        Console.WriteLine("OpenInputDesktop: " + hDesk);
        if (hDesk != IntPtr.Zero) {
            bool switched = SetThreadDesktop(hDesk);
            Console.WriteLine("SetThreadDesktop success: " + switched);
        }
    }
}
"@
[WinStationTest]::Test()
