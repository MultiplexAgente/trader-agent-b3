using System;
using System.Text;
using System.Runtime.InteropServices;
using System.Collections.Generic;

namespace TraderAgent {
    public class ToroFinder {
        public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
        [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
        [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
        [DllImport("user32.dll")] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
        [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
        [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        public static IntPtr FindProfitChartWindow() {
            IntPtr result = IntPtr.Zero;
            EnumWindows((hWnd, lParam) => {
                StringBuilder cls = new StringBuilder(256);
                GetClassName(hWnd, cls, 256);
                StringBuilder title = new StringBuilder(256);
                GetWindowText(hWnd, title, 256);

                string c = cls.ToString();
                string t = title.ToString();

                if (c == "TProfitChartForm" || (t.Contains("Toro Trader") && IsWindowVisible(hWnd))) {
                    result = hWnd;
                    return false; // stop enumeration
                }
                return true;
            }, IntPtr.Zero);

            return result;
        }
    }
}
