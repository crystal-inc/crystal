import { spawn } from 'node:child_process';
import type { SpawnOptions } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url));
const terminationSignals = ['SIGINT', 'SIGTERM'] as const;
const javaScriptExtensions = new Set(['.js', '.mjs', '.cjs']);

export const targets = [
  { name: 'web', root: 'apps/web' },
  { name: 'native', root: 'apps/native' },
] as const;

export const forbiddenMarkers = [
  '/__dev/bench-workspaces/',
  'crystal.dev.prepared-bench.v1:',
  'Editable stress scenes',
  '__resetForMeasurement',
  '__resetThemeCacheForMeasurement',
  'CRYSTAL_DEV_AI_EXPERIMENTS',
  'v1-autocomplete-local',
  '[ai-devPanel]',
  'autocomplete.demo-suggestion',
  'CRYSTAL_EDITOR_DEVTOOLS',
  'CRYSTAL_EDITOR_DEVTOOLS_TRACE_INSTALL',
  'editor devtools',
  'crystal-dev-trace-recording',
  'Reset E2E fixture:',
  'E2E reset status',
  'E2E auth status',
  'Sign in E2E account',
  'E2E committed route',
  'E2E product access',
  'E2E distribution command',
  'crystal:e2e:reset-network-recording',
  'local_library_test_environment',
  '__CANDIDATE_RENDER_E2E_BRIDGE_V1__',
  'Render candidate capability corpus',
  'Render candidate missing-font readiness',
  'Candidate render status',
  '__FRONTIER_BLINDED_EVALUATOR_DEV_V1__',
  '/dev/frontier-evaluator',
  'Frontier blinded evaluator',
  '__ASSISTED_DRAFT_ATTENDED_SURFACE_DEV_V1__',
  '__FRONTIER_DEV_PROMPT_TO_DESIGN_V1__',
  'Refresh E2E editor probe',
  'Apply E2E viewport',
  'E2E pending clipboard precondition',
  'E2E autocomplete completion',
  'profiler-trace-v2',
  'CanvasTraceRecorder',
  'ts.native.queue-timing',
  'rust.render.diagnostics',
  'survivorWaitMs',
  'backlogAtEnqueue',
  'profile_trace_start',
  'profile_trace_heartbeat',
  'profile_trace_stop',
  'recorder-core-batch-mean-per-frame-v1',
  'inner-scene-build-v1',
  'CAUSAL_PROFILER_FOUNDATION_RESULT',
  'CAUSAL_PROFILER_CANVAS_DIAGNOSTIC_RESULT',
  'causalProfilerFoundation.bench.test.ts',
  'causalProfilerCanvasDiagnostic.bench.test.ts',
  'packages/renderer/src/render-core/trace/canvasTraceDiagnosticHarness.ts',
  'Continuous profile recording',
  'Attach test program to selection',
  'continuous profile',
  'continuous recording unavailable in this host',
  'persistence degraded — retrying the last unacknowledged batch',
  'packages/client/product/src/features/editor/devtools/tabs/performance/ContinuousProfileRecorder.ts',
  'apps/native/src/host/tauriRenderCoreHost.ts',
  'apps/native/src/host/render-core/NativeInvokeQueue.ts',
  'packages/render-core/src/native_api/frame_commit.rs',
  'packages/render-core/src/native_api/loop.rs',
  'packages/render-core/src/trace/recorder.rs',
  'packages/render-core/src/trace/sink.rs',
  'apps/native/src-tauri/src/native_profile_trace.rs',
  'apps/native/src-tauri/plugins/tauri-plugin-crystal-dev-profile/src/lib.rs',
] as const;

export const requiredProductFlowMarkers = [
  'Agent conversation',
  'Show changes',
] as const;

interface PackageManagerRuntime {
  env: Readonly<Record<string, string | undefined>>;
  execPath: string;
  platform: NodeJS.Platform;
}

interface BuildProcess {
  stderr: {
    setEncoding(encoding: BufferEncoding): void;
    on(event: 'data', listener: (chunk: string) => void): unknown;
  };
  once(event: 'error', listener: (error: Error) => void): unknown;
  once(
    event: 'close',
    listener: (code: number | null, signal: NodeJS.Signals | null) => void,
  ): unknown;
}

type SpawnBuildProcess = (
  command: string,
  args: string[],
  options: SpawnOptions,
) => BuildProcess;

interface StartViteBuildOptions {
  platform?: NodeJS.Platform;
  env?: Readonly<Record<string, string | undefined>>;
  execPath?: string;
  spawnProcess?: SpawnBuildProcess;
}

interface TerminableChild {
  pid?: number;
  exitCode: number | null;
  signalCode: NodeJS.Signals | null;
  kill(signal?: NodeJS.Signals | number): boolean;
}

type TaskkillSpawn = (
  command: string,
  args: string[],
  options: { stdio: 'ignore' },
) => {
  once(event: 'error', listener: (error: Error) => void): unknown;
  once(event: 'close', listener: (code: number | null) => void): unknown;
};

interface BuildRecord {
  child: object;
  completion: Promise<void>;
}

interface SignalProcess {
  on(signal: NodeJS.Signals, listener: () => void): unknown;
  off(signal: NodeJS.Signals, listener: () => void): unknown;
}

type TerminateChild = (child: object, signal: NodeJS.Signals) => Promise<void>;

interface CoordinatorOptions {
  processRef?: SignalProcess;
  terminateChildTree?: TerminateChild;
  cleanupTempDirectories?: (directories: Set<string>) => Promise<void>;
  redeliverSignal?: (signal: NodeJS.Signals) => void;
  reportError?: (error: unknown) => void;
}

