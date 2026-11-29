Add-Type -ReferencedAssemblies "UIAutomationClient", "UIAutomationTypes", "WindowsBase" @"
using System;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Automation;

public class UiaScanner {
    [DllImport("user32.dll")]
    public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);
    [DllImport("user32.dll")]
    public static extern bool SetThreadDesktop(IntPtr hDesktop);
    [DllImport("user32.dll")]
    public static extern bool CloseDesktop(IntPtr hDesktop);

    public static void Scan(IntPtr hWnd) {
        IntPtr hDesk = OpenInputDesktop(0, false, 0x01FF);
        Thread th = new Thread(new ThreadStart(() => {
            SetThreadDesktop(hDesk);
            AutomationElement root = AutomationElement.FromHandle(hWnd);
            if (root == null) {
                Console.WriteLine("Root element is null");
                return;
            }
            Console.WriteLine("Root: " + root.Current.Name);

            Condition cond = new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button);
            AutomationElementCollection btns = root.FindAll(TreeScope.Descendants, cond);
            Console.WriteLine("Buttons found: " + btns.Count);
            foreach (AutomationElement b in btns) {
                string name = b.Current.Name;
                if (!string.IsNullOrEmpty(name)) {
                    Console.WriteLine(string.Format("Btn: '{0}' | Id: '{1}' | Rect: {2}",
                        name, b.Current.AutomationId, b.Current.BoundingRectangle));
                }
            }
        }));
        th.Start();
        th.Join();
        CloseDesktop(hDesk);
    }
}
"@

[UiaScanner]::Scan([IntPtr]132794)
