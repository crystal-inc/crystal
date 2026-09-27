import { execFileSync, type ChildProcess } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

/** Stop a launcher's descendants, including groups created by Bash and Turbo. */
export async function stopDevProcesses(
  children: readonly ChildProcess[],
  reportError: (message: string) => void,
): Promise<void> {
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
