using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Security.Principal;

public class IntegrityCheck {
    [DllImport("advapi32.dll", SetLastError = true)]
    public static extern bool OpenProcessToken(IntPtr ProcessHandle, uint DesiredAccess, out IntPtr TokenHandle);

    [DllImport("advapi32.dll", SetLastError = true)]
    public static extern bool GetTokenInformation(IntPtr TokenHandle, int TokenInformationClass, IntPtr TokenInformation, uint TokenInformationLength, out uint ReturnLength);

    [DllImport("advapi32.dll", SetLastError = true)]
    public static extern IntPtr GetSidSubAuthority(IntPtr pSid, uint nSubAuthority);

    [DllImport("advapi32.dll", SetLastError = true)]
    public static extern IntPtr GetSidSubAuthorityCount(IntPtr pSid);

    public static void Check(int pid) {
        Process p = Process.GetProcessById(pid);
        IntPtr hToken;
        if (!OpenProcessToken(p.Handle, 0x0008, out hToken)) {
            Console.WriteLine("Could not open process token. Win32 error: " + Marshal.GetLastWin32Error());
            return;
        }

        uint len;
        GetTokenInformation(hToken, 25, IntPtr.Zero, 0, out len); // TokenIntegrityLevel = 25
        IntPtr pTIL = Marshal.AllocHGlobal((int)len);
        if (GetTokenInformation(hToken, 25, pTIL, len, out len)) {
            IntPtr pSid = Marshal.ReadIntPtr(pTIL);
            IntPtr pCount = GetSidSubAuthorityCount(pSid);
            int count = Marshal.ReadByte(pCount);
            IntPtr pSub = GetSidSubAuthority(pSid, (uint)(count - 1));
            int rid = Marshal.ReadInt32(pSub);
            Console.WriteLine("PID " + pid + " Integrity RID: 0x" + rid.ToString("X") + " (" + (rid == 0x2000 ? "Medium" : (rid == 0x3000 ? "High" : (rid == 0x4000 ? "System" : "Other"))) + ")");
        }
        Marshal.FreeHGlobal(pTIL);
    }
}
