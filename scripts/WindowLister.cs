using System;
using System.Text;
using System.Runtime.InteropServices;

namespace TraderAgent {
    public class WindowLister {
        public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
        [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
        [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
        [DllImport("user32.dll")] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
        [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
        [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        public static void DumpWindows() {
            EnumWindows((hWnd, lParam) => {
                StringBuilder title = new StringBuilder(256);
                GetWindowText(hWnd, title, 256);
                StringBuilder cls = new StringBuilder(256);
                GetClassName(hWnd, cls, 256);
                uint pid;
                GetWindowThreadProcessId(hWnd, out pid);

                if (title.Length > 0 && IsWindowVisible(hWnd)) {
                    Console.WriteLine("PID=" + pid + " | hWnd=" + hWnd.ToInt64() + " | Cls=" + cls + " | Title=" + title);
                }
                return true;
            }, IntPtr.Zero);
        }
    }
}
