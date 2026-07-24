import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url));
const terminationSignals = ['SIGINT', 'SIGTERM'];
const javaScriptExtensions = new Set(['.js', '.mjs', '.cjs']);

export const targets = Object.freeze([
  { name: 'web', root: 'apps/web' },
  { name: 'native', root: 'apps/native' },
]);

export const forbiddenMarkers = Object.freeze([
  'GLAZE_DEV_AI_EXPERIMENTS',
  'v1-autocomplete-local',
  '[ai-devPanel]',
  'autocomplete.demo-suggestion',
  'GLAZE_EDITOR_DEVTOOLS',
  'GLAZE_EDITOR_DEVTOOLS_TRACE_INSTALL',
  'editor devtools',
  'glaze-dev-trace-recording',
  'Reset E2E fixture:',
  'E2E reset status',
]);

export function resolvePackageManagerInvocation(
  args,
  runtime = {
    env: process.env,
    execPath: process.execPath,
    platform: process.platform,
  },
) {
  if (runtime.env.npm_execpath) {
    return {
      command: runtime.execPath,
      args: [runtime.env.npm_execpath, ...args],
    };
  }
  return {
    command: runtime.platform === 'win32' ? 'pnpm.cmd' : 'pnpm',
    args: [...args],
  };
}

async function listJavaScript(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map((entry) => {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) return listJavaScript(path);
      return Promise.resolve(
        javaScriptExtensions.has(extname(entry.name).toLowerCase())
          ? [path]
          : [],
      );
    }),
  );
  return nested.flat();
}

export async function assertEmittedJavaScriptClean(targetName, outDir) {
  const javaScriptFiles = await listJavaScript(outDir);
  if (javaScriptFiles.length === 0) {
    throw new Error(
      `${targetName} production bundle emitted no JavaScript files to scan`,
    );
  }

  for (const path of javaScriptFiles) {
    const emittedJavaScript = await readFile(path, 'utf8');
    const marker = forbiddenMarkers
      .filter((candidate) => emittedJavaScript.includes(candidate))
      .sort((left, right) => right.length - left.length)[0];
    if (marker) {
      throw new Error(
        `${targetName} production bundle contains development-only marker: ${marker}`,
      );
    }
  }
}

export function startViteBuild(cwd, outDir, options = {}) {
  const platform = options.platform ?? process.platform;
  const invocation = resolvePackageManagerInvocation(
    ['exec', 'vite', 'build', '--outDir', outDir, '--emptyOutDir'],
    {
      env: options.env ?? process.env,
      execPath: options.execPath ?? process.execPath,
      platform,
    },
  );
  const child = (options.spawnProcess ?? spawn)(
    invocation.command,
    invocation.args,
    {
      cwd,
      detached: platform !== 'win32',
      stdio: ['ignore', 'ignore', 'pipe'],
    },
  );
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
    if (stderr.length > 20_000) stderr = stderr.slice(-20_000);
  });

  const completion = new Promise((resolvePromise, reject) => {
    child.once('error', reject);
    child.once('close', (code, signal) => {
      if (code === 0) {
        resolvePromise();
        return;
      }
      reject(
        new Error(
          `Vite build failed for ${cwd} (${signal === null ? `exit ${code}` : `signal ${signal}`})\n${stderr}`,
        ),
      );
    });
  });
  return { child, completion };
}

async function runTaskkill(pid, spawnProcess) {
  await new Promise((resolvePromise, reject) => {
    const taskkill = spawnProcess(
      'taskkill',
      ['/PID', String(pid), '/T', '/F'],
      { stdio: 'ignore' },
    );
    taskkill.once('error', reject);
    taskkill.once('close', (code) => {
      if (code === 0) resolvePromise();
      else reject(new Error(`taskkill failed with exit ${code}`));
    });
  });
}

function isNoSuchProcess(error) {
  return (
    error instanceof Error &&
    'code' in error &&
    /** @type {{ code?: unknown }} */ (error).code === 'ESRCH'
  );
}

