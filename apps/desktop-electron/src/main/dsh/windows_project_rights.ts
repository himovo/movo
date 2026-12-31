import { execFile } from 'node:child_process'
import { realpath } from 'node:fs/promises'
import { win32 } from 'node:path'
import { promisify } from 'node:util'

// Open the directory itself and bind consent to its volume and file ID.
// Never use an error message as a command or as the target of an ACL change.
const script = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using Microsoft.Win32.SafeHandles;
public static class ProjectRights {
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  static extern SafeFileHandle CreateFileW(string path, uint access, int share, IntPtr sa, int mode, uint flags, IntPtr template);
  [DllImport("kernel32.dll")]
  static extern bool GetFileInformationByHandle(SafeFileHandle h, [Out] uint[] info);
  [DllImport("advapi32.dll")]
  static extern uint GetSecurityInfo(SafeFileHandle h, int kind, int flags, out IntPtr owner, IntPtr group, out IntPtr acl, IntPtr sacl, out IntPtr descriptor);
  [DllImport("advapi32.dll")]
  static extern bool SetKernelObjectSecurity(SafeFileHandle h, int flags, byte[] descriptor);
  [DllImport("kernel32.dll")]
  static extern IntPtr LocalFree(IntPtr p);
  static SafeFileHandle Open(string path, uint access) {
    return CreateFileW(path, access, 3, IntPtr.Zero, 3, 0x02200000, IntPtr.Zero);
  }
  [DllImport("advapi32.dll")]
  static extern uint SetSecurityInfo(SafeFileHandle h, int kind, uint flags, IntPtr owner, IntPtr group, IntPtr acl, IntPtr sacl);
  public static string Check(string path, string expected, bool file) {
    using (var h = Open(path, 0x60080)) {
      uint[] info = new uint[13];
      if (h.IsInvalid || !GetFileInformationByHandle(h, info) || (info[0] & 0x410) != (file ? 0 : 0x10) || (file && info[10] != 1)) return "unsupported";
      string id = info[7] + "-" + info[11] + "-" + info[12];
      if (!String.IsNullOrEmpty(expected) && expected != id) return "changed";
      if (!file) using (var check = Open(path, 0x80000)) {
        if (!check.IsInvalid) return "ready";
        if (Marshal.GetLastWin32Error() != 5) return "unsupported";
      }
      IntPtr owner, acl, sd;
      if (GetSecurityInfo(h, 1, 5, out owner, IntPtr.Zero, out acl, IntPtr.Zero, out sd) != 0) return "unsupported";
      try {
        var me = WindowsIdentity.GetCurrent().User;
        if (acl == IntPtr.Zero || !me.Equals(new SecurityIdentifier(owner))) return "unsupported";
        byte[] bytes = new byte[(ushort)Marshal.ReadInt16(acl, 2)];
        Marshal.Copy(acl, bytes, 0, bytes.Length);
        var list = new RawAcl(bytes, 0);
        int index = list.Count;
        for (int i=0; i<list.Count; i++) {
          var ace = list[i] as CommonAce;
          if (ace == null || ace.IsCallback) return "unsupported";
          if (ace.AceQualifier == AceQualifier.AccessDenied && (file || (ace.AccessMask & 0x80000) != 0)) return "unsupported";
          if (list[i].IsInherited && index == list.Count) index = i;
        }
        if (file) {
          // Restore parent inheritance only on a user-selected protected file.
          // Retain every explicit ACE. No directory walk or ownership change.
          if ((Marshal.ReadInt16(sd, 2) & 0x1000) == 0) return "inheriting";
          if (String.IsNullOrEmpty(expected)) return id;
          return SetSecurityInfo(h, 1, 0x20000004, IntPtr.Zero, IntPtr.Zero, acl, IntPtr.Zero) == 0 ? "updated" : "failed";
        }
        if (String.IsNullOrEmpty(expected)) return id;
        list.InsertAce(index, new CommonAce(AceFlags.None, AceQualifier.AccessAllowed, 0x80000, me, false, null));
        // Update this handle only, without propagating the parent ACL to descendants.
        var change = new RawSecurityDescriptor(ControlFlags.DiscretionaryAclPresent, null, null, null, list);
        bytes = new byte[change.BinaryLength];
        change.GetBinaryForm(bytes, 0);
        if (!SetKernelObjectSecurity(h, 4, bytes)) return "failed";
        using (var verify = Open(path, 0xc0000)) return verify.IsInvalid ? "failed" : "ready";
      } finally { LocalFree(sd); }
    }
  }
}
"@
[ProjectRights]::Check($env:MOVO_CHECK_ROOT, $env:MOVO_CHECK_ID, ($env:MOVO_CHECK_FILE -eq '1'))
`

export async function projectRights(root: string, expected = '', file = false) {
  if (process.platform !== 'win32' || !/^[a-z]:\\/i.test(root) || root === win32.parse(root).root ||
      /[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/.test(root) ||
      (await realpath(root)).toLowerCase() !== root.toLowerCase()) return 'unsupported'
  const system = win32.join(process.env.SystemRoot!, 'System32')
  const { stdout } = await promisify(execFile)(win32.join(system, 'WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    { cwd: system, windowsHide: true, timeout: 15000, env: { ...process.env, MOVO_CHECK_ROOT: root, MOVO_CHECK_ID: expected, MOVO_CHECK_FILE: file ? "1" : "0" } })
  return stdout.trim()
}
