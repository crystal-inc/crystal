import {
  execFileSync,
  spawn,
  spawnSync,
  type ChildProcess,
} from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import {
  spawnWindowsDevProcess,
  stopWindowsDevProcesses,
} from './windows-dev-process.ts';

export function ensureDevWorkspaceLinks(
  root: string,
  { allowMissingServer = false }: { allowMissingServer?: boolean } = {},
): void {
  // The standalone Windows editor does not mount the private server.
  // Git can materialize symlinks as plain files on Windows. Do not repair
  // those links or require Developer Mode for a client-only checkout.
  if (process.platform === 'win32' && allowMissingServer) return;
  const links = spawnSync(
    'bash',
    [
      'scripts/ensure-links.sh',
      ...(allowMissingServer
        ? ['--allow-uninitialized', '.private/crystal-server']
        : []),
    ],
    { cwd: root, stdio: 'inherit' },
  );
  if (links.error) throw links.error;
  if (links.status !== 0) throw new Error('Workspace links are not ready.');
}

export function spawnDevProcess(
  command: string,
  args: readonly string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
): ChildProcess {
  if (process.platform === 'win32') {
    return spawnWindowsDevProcess(command, args, cwd, env);
  }
  return spawn(command, args, { cwd, env, stdio: 'inherit', detached: true });
}

export function watchDevProcess(
  child: ChildProcess,
  onError: (error: Error) => void,
  onExit: (code: number | null, signal: NodeJS.Signals | null) => void,
): void {
  // On Windows, let the supervisor's output pipes drain before reporting exit.
  const completionEvent = process.platform === 'win32' ? 'close' : 'exit';
  child.once('error', (error) => {
    child.off(completionEvent, onExit);
    onError(error);
  });
  child.once(completionEvent, onExit);
}

/** Stop a launcher's descendants, including groups created by Bash and Turbo. */
export async function stopDevProcesses(
  children: readonly ChildProcess[],
  reportError: (message: string) => void,
): Promise<void> {
  if (process.platform === 'win32') {
    return stopWindowsDevProcesses(children, reportError);
  }

  const owned = new Set(
    children.flatMap((child) => (child.pid === undefined ? [] : [child.pid])),
  );
  const groups = new Set(owned);
  if (owned.size === 0) return;

  try {
    // Capture ownership before TERM: exiting watchers reparent their children
    // to PID 1, so ancestry cannot be reconstructed after they have stopped.
    const processes = execFileSync('ps', ['-axo', 'pid=,ppid=,pgid='], {
      encoding: 'utf8',
      timeout: 1000,
    })
      .trim()
      .split('\n')
      .map((line) => {
        const [pid, parent, group] = line.trim().split(/\s+/).map(Number);
        return { pid: pid!, parent: parent!, group: group! };
      });
    let previousSize: number;
    do {
      previousSize = owned.size;
      for (const process of processes) {
        if (owned.has(process.parent)) owned.add(process.pid);
      }
    } while (owned.size !== previousSize);
    for (const process of processes) {
      // Never signal a group whose leader belongs to another session.
      if (owned.has(process.pid) && owned.has(process.group)) {
        groups.add(process.group);
      }
    }
  } catch (error) {
    reportError(`Could not inspect dev-session descendants: ${String(error)}`);
  }

  function signalGroups(signal: NodeJS.Signals): void {
    for (const group of groups) {
      try {
        process.kill(-group, signal);
      } catch (error) {
        const { code, message } = error as NodeJS.ErrnoException;
        if (code !== 'ESRCH') reportError(message);
      }
    }
  }

  signalGroups('SIGTERM');
  // A stopped background group cannot handle TERM until it is resumed.
  signalGroups('SIGCONT');
  await delay(1500);
  signalGroups('SIGKILL');
  // Process exit and kernel socket release are not observed atomically.
  const deadline = Date.now() + 1000;
  while (Date.now() < deadline) {
    const remaining = [...groups].some((group) => {
      try {
        process.kill(-group, 0);
        return true;
      } catch {
        return false;
      }
    });
    if (!remaining) return;
    await delay(25);
  }
}