export async function terminateChildTree(child, signal, options = {}) {
  if (
    child.pid === undefined ||
    child.exitCode !== null ||
    child.signalCode !== null
  ) {
    return;
  }

  const platform = options.platform ?? process.platform;
  if (platform === 'win32') {
    try {
      await runTaskkill(child.pid, options.spawnProcess ?? spawn);
      return;
    } catch {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill(signal);
      }
      return;
    }
  }

  try {
    (options.killProcess ?? process.kill)(-child.pid, signal);
  } catch (error) {
    if (isNoSuchProcess(error)) return;
    if (!child.kill(signal)) throw error;
  }
}

export async function cleanupTempDirectories(tempDirectories) {
  const directories = [...tempDirectories];
  const results = await Promise.allSettled(
    directories.map(async (directory) => {
      await rm(directory, { recursive: true, force: true });
      tempDirectories.delete(directory);
    }),
  );
  const failures = results
    .filter((result) => result.status === 'rejected')
    .map((result) => result.reason);
  if (failures.length > 0) {
    throw new AggregateError(
      failures,
      'Failed to clean production-boundary temporary directories',
    );
  }
}

export function createTerminationCoordinator(options = {}) {
  const processRef = options.processRef ?? process;
  const terminate = options.terminateChildTree ?? terminateChildTree;
  const cleanup = options.cleanupTempDirectories ?? cleanupTempDirectories;
  const redeliverSignal =
    options.redeliverSignal ??
    ((signal) => {
      process.kill(process.pid, signal);
    });
  const reportError =
    options.reportError ??
    ((error) => {
      console.error(error);
    });
  const tempDirectories = new Set();
  const handlers = new Map();
  let currentBuild = null;
  let interruptedSignal = null;
  let handlingPromise = null;
  let disposed = false;

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const [signal, handler] of handlers) {
      processRef.off(signal, handler);
    }
    handlers.clear();
  };

  const cleanupTrackedDirectories = () => cleanup(tempDirectories);

  const handleSignal = (signal) => {
    if (handlingPromise) return handlingPromise;
    interruptedSignal = signal;
    handlingPromise = (async () => {
      try {
        const build = currentBuild;
        if (build) {
          try {
            await terminate(build.child, signal);
          } catch (error) {
            reportError(error);
          }
          await Promise.allSettled([build.completion]);
        }
        await cleanupTrackedDirectories();
      } catch (error) {
        reportError(error);
      } finally {
        dispose();
        redeliverSignal(signal);
      }
    })();
    return handlingPromise;
  };

  for (const signal of terminationSignals) {
    const handler = () => {
      void handleSignal(signal);
    };
    handlers.set(signal, handler);
    processRef.on(signal, handler);
  }

  return {
    get interruptedSignal() {
      return interruptedSignal;
    },
    setCurrentBuild(build) {
      currentBuild = build;
    },
    trackTempDirectory(directory) {
      tempDirectories.add(directory);
    },
    untrackTempDirectory(directory) {
      tempDirectories.delete(directory);
    },
    cleanup: cleanupTrackedDirectories,
    handleSignal,
    dispose,
  };
}

export async function runProductionBoundary() {
  const coordinator = createTerminationCoordinator();
  try {
    for (const target of targets) {
      const outDir = await mkdtemp(join(tmpdir(), 'glaze-production-bundle-'));
      coordinator.trackTempDirectory(outDir);
      try {
        const build = startViteBuild(resolve(repoRoot, target.root), outDir);
        coordinator.setCurrentBuild(build);
        await build.completion;
        coordinator.setCurrentBuild(null);
        if (coordinator.interruptedSignal) return;
        await assertEmittedJavaScriptClean(target.name, outDir);
        console.log(`[production-dev-boundaries] ${target.name}: clean`);
      } finally {
        coordinator.setCurrentBuild(null);
        await rm(outDir, { recursive: true, force: true });
        coordinator.untrackTempDirectory(outDir);
      }
    }
  } catch (error) {
    if (!coordinator.interruptedSignal) throw error;
  } finally {
    if (!coordinator.interruptedSignal) {
      try {
        await coordinator.cleanup();
      } finally {
        coordinator.dispose();
      }
    }
  }
}

export function isMainModule(moduleUrl) {
  return (
    process.argv[1] !== undefined &&
    pathToFileURL(resolve(process.argv[1])).href === moduleUrl
  );
}

if (isMainModule(import.meta.url)) {
  await runProductionBoundary().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