export function resolvePackageManagerInvocation(
  args: readonly string[],
  runtime: PackageManagerRuntime = {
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

async function listJavaScript(directory: string): Promise<string[]> {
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

async function readEmittedJavaScript(
  targetName: string,
  outDir: string,
): Promise<string[]> {
  const javaScriptFiles = await listJavaScript(outDir);
  if (javaScriptFiles.length === 0) {
    throw new Error(
      `${targetName} production bundle emitted no JavaScript files to scan`,
    );
  }
  return Promise.all(javaScriptFiles.map((path) => readFile(path, 'utf8')));
}

export async function assertEmittedJavaScriptClean(
  targetName: string,
  outDir: string,
): Promise<void> {
  const emittedJavaScriptChunks = await readEmittedJavaScript(
    targetName,
    outDir,
  );
  for (const emittedJavaScript of emittedJavaScriptChunks) {
    const foldedJavaScript = emittedJavaScript.toLowerCase();
    const marker = forbiddenMarkers
      .filter((candidate) => foldedJavaScript.includes(candidate.toLowerCase()))
      .sort((left, right) => right.length - left.length)[0];
    if (marker) {
      throw new Error(
        `${targetName} production bundle contains development-only marker: ${marker}`,
      );
    }
  }
}

export async function assertEmittedJavaScriptContainsProductFlow(
  targetName: string,
  outDir: string,
): Promise<void> {
  const emittedJavaScriptChunks = await readEmittedJavaScript(
    targetName,
    outDir,
  );
  const missingMarkers = new Set<string>(requiredProductFlowMarkers);
  for (const emittedJavaScript of emittedJavaScriptChunks) {
    for (const marker of missingMarkers) {
      if (emittedJavaScript.includes(marker)) missingMarkers.delete(marker);
    }
  }

  const marker = missingMarkers.values().next().value;
  if (marker !== undefined) {
    throw new Error(
      `${targetName} production bundle is missing agent chat marker: ${marker}`,
    );
  }
}

export function startViteBuild(
  cwd: string,
  outDir: string,
  options: StartViteBuildOptions = {},
): { child: BuildProcess; completion: Promise<void> } {
  const platform = options.platform ?? process.platform;
  const invocation = resolvePackageManagerInvocation(
    ['exec', 'vite', 'build', '--outDir', outDir, '--emptyOutDir'],
    {
      env: options.env ?? process.env,
      execPath: options.execPath ?? process.execPath,
      platform,
    },
  );
  const spawnProcess =
    options.spawnProcess ?? (spawn as unknown as SpawnBuildProcess);
  const child = spawnProcess(invocation.command, invocation.args, {
    cwd,
    detached: platform !== 'win32',
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
    if (stderr.length > 20_000) stderr = stderr.slice(-20_000);
  });

  const completion = new Promise<void>((resolvePromise, reject) => {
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

async function runTaskkill(
  pid: number,
  spawnProcess: TaskkillSpawn,
): Promise<void> {
  await new Promise<void>((resolvePromise, reject) => {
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

function isNoSuchProcess(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ESRCH';
}

export async function terminateChildTree(
  child: TerminableChild,
  signal: NodeJS.Signals,
  options: {
    platform?: NodeJS.Platform;
    spawnProcess?: TaskkillSpawn;
    killProcess?: (pid: number, signal: NodeJS.Signals) => boolean;
  } = {},
): Promise<void> {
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
      await runTaskkill(
        child.pid,
        options.spawnProcess ?? (spawn as unknown as TaskkillSpawn),
      );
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

export async function cleanupTempDirectories(
  tempDirectories: Set<string>,
): Promise<void> {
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

export function createTerminationCoordinator(options: CoordinatorOptions = {}) {
  const processRef = options.processRef ?? process;
  const terminate =
    options.terminateChildTree ??
    ((child: object, signal: NodeJS.Signals) =>
      terminateChildTree(child as TerminableChild, signal));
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
  const tempDirectories = new Set<string>();
  const handlers = new Map<NodeJS.Signals, () => void>();
  let currentBuild: BuildRecord | null = null;
  let interruptedSignal: NodeJS.Signals | null = null;
  let handlingPromise: Promise<void> | null = null;
  let disposed = false;

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const [signal, handler] of handlers) {
      processRef.off(signal, handler);
    }
    handlers.clear();
  };

  const cleanupTrackedDirectories = (): Promise<void> =>
    cleanup(tempDirectories);

  const handleSignal = (signal: NodeJS.Signals): Promise<void> => {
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
    setCurrentBuild(build: BuildRecord | null) {
      currentBuild = build;
    },
    trackTempDirectory(directory: string) {
      tempDirectories.add(directory);
    },
    untrackTempDirectory(directory: string) {
      tempDirectories.delete(directory);
    },
    cleanup: cleanupTrackedDirectories,
    handleSignal,
    dispose,
  };
}

export async function runProductionBoundary(): Promise<void> {
  const coordinator = createTerminationCoordinator();
  try {
    for (const target of targets) {
      const outDir = await mkdtemp(
        join(tmpdir(), 'crystal-production-bundle-'),
      );
      coordinator.trackTempDirectory(outDir);
      try {
        const build = startViteBuild(resolve(repoRoot, target.root), outDir);
        coordinator.setCurrentBuild(build);
        await build.completion;
        coordinator.setCurrentBuild(null);
        if (coordinator.interruptedSignal) return;
        await assertEmittedJavaScriptClean(target.name, outDir);
        await assertEmittedJavaScriptContainsProductFlow(target.name, outDir);
        console.log(
          `[production-dev-boundaries] ${target.name}: clean unified product flow`,
        );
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

export function isMainModule(moduleUrl: string): boolean {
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
