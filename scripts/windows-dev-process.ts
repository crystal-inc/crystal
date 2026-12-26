import { spawn, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import { windowsInvocation } from './pnpm-invocation.ts';

const supervisors = new WeakSet<ChildProcess>();

// The supervisor joins an unnamed job before spawning pnpm. Its handle is
// non-inheritable and held until exit, so Windows reaps the entire job on exit,
// including descendants whose immediate parent has already exited.
const supervisorScript = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

public static class CrystalDevJob {
    [StructLayout(LayoutKind.Sequential)]
    private struct BasicLimitInformation {
        public long PerProcessUserTimeLimit, PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass, SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ExtendedLimitInformation {
        public BasicLimitInformation BasicLimits;
        public ulong ReadOperationCount, WriteOperationCount, OtherOperationCount;
        public ulong ReadTransferCount, WriteTransferCount, OtherTransferCount;
        public UIntPtr ProcessMemoryLimit, JobMemoryLimit;
        public UIntPtr PeakProcessMemoryUsed, PeakJobMemoryUsed;
    }

    [DllImport("kernel32.dll", ExactSpelling = true, SetLastError = true)]
    private static extern IntPtr CreateJobObjectW(IntPtr attributes, IntPtr name);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetInformationJobObject(
        IntPtr job, int informationClass, ref ExtendedLimitInformation limits, uint size);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

    [DllImport("kernel32.dll")]
    private static extern IntPtr GetCurrentProcess();

    public static void OwnDescendants() {
        const uint killOnJobClose = 0x2000;
        const int extendedLimitInformation = 9;
        IntPtr job = CreateJobObjectW(IntPtr.Zero, IntPtr.Zero);
        if (job == IntPtr.Zero)
            throw new Win32Exception(Marshal.GetLastWin32Error(), "CreateJobObjectW failed");

        var limits = new ExtendedLimitInformation();
        limits.BasicLimits.LimitFlags = killOnJobClose;
        if (!SetInformationJobObject(job, extendedLimitInformation, ref limits,
                                     (uint)Marshal.SizeOf(typeof(ExtendedLimitInformation))))
            throw new Win32Exception(Marshal.GetLastWin32Error(), "SetInformationJobObject failed");
        if (!AssignProcessToJobObject(job, GetCurrentProcess()))
            throw new Win32Exception(Marshal.GetLastWin32Error(), "AssignProcessToJobObject failed");
    }

    public static void StopWhenLauncherDisconnects() {
        var watcher = new Thread(() => {
            try {
                Console.OpenStandardInput().ReadByte();
            } catch (IOException) {
                // A broken control pipe also means the launcher is gone.
            }
            Environment.Exit(0);
        });
        watcher.IsBackground = true;
        watcher.Start();
    }
}
'@

[CrystalDevJob]::OwnDescendants()
[CrystalDevJob]::StopWhenLauncherDisconnects()
$start = New-Object System.Diagnostics.ProcessStartInfo
# Pass the executable and its argv directly to Windows.
$start.FileName = $env:CRYSTAL_WINDOWS_DEV_EXE
$start.Arguments = $env:CRYSTAL_WINDOWS_DEV_ARGS
$start.UseShellExecute = $false
$start.CreateNoWindow = $true
# Reserve the supervisor's input pipe for launcher lifetime; pnpm gets EOF.
$start.RedirectStandardInput = $true
Remove-Item Env:CRYSTAL_WINDOWS_DEV_EXE, Env:CRYSTAL_WINDOWS_DEV_ARGS
$child = [System.Diagnostics.Process]::Start($start)
$child.StandardInput.Close()
$child.WaitForExit()
exit $child.ExitCode
`;

/** Quote one argument for the Windows executable's argv parser. */
function quoteArgument(argument: string): string {
  return `"${argument.replace(/(\\*)"/g, '$1$1\\"').replace(/\\+$/, '$&$&')}"`;
}

export function spawnWindowsDevProcess(
  command: string,
  args: readonly string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
): ChildProcess {
  const invocation = windowsInvocation(command, args, env);
  const child = spawn(
    join(
      process.env.SystemRoot ?? 'C:\\Windows',
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe',
    ),
    [
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-EncodedCommand',
      Buffer.from(supervisorScript, 'utf16le').toString('base64'),
    ],
    {
      cwd,
      env: {
        ...env,
        CRYSTAL_WINDOWS_DEV_EXE: invocation.executable,
        CRYSTAL_WINDOWS_DEV_ARGS: invocation.args.map(quoteArgument).join(' '),
      },
      stdio: 'pipe',
      // PowerShell can exit before executing its encoded script when started
      // with DETACHED_PROCESS. Each supervisor owns a Job Object for isolation.
      windowsHide: true,
    },
  );
  supervisors.add(child);
  // The hidden supervisor forwards its children's diagnostics through pipes.
  child.stdout.pipe(process.stdout, { end: false });
  child.stderr.pipe(process.stderr, { end: false });
  return child;
}

export async function stopWindowsDevProcesses(
  children: readonly ChildProcess[],
  reportError: (message: string) => void,
): Promise<void> {
  await Promise.all(
    children.map(async (child) => {
      if (
        child.pid === undefined ||
        child.exitCode !== null ||
        child.signalCode !== null
      )
        return;
      const { stdin } = child;
      if (!supervisors.has(child) || !stdin) {
        reportError(
          'Cannot stop a Windows dev process started outside its session job.',
        );
        return;
      }

      await new Promise<void>((resolve) => {
        child.once('close', resolve);
        // Closing this exact child's control pipe cannot affect a reused PID.
        stdin.destroy();
      });
    }),
  );
}
