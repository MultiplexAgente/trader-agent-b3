Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Security.Principal;

public class ElevationChecker {
    [DllImport("advapi32.dll", SetLastError = true)]
    public static extern bool OpenProcessToken(IntPtr ProcessHandle, uint DesiredAccess, out IntPtr TokenHandle);

    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool CloseHandle(IntPtr hObject);

    [DllImport("advapi32.dll", SetLastError = true)]
    public static extern bool GetTokenInformation(IntPtr TokenHandle, int TokenInformationClass, IntPtr TokenInformation, uint TokenInformationLength, out uint ReturnLength);

    public const uint TOKEN_QUERY = 0x0008;

    public static void Check(int pid) {
        try {
            var proc = System.Diagnostics.Process.GetProcessById(pid);
            IntPtr hToken;
            if (OpenProcessToken(proc.Handle, TOKEN_QUERY, out hToken)) {
                WindowsIdentity wi = new WindowsIdentity(hToken);
                Console.WriteLine("User: " + wi.Name);
                CloseHandle(hToken);
            }
        } catch (Exception ex) {
            Console.WriteLine("Cannot open token: " + ex.Message + " (Likely Elevated / Access Denied from non-admin)");
        }
    }
}
"@

$proc = Get-Process -Name "profitchart"
[ElevationChecker]::Check($proc.Id)
