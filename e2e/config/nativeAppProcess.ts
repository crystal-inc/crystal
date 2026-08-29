import { execFile } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const GRACEFUL_EXIT_CHECKS = 30;
const FORCED_EXIT_CHECKS = 10;
const EXIT_CHECK_INTERVAL_MS = 100;

export interface ExactExecutableProcessDependencies {
  readonly canonicalize: (path: string) => Promise<string>;
  readonly listProcesses: () => Promise<string>;
  readonly signal: (pid: number, signal: NodeJS.Signals) => void;
  readonly wait: (milliseconds: number) => Promise<void>;
}

const SYSTEM_PROCESS_DEPENDENCIES: ExactExecutableProcessDependencies = {
  canonicalize: realpath,
  async listProcesses() {
    const { stdout } = await execFileAsync('/bin/ps', [
      '-axo',
      'pid=,command=',
    ]);
    return stdout;
  },
  signal(pid, signal) {
    try {
      process.kill(pid, signal);
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ESRCH') {
        return;
      }
      throw error;
    }
  },
  wait: (milliseconds) =>
    new Promise((resolveWait) => setTimeout(resolveWait, milliseconds)),
};

export function findExactExecutableProcessIds(
  processTable: string,
  executablePath: string,
): number[] {
  const matchingProcessIds: number[] = [];

  for (const line of processTable.split('\n')) {
    const match = /^\s*(\d+)\s+(.+)$/.exec(line);
    if (!match) continue;

    const pidText = match[1];
    const command = match[2];
    if (pidText === undefined || command === undefined) continue;

    const pid = Number(pidText);
    const suffix = command.slice(executablePath.length);
    if (
      command.startsWith(executablePath) &&
      (suffix.length === 0 || /^\s/.test(suffix))
    ) {
      matchingProcessIds.push(pid);
    }
  }

  return matchingProcessIds;
}

async function waitForProcessesToExit(
  processIds: readonly number[],
  executablePath: string,
  checks: number,
  dependencies: ExactExecutableProcessDependencies,
): Promise<number[]> {
  let running = [...processIds];
  for (let check = 0; check < checks && running.length > 0; check += 1) {
    await dependencies.wait(EXIT_CHECK_INTERVAL_MS);
    const currentProcessIds = new Set(
      findExactExecutableProcessIds(
        await dependencies.listProcesses(),
        executablePath,
      ),
    );
    running = running.filter((pid) => currentProcessIds.has(pid));
  }
  return running;
}

async function signalExactExecutableProcesses(
  processIds: readonly number[],
  executablePath: string,
  signal: NodeJS.Signals,
  dependencies: ExactExecutableProcessDependencies,
): Promise<number[]> {
  const signaledProcessIds: number[] = [];
  for (const pid of processIds) {
    const currentProcessIds = findExactExecutableProcessIds(
      await dependencies.listProcesses(),
      executablePath,
    );
    if (!currentProcessIds.includes(pid)) continue;

    dependencies.signal(pid, signal);
    signaledProcessIds.push(pid);
  }
  return signaledProcessIds;
}

export async function terminateExactExecutableProcesses(
  executablePath: string,
  dependencies: ExactExecutableProcessDependencies = SYSTEM_PROCESS_DEPENDENCIES,
): Promise<number[]> {
  let canonicalExecutablePath: string;
  try {
    canonicalExecutablePath = await dependencies.canonicalize(executablePath);
  } catch (error: unknown) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return [];
    }
    throw error;
  }
  const processTable = await dependencies.listProcesses();
  const processIds = findExactExecutableProcessIds(
    processTable,
    canonicalExecutablePath,
  );

  const signaledProcessIds = await signalExactExecutableProcesses(
    processIds,
    canonicalExecutablePath,
    'SIGTERM',
    dependencies,
  );

  const unresponsiveProcessIds = await waitForProcessesToExit(
    signaledProcessIds,
    canonicalExecutablePath,
    GRACEFUL_EXIT_CHECKS,
    dependencies,
  );
  const forceSignaledProcessIds = await signalExactExecutableProcesses(
    unresponsiveProcessIds,
    canonicalExecutablePath,
    'SIGKILL',
    dependencies,
  );

  const survivingProcessIds = await waitForProcessesToExit(
    forceSignaledProcessIds,
    canonicalExecutablePath,
    FORCED_EXIT_CHECKS,
    dependencies,
  );
  if (survivingProcessIds.length > 0) {
    throw new Error(
      `Unable to stop native E2E application process(es): ${survivingProcessIds.join(', ')}`,
    );
  }

  return processIds;
}

export async function terminateExactExecutableProcessSet(
  executablePaths: readonly string[],
  dependencies: ExactExecutableProcessDependencies = SYSTEM_PROCESS_DEPENDENCIES,
): Promise<number[]> {
  const processIds: number[] = [];
  for (const executablePath of new Set(executablePaths)) {
    processIds.push(
      ...(await terminateExactExecutableProcesses(
        executablePath,
        dependencies,
      )),
    );
  }
  return processIds;
}
