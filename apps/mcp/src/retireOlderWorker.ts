import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execute = promisify(execFile);

/**
 * The app starts its helper with a cleared environment (no `PATH`), where a bare name would
 * resolve only in `/usr/bin:/bin` and miss `/usr/sbin/lsof`. The system tools are looked up in
 * the system directories, and never in a `PATH` someone else controls.
 */
const run = (command: string, args: readonly string[]) =>
  execute(command, args, {
    timeout: 2000,
    env: { PATH: '/usr/sbin:/usr/bin:/sbin:/bin', LC_ALL: 'C' },
  });

/** The one process listening on `port` at loopback, as `lsof` reports it. */
async function listenerOf(port: number): Promise<number | undefined> {
  try {
    const { stdout } = await run('lsof', [
      '-nP',
      `-iTCP@127.0.0.1:${port}`,
      '-sTCP:LISTEN',
      '-Fp',
    ]);
    const pids = [
      ...new Set(
        stdout
          .split('\n')
          .filter((line) => /^p\d+$/.test(line))
          .map((line) => Number(line.slice(1))),
      ),
    ];
    return pids.length === 1 ? pids[0] : undefined;
  } catch {
    // No lsof, or nothing listening any more.
    return undefined;
  }
}

async function commandOf(pid: number): Promise<string | undefined> {
  try {
    const { stdout } = await run('ps', [
      '-ww',
      '-o',
      'command=',
      '-p',
      String(pid),
    ]);
    return stdout.trim() || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether a process command line is a stdio bridge's worker for this installation, as every
 * build since reloadable workers stages it: `<node> <tmp>/crystal-mcp-worker-<id>/mcp-worker.mjs
 * <connection.json> [--standby]`. The bridge itself (`mcp.mjs --stdio`), the process an agent
 * app talks to, and the desktop's helper (`mcp.mjs --native`) never match.
 */
export function isInstallationWorker(
  command: string,
  connectionPaths: readonly string[],
): boolean {
  return connectionPaths.some((path) => {
    const at = command.indexOf('/mcp-worker.mjs ' + path);
    if (at < 0) return false;
    const rest = command.slice(at + '/mcp-worker.mjs '.length + path.length);
    const script = command.slice(0, at);
    return (
      (rest === '' || rest === ' --standby') &&
      /\/crystal-mcp-worker-[^/]+$/.test(script)
    );
  });
}

/**
 * Ends the stdio worker of an older build that holds this installation's address and cannot give
 * it back (it predates `/relay/yield`). The caller has proved the listener holds the installation
 * key, speaks another protocol or settings, and has no yield endpoint; here the process listening
 * there must also be a worker staged for this installation's connection file. It gets SIGTERM, so
 * it closes its sessions and relay as when its client quits; its bridge starts a worker of the
 * installed build on its next request, which borrows the desktop's relay. Answers whether a
 * worker was asked to end.
 */
export async function retireOlderWorker(
  port: number,
  connectionPaths: readonly string[],
): Promise<boolean> {
  // Only macOS shipped workers old enough to need this process-based fallback.
  if (process.platform !== 'darwin') return false;
  const pid = await listenerOf(port);
  if (pid === undefined || pid === process.pid) return false;
  const command = await commandOf(pid);
  if (!command || !isInstallationWorker(command, connectionPaths)) return false;
  try {
    process.kill(pid, 'SIGTERM');
    return true;
  } catch {
    return false;
  }
}
