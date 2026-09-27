import { EventEmitter } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';

const scriptPath = join(
  process.cwd(),
  'scripts/assert-production-dev-boundaries.ts',
);
const source = existsSync(scriptPath) ? readFileSync(scriptPath, 'utf8') : '';
const packageJson = JSON.parse(
  readFileSync(join(process.cwd(), 'package.json'), 'utf8'),
) as { scripts: Record<string, string> };
const expectedForbiddenMarkers = [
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
const expectedProductFlowMarkers = [
  'Canvas work',
  'Working on the canvas',
] as const;
const hasMainGuard = source.includes('if (isMainModule(import.meta.url))');

type ProductionBoundaryModule =
  typeof import('../../scripts/assert-production-dev-boundaries');

let boundary: ProductionBoundaryModule | undefined;

beforeAll(async () => {
  if (!hasMainGuard) return;
  boundary = (await import(
    pathToFileURL(scriptPath).href
  )) as ProductionBoundaryModule;
});

async function withTempDirectory(
  run: (directory: string) => Promise<void>,
): Promise<void> {
  const directory = await mkdtemp(
    join(tmpdir(), 'crystal-production-boundary-test-'),
  );
  try {
    await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

describe('production bundle targets', () => {
  it('runs the generalized development-boundary script', () => {
    expect(packageJson.scripts['test:production-bundles']).toBe(
      'tsx scripts/assert-production-dev-boundaries.ts',
    );
  });

  it('runs the common Conversation and canvas vertical in production mode', () => {
    expect(packageJson.scripts['test:production-conversation-flow']).toBe(
      'NODE_ENV=production vitest run --mode production __tests__/features/canvas-work/canvasWorkDescriptorIntegration.test.ts',
    );
  });

  it('uses the generalized development-boundary script', () => {
    expect(existsSync(scriptPath)).toBe(true);
    expect(
      existsSync(
        join(process.cwd(), 'scripts/assert-production-dev-ai-boundary.ts'),
      ),
    ).toBe(false);
    expect(hasMainGuard).toBe(true);
  });

  it('builds the shared native frontend once without operating-system modes', () => {
    expect(source).toMatch(
      /\{\s*name:\s*["']native["'],\s*root:\s*["']apps\/native["']\s*\}/,
    );
    expect(source).not.toContain('tauri-macos');
    expect(source).not.toContain('tauri-ios');
    expect(source).not.toContain("'--mode'");
  });

  it('keeps the complete development-only marker set', () => {
    expect(boundary?.forbiddenMarkers).toEqual(expectedForbiddenMarkers);
  });

  it('requires the unified Conversation canvas surface in release bundles', () => {
    expect(boundary?.requiredProductFlowMarkers).toEqual(
      expectedProductFlowMarkers,
    );
  });

  it('accepts product-flow markers distributed across emitted chunks', async () => {
    expect(boundary?.assertEmittedJavaScriptContainsProductFlow).toBeTypeOf(
      'function',
    );
    if (!boundary) return;

    await withTempDirectory(async (directory) => {
      await writeFile(
        join(directory, 'conversation.js'),
        `export const status = ${JSON.stringify(expectedProductFlowMarkers[0])};`,
      );
      await writeFile(
        join(directory, 'canvas.mjs'),
        `export const progress = ${JSON.stringify(expectedProductFlowMarkers[1])};`,
      );

      await expect(
        boundary!.assertEmittedJavaScriptContainsProductFlow(
          'fixture',
          directory,
        ),
      ).resolves.toBeUndefined();
    });
  });

  it('rejects a release bundle missing the Conversation canvas surface', async () => {
    expect(boundary?.assertEmittedJavaScriptContainsProductFlow).toBeTypeOf(
      'function',
    );
    if (!boundary) return;

    await withTempDirectory(async (directory) => {
      await writeFile(
        join(directory, 'conversation.js'),
        `export const status = ${JSON.stringify(expectedProductFlowMarkers[0])};`,
      );

      await expect(
        boundary!.assertEmittedJavaScriptContainsProductFlow(
          'fixture',
          directory,
        ),
      ).rejects.toThrow(
        `fixture production bundle is missing Conversation canvas marker: ${expectedProductFlowMarkers[1]}`,
      );
    });
  });

  it.each(
    expectedForbiddenMarkers.flatMap((marker) =>
      ['js', 'mjs', 'cjs'].map((extension) => [marker, extension] as const),
    ),
  )(
    'rejects the emitted development-only marker %s case-insensitively from .%s',
    async (marker, extension) => {
      expect(boundary?.assertEmittedJavaScriptClean).toBeTypeOf('function');
      if (!boundary) return;

      await withTempDirectory(async (directory) => {
        await writeFile(
          join(directory, `chunk.${extension}`),
          `export const fixture = ${JSON.stringify(marker.toUpperCase())};`,
        );

        await expect(
          boundary!.assertEmittedJavaScriptClean('fixture', directory),
        ).rejects.toThrow(
          `fixture production bundle contains development-only marker: ${marker}`,
        );
      });
    },
  );

  it('fails closed when a build emits no JavaScript candidates', async () => {
    expect(boundary?.assertEmittedJavaScriptClean).toBeTypeOf('function');
    if (!boundary) return;

    await withTempDirectory(async (directory) => {
      await writeFile(join(directory, 'styles.css'), '.fixture {}');

      await expect(
        boundary!.assertEmittedJavaScriptClean('fixture', directory),
      ).rejects.toThrow(
        'fixture production bundle emitted no JavaScript files to scan',
      );
    });
  });

  it('recognizes case-insensitive JavaScript extensions', async () => {
    expect(boundary?.assertEmittedJavaScriptClean).toBeTypeOf('function');
    if (!boundary) return;

    await withTempDirectory(async (directory) => {
      await writeFile(
        join(directory, 'chunk.JS'),
        'export const clean = true;',
      );
      await writeFile(
        join(directory, 'worker.MJS'),
        'export const alsoClean = true;',
      );

      await expect(
        boundary!.assertEmittedJavaScriptClean('fixture', directory),
      ).resolves.toBeUndefined();
    });
  });

  it('uses npm_execpath through Node when the package manager provides it', () => {
    expect(boundary?.resolvePackageManagerInvocation).toBeTypeOf('function');
    if (!boundary) return;

    expect(
      boundary.resolvePackageManagerInvocation(['exec', 'vite'], {
        env: { npm_execpath: '/tools/pnpm.cjs' },
        execPath: '/tools/node',
        platform: 'linux',
      }),
    ).toEqual({
      command: '/tools/node',
      args: ['/tools/pnpm.cjs', 'exec', 'vite'],
    });
  });

  it.each([
    ['win32', 'pnpm.cmd'],
    ['linux', 'pnpm'],
  ] as const)(
    'uses the platform package-manager fallback on %s',
    (platform, command) => {
      expect(boundary?.resolvePackageManagerInvocation).toBeTypeOf('function');
      if (!boundary) return;

      expect(
        boundary.resolvePackageManagerInvocation(['exec', 'vite'], {
          env: {},
          execPath: '/tools/node',
          platform,
        }),
      ).toEqual({ command, args: ['exec', 'vite'] });
    },
  );

  it('waits for child close so buffered build diagnostics are drained', async () => {
    expect(boundary?.startViteBuild).toBeTypeOf('function');
    if (!boundary) return;

    const stderr = new EventEmitter() as EventEmitter & {
      setEncoding(encoding: string): void;
    };
    stderr.setEncoding = () => {};
    const child = new EventEmitter() as EventEmitter & {
      stderr: typeof stderr;
    };
    child.stderr = stderr;
    const build = boundary.startViteBuild('/repo/web', '/tmp/out', {
      env: { npm_execpath: '/tools/pnpm.cjs' },
      execPath: '/tools/node',
      platform: 'linux',
      spawnProcess: () => child,
    });
    let settled = false;
    void build.completion.then(() => {
      settled = true;
    });

    child.emit('exit', 0, null);
    await Promise.resolve();
    expect(settled).toBe(false);

    child.emit('close', 0, null);
    await expect(build.completion).resolves.toBeUndefined();
  });

  it('terminates the build before cleanup and then redelivers the signal', async () => {
    expect(boundary?.createTerminationCoordinator).toBeTypeOf('function');
    if (!boundary) return;

    const processRef = new EventEmitter();
    const calls: string[] = [];
    let buildSettled = false;
    let resolveBuild: () => void = () => {};
    const completion = new Promise<void>((resolve) => {
      resolveBuild = () => {
        buildSettled = true;
        calls.push('close');
        resolve();
      };
    });
    const coordinator = boundary.createTerminationCoordinator({
      processRef,
      terminateChildTree: async (_child, signal) => {
        calls.push(`terminate:${signal}`);
        queueMicrotask(resolveBuild);
      },
      cleanupTempDirectories: async (directories) => {
        expect(buildSettled).toBe(true);
        calls.push(`cleanup:${[...directories].join(',')}`);
      },
      redeliverSignal: (signal) => {
        calls.push(`redeliver:${signal}`);
      },
    });
    coordinator.trackTempDirectory('/tmp/fixture-build');
    coordinator.setCurrentBuild({ child: {}, completion });

    await coordinator.handleSignal('SIGTERM');

    expect(calls).toEqual([
      'terminate:SIGTERM',
      'close',
      'cleanup:/tmp/fixture-build',
      'redeliver:SIGTERM',
    ]);
    expect(coordinator.interruptedSignal).toBe('SIGTERM');
    expect(processRef.listenerCount('SIGINT')).toBe(0);
    expect(processRef.listenerCount('SIGTERM')).toBe(0);
  });

  it('absorbs repeated signals until cleanup finishes and redelivers once', async () => {
    expect(boundary?.createTerminationCoordinator).toBeTypeOf('function');
    if (!boundary) return;

    const processRef = new EventEmitter();
    const calls: string[] = [];
    let resolveBuild: () => void = () => {};
    const completion = new Promise<void>((resolve) => {
      resolveBuild = resolve;
    });
    let markCleanupStarted: () => void = () => {};
    const cleanupStarted = new Promise<void>((resolve) => {
      markCleanupStarted = resolve;
    });
    let finishCleanup: () => void = () => {};
    const cleanupFinished = new Promise<void>((resolve) => {
      finishCleanup = resolve;
    });
    const coordinator = boundary.createTerminationCoordinator({
      processRef,
      terminateChildTree: async (_child, signal) => {
        calls.push(`terminate:${signal}`);
      },
      cleanupTempDirectories: async () => {
        calls.push('cleanup:start');
        markCleanupStarted();
        await cleanupFinished;
        calls.push('cleanup:finish');
      },
      redeliverSignal: (signal) => {
        calls.push(`redeliver:${signal}`);
      },
    });
    coordinator.setCurrentBuild({ child: {}, completion });

    expect(processRef.emit('SIGINT')).toBe(true);
    expect(processRef.emit('SIGINT')).toBe(true);
    expect(processRef.emit('SIGTERM')).toBe(true);
    resolveBuild();
    await cleanupStarted;

    expect(processRef.emit('SIGINT')).toBe(true);
    expect(processRef.emit('SIGTERM')).toBe(true);
    expect(processRef.listenerCount('SIGINT')).toBe(1);
    expect(processRef.listenerCount('SIGTERM')).toBe(1);

    const handling = coordinator.handleSignal('SIGINT');
    finishCleanup();
    await handling;

    expect(calls).toEqual([
      'terminate:SIGINT',
      'cleanup:start',
      'cleanup:finish',
      'redeliver:SIGINT',
    ]);
    expect(processRef.listenerCount('SIGINT')).toBe(0);
    expect(processRef.listenerCount('SIGTERM')).toBe(0);
  });

  it('removes signal handlers after normal completion', () => {
    expect(boundary?.createTerminationCoordinator).toBeTypeOf('function');
    if (!boundary) return;

    const processRef = new EventEmitter();
    const coordinator = boundary.createTerminationCoordinator({
      processRef,
      terminateChildTree: async () => {},
      cleanupTempDirectories: async () => {},
      redeliverSignal: () => {},
    });
    expect(processRef.listenerCount('SIGINT')).toBe(1);
    expect(processRef.listenerCount('SIGTERM')).toBe(1);

    coordinator.dispose();

    expect(processRef.listenerCount('SIGINT')).toBe(0);
    expect(processRef.listenerCount('SIGTERM')).toBe(0);
  });
});
