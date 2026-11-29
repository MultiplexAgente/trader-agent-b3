using System;
using System.Runtime.InteropServices;

public class CurCheck {
    [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT lpPoint);
    public struct POINT { public int X, Y; }
    public static void Check() {
        POINT p;
        GetCursorPos(out p);
        Console.WriteLine("Cursor is at: (" + p.X + ", " + p.Y + ")");
    }
}
