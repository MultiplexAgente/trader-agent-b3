# Read-only technical audit of running ProfitPro attached to OpenInputDesktop
# STRICTLY READ-ONLY: Never sends clicks, keys, orders, or ShowWindow calls.

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Drawing

Add-Type -ReferencedAssemblies "System.Drawing", "UIAutomationClient", "UIAutomationTypes" @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;
using System.Drawing;
using System.Drawing.Imaging;
using System.Windows.Automation;

public class ProfitInputDesktopProbe {
    public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);
    [DllImport("user32.dll")] public static extern bool SetThreadDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")] public static extern bool EnumDesktopWindows(IntPtr hDesktop, EnumProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr hWndParent, EnumProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
    [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int max);
    [DllImport("user32.dll")] public static extern int GetClassName(IntPtr hWnd, StringBuilder sb, int max);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);

    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }

    public static Dictionary<string, object> InspectOnInputDesktop(uint targetPid, string snapMainPath, string childSnapDir) {
        SetProcessDPIAware();
        var report = new Dictionary<string, object>();
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        report["inputDesktopHandleOpen"] = (hDesk != IntPtr.Zero);

        Thread th = new Thread(() => {
            if (hDesk != IntPtr.Zero) SetThreadDesktop(hDesk);

            IntPtr fg = GetForegroundWindow();
            var fgT = new StringBuilder(256); GetWindowText(fg, fgT, 256);
            var fgC = new StringBuilder(256); GetClassName(fg, fgC, 256);
            uint fgPid; GetWindowThreadProcessId(fg, out fgPid);

            var topList = new List<Dictionary<string, object>>();
            IntPtr mainHwnd = IntPtr.Zero;

            EnumDesktopWindows(hDesk, (h, l) => {
                uint p; GetWindowThreadProcessId(h, out p);
                if (p == targetPid) {
                    var t = new StringBuilder(256); GetWindowText(h, t, 256);
                    var c = new StringBuilder(256); GetClassName(h, c, 256);
                    RECT r; GetWindowRect(h, out r);
                    bool vis = IsWindowVisible(h);
                    bool min = IsIconic(h);
                    int w = r.Right - r.Left, ht = r.Bottom - r.Top;
                    if (vis || w > 80) {
                        var item = new Dictionary<string, object>();
                        item["hwnd"] = h.ToInt64();
                        item["className"] = c.ToString();
                        item["title"] = t.ToString();
                        item["visible"] = vis;
                        item["minimized"] = min;
                        item["isForeground"] = (h == fg);
                        item["width"] = w;
                        item["height"] = ht;
                        item["left"] = r.Left;
                        item["top"] = r.Top;
                        topList.Add(item);
                        if (c.ToString() == "TProfitChartForm") {
                            mainHwnd = h;
                        }
                    }
                }
                return true;
            }, IntPtr.Zero);

            report["foregroundWindow"] = new Dictionary<string, object> {
                { "hwnd", fg.ToInt64() },
                { "pid", fgPid },
                { "className", fgC.ToString() },
                { "title", fgT.ToString() },
                { "isProfitForeground", (fg == mainHwnd && mainHwnd != IntPtr.Zero) }
            };
            report["topWindows"] = topList;

            var childList = new List<Dictionary<string, object>>();
            if (mainHwnd != IntPtr.Zero) {
                EnumChildWindows(mainHwnd, (h, l) => {
                    var t = new StringBuilder(256); GetWindowText(h, t, 256);
                    var c = new StringBuilder(256); GetClassName(h, c, 256);
                    RECT r; GetWindowRect(h, out r);
                    bool vis = IsWindowVisible(h);
                    int w = r.Right - r.Left, ht = r.Bottom - r.Top;
                    if (vis && w >= 60 && ht >= 20) {
                        var ci = new Dictionary<string, object>();
                        ci["hwnd"] = h.ToInt64();
                        ci["className"] = c.ToString();
                        ci["title"] = t.ToString();
                        ci["left"] = r.Left;
                        ci["top"] = r.Top;
                        ci["width"] = w;
                        ci["height"] = ht;
                        childList.Add(ci);
                    }
                    return true;
                }, IntPtr.Zero);

                // Read-only PrintWindow capture of main window WITHOUT ShowWindow or focus change
                RECT mr; GetWindowRect(mainHwnd, out mr);
                int mw = mr.Right - mr.Left, mh = mr.Bottom - mr.Top;
                if (mw > 200 && mh > 200 && !IsIconic(mainHwnd)) {
                    using (Bitmap bmp = new Bitmap(mw, mh, PixelFormat.Format32bppArgb)) {
                        using (Graphics g = Graphics.FromImage(bmp)) {
                            IntPtr hdc = g.GetHdc();
                            PrintWindow(mainHwnd, hdc, 2);
                            g.ReleaseHdc(hdc);
                        }
                        bmp.Save(snapMainPath, ImageFormat.Png);
                        report["mainPrintWindowSaved"] = true;
                        report["mainWidth"] = mw;
                        report["mainHeight"] = mh;
                    }
                } else {
                    report["mainPrintWindowSaved"] = false;
                }

                // Test PrintWindow on individual internal child MDI windows (to test overlapped child capture!)
                int childSnapIdx = 0;
                var childSnaps = new List<Dictionary<string, object>>();
                foreach (var ch in childList) {
                    string cls = (string)ch["className"];
                    string ttl = (string)ch["title"];
                    int cw = (int)ch["width"];
                    int chH = (int)ch["height"];
                    if (cls == "TKoTMDIForm" || cls == "TTimesTradesForm" || cls == "TVolumeAtPriceForm" || cls == "TBookMDIForm" || cls == "TBookMapForm" || cls == "TPowerMetersForm") {
                        if (childSnapIdx < 12) {
                            IntPtr chHwnd = new IntPtr((long)ch["hwnd"]);
                            string cp = System.IO.Path.Combine(childSnapDir, string.Format("audit_mdi_{0}.png", cls));
                            bool ok = false;
                            try {
                                using (Bitmap cbmp = new Bitmap(cw, chH, PixelFormat.Format32bppArgb)) {
                                    using (Graphics cg = Graphics.FromImage(cbmp)) {
                                        IntPtr chdc = cg.GetHdc();
                                        ok = PrintWindow(chHwnd, chdc, 2);
                                        cg.ReleaseHdc(chdc);
                                    }
                                    cbmp.Save(cp, ImageFormat.Png);
                                }
                            } catch {}
                            childSnaps.Add(new Dictionary<string, object> {
                                { "hwnd", ch["hwnd"] }, { "className", cls }, { "title", ttl },
                                { "width", cw }, { "height", chH }, { "printWindowOk", ok }, { "file", cp }
                            });
                            childSnapIdx++;
                        }
                    }
                }
                report["childPrintWindowTests"] = childSnaps;

                // UIAutomation on Input Desktop
                try {
                    var root = AutomationElement.FromHandle(mainHwnd);
                    var all = root.FindAll(TreeScope.Descendants, Condition.TrueCondition);
                    report["uiaTotalDescendants"] = all.Count;
                    var named = new List<string>();
                    int lim = Math.Min(all.Count, 400);
                    for (int i = 0; i < lim; i++) {
                        var el = all[i];
                        string nm = el.Current.Name;
                        string ct = el.Current.ControlType.ProgrammaticName;
                        string cl = el.Current.ClassName;
                        if (!string.IsNullOrWhiteSpace(nm)) {
                            named.Add(string.Format("[{0} | {1}] {2}", ct, cl, nm));
                        }
                    }
                    report["uiaNamedSample"] = named;
                } catch (Exception uex) {
                    report["uiaError"] = uex.Message;
                }
            }
            report["childWindowsCount"] = childList.Count;
            report["childWindows"] = childList;
        });
        th.SetApartmentState(ApartmentState.STA);
        th.Start();
        th.Join(15000);
        if (hDesk != IntPtr.Zero) CloseDesktop(hDesk);
        return report;
    }
}
"@

$proc = Get-Process -Name profitchart -ErrorAction SilentlyContinue | Select-Object -First 1
$currentIsAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

$snapMain = "D:\Desenvolvimento\Projetos\trader-agent-b3\screenshots\audit_readonly_profitpro.png"
$snapDir  = "D:\Desenvolvimento\Projetos\trader-agent-b3\screenshots"
$deskProbe = [ProfitInputDesktopProbe]::InspectOnInputDesktop([uint32]$proc.Id, $snapMain, $snapDir)

# Also check NTSL / exported files or DDE/RTD config files in Nelogica\Profit (read-only metadata only)
$profitDir = Split-Path $proc.Path -Parent
$iniFiles = Get-ChildItem -Path $profitDir -Recurse -Include "*.ini","*.cfg","*.xml" -ErrorAction SilentlyContinue | Select-Object -First 25 FullName, Length, LastWriteTime

@{
    capturedAt = (Get-Date).ToString("o")
    agentShellIsAdmin = $currentIsAdmin
    process = @{
        pid = $proc.Id
        name = $proc.ProcessName
        path = $proc.Path
    }
    inputDesktopAudit = $deskProbe
    configFilesSample = $iniFiles
} | ConvertTo-Json -Depth 7
