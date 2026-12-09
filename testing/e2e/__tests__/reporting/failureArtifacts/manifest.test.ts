import assert from 'node:assert/strict';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import test from 'node:test';

import type { Frameworks } from '@wdio/types';

import {
  clearActionTrace,
  recordAction,
  type ActionTraceEntry,
} from '../../../harness/core/input/actionTrace.ts';
import {
  buildFailureArtifactManifest,
  type FailureArtifactManifestV1,
} from '../../../reporting/failureArtifacts/manifest.ts';
import { createFailureArtifactHooks as createFailureArtifactHooksCore } from '../../../reporting/failureArtifacts/hooks.ts';
import {
  failureArtifactDir as failureArtifactDirCore,
  type FailureArtifactIdentity,
} from '../../../reporting/failureArtifacts/identity.ts';
import { clearArtifactErrors } from '../../../reporting/failureArtifacts/state.ts';
import type { Rect } from '../../../harness/core/input/input.ts';
import {
  DiagnosticBudget,
  PAGE_SOURCE_MAX_BYTES,
  TEXT_LOG_MAX_BYTES,
  TOTAL_DIAGNOSTICS_MAX_BYTES,
  truncateTail,
} from '../../../reporting/failureArtifacts/logs.ts';
import {
  MACOS_TARGET,
  WEB_TARGET,
} from '../../../harness/core/runtime/target.ts';
import { e2eRoot } from '../../../config/createWdioConfig.ts';
import {
  testAutomationProfile,
  testExecution,
} from '../../support/executionTestUtils.ts';

function createFailureArtifactHooks(
  target: typeof WEB_TARGET | typeof MACOS_TARGET,
  options: Parameters<typeof createFailureArtifactHooksCore>[3] = {},
) {
  return createFailureArtifactHooksCore(
    target,
    testAutomationProfile(target),
    testExecution(target),
    options,
  );
}

function failureArtifactDir(
  target: typeof WEB_TARGET | typeof MACOS_TARGET,
  identity: FailureArtifactIdentity,
  attempt: number,
): string {
  return failureArtifactDirCore(testExecution(target), identity, attempt);
}

const TEST: Frameworks.Test = {
  type: 'test',
  title: 'selects + moves',
  parent: 'canvas accessibility input',
  fullTitle: 'canvas accessibility input / selects + moves',
  fullName: 'canvas accessibility input / selects + moves',
  pending: false,
  file: '/repo/e2e/specs/editor/move-node.e2e.ts',
  ctx: {},
};

const IDENTITY: FailureArtifactIdentity = {
  specFile: 'specs/editor/move-node.e2e.ts',
  fullTitle: 'canvas accessibility input / selects + moves',
};

const MOCHA_CONTEXT = {
  test: {
    file: resolve(e2eRoot, IDENTITY.specFile),
    fullTitle: () => IDENTITY.fullTitle,
  },
};

const DRAG_ACTION: ActionTraceEntry = {
  id: 'drag',
  gesture: 'drag',
  transport: 'web-bidi',
  sources: [
    {
      type: 'pointer',
      id: 'crystal-mouse',
      parameters: { pointerType: 'mouse' },
      actions: [
        {
          type: 'pointerMove',
          origin: 'viewport',
          x: 10,
          y: 20,
          duration: 120,
        },
        { type: 'pointerDown', button: 0 },
        {
          type: 'pointerMove',
          origin: 'viewport',
          x: 130,
          y: 100,
          duration: 288,
        },
        { type: 'pointerUp', button: 0 },
      ],
    },
  ],
  geometry: [
    { x: 10, y: 20 },
    { x: 130, y: 100 },
  ],
  durationMs: 408,
  heldKeys: [],
  outcome: 'succeeded',
};

function result(
  passed: boolean,
  attempts = 0,
  error?: Error,
  duration = 42,
): Frameworks.TestResult {
  return {
    passed,
    duration,
    retries: { attempts, limit: 2 },
    exception: error?.message ?? '',
    status: passed ? 'passed' : 'failed',
    error,
  };
}

function webDriver(
  overrides: Partial<{
    readonly takeScreenshot: () => Promise<string>;
    readonly getPageSource: () => Promise<string>;
    readonly getWindowRect: () => Promise<Rect>;
    readonly readWebDpr: () => Promise<unknown>;
    readonly getBrowserLogs: () => Promise<unknown>;
    readonly getCurrentUrl: () => Promise<string>;
  }> = {},
) {
  return {
    capabilities: { browserName: 'chrome', browserVersion: 'stable' },
    takeScreenshot: async () => Buffer.from('window-png').toString('base64'),
    getPageSource: async () =>
      `<html>${'a'.repeat(2_000)}<output aria-label="Canvas renderer: WASM"></output><main aria-label="Canvas"></main>${'z'.repeat(2_000)}</html>`,
    getWindowRect: async () => ({ x: 4, y: 8, width: 1200, height: 800 }),
    readWebDpr: async () => 2,
    ...overrides,
  };
}

function macDriver(
  overrides: Partial<{
    readonly getAppiumLogs: () => Promise<unknown>;
    readonly getAppState: () => Promise<unknown>;
    readonly beginScreenRecording: () => Promise<void>;
    readonly captureScreenRecording: () => Promise<string>;
  }> = {},
) {
  return {
    capabilities: {
      platformName: 'Mac',
      'appium:automationName': 'Mac2',
      'appium:pixelRatio': 2,
    },
    takeScreenshot: async () => Buffer.from('mac-png').toString('base64'),
    getPageSource: async () =>
      `<XCUIElementTypeApplication><XCUIElementTypeGroup label="Canvas"/><output label="Canvas renderer: Metal"/></XCUIElementTypeApplication>`,
    getWindowRect: async () => ({ x: 0, y: 0, width: 1440, height: 900 }),
    ...overrides,
  };
}

async function withTempArtifacts(
  run: (paths: {
    root: string;
    workerLog: (targetId: string) => string;
  }) => Promise<void>,
): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'crystal-manifest-'));
  const workerLog = (targetId: string) => {
    const target = targetId === WEB_TARGET.id ? WEB_TARGET : MACOS_TARGET;
    const execution = testExecution(target);
    return join(
      root,
      execution.profile.key,
      execution.runId,
      'move-node.e2e-0-0.log',
    );
  };
  await Promise.all(
    [WEB_TARGET.id, MACOS_TARGET.id].map(async (targetId) => {
      const path = workerLog(targetId);
      await mkdir(resolve(path, '..'), { recursive: true });
      await writeFile(path, 'webdriver worker output\n');
    }),
  );
  try {
    await run({ root, workerLog });
  } finally {
    clearArtifactErrors();
    clearActionTrace();
    await rm(root, { recursive: true, force: true });
  }
}

function attemptDirectory(
  root: string,
  target: typeof WEB_TARGET | typeof MACOS_TARGET,
  identity: FailureArtifactIdentity = IDENTITY,
  attempt = 1,
): string {
  const execution = testExecution(target);
  return join(
    root,
    execution.profile.key,
    execution.runId,
    basename(dirname(failureArtifactDir(target, identity, attempt))),
    `attempt-${attempt}`,
  );
}

async function readManifest(
  directory: string,
): Promise<FailureArtifactManifestV1> {
  return JSON.parse(
    await readFile(join(directory, 'manifest.json'), 'utf8'),
  ) as FailureArtifactManifestV1;
}

// --- Pure builder ----------------------------------------------------------

test('manifest builder assembles the versioned index from collected inputs', () => {
  const window: Rect = { x: 4, y: 8, width: 1200, height: 800 };
  const manifest = buildFailureArtifactManifest({
    target: WEB_TARGET,
    specFile: IDENTITY.specFile,
    fullTitle: IDENTITY.fullTitle,
    attempt: 2,
    durationMs: 1234,
    observedRendererLabel: 'WASM',
    files: [{ kind: 'screenshot', relativePath: 'window.png', bytes: 10 }],
    inputActions: [DRAG_ACTION],
    window,
    dpr: 2,
  });

  assert.deepEqual(manifest, {
    version: 1,
    target: WEB_TARGET,
    test: {
      specFile: IDENTITY.specFile,
      fullTitle: IDENTITY.fullTitle,
      attempt: 2,
      durationMs: 1234,
    },
    renderer: { expected: 'wasm', observedLabel: 'WASM' },
    files: [{ kind: 'screenshot', relativePath: 'window.png', bytes: 10 }],
    inputActions: [DRAG_ACTION],
    viewport: { window, dpr: 2 },
  });
});

test('manifest builder substitutes a zero rect for an unavailable window and keeps expected renderer from the target', () => {
  const manifest = buildFailureArtifactManifest({
    target: MACOS_TARGET,
    specFile: IDENTITY.specFile,
    fullTitle: IDENTITY.fullTitle,
    attempt: 1,
    durationMs: 0,
    observedRendererLabel: 'unknown',
    files: [],
    inputActions: [],
    window: null,
    dpr: null,
  });

  assert.equal(manifest.renderer.expected, 'metal');
  assert.deepEqual(manifest.viewport, {
    window: { x: 0, y: 0, width: 0, height: 0 },
    dpr: null,
  });
});

// --- Pure truncation -------------------------------------------------------

test('truncation caps document the 2 MB / 10 MB / 50 MB contract', () => {
  assert.equal(TEXT_LOG_MAX_BYTES, 2 * 1024 * 1024);
  assert.equal(PAGE_SOURCE_MAX_BYTES, 10 * 1024 * 1024);
  assert.equal(TOTAL_DIAGNOSTICS_MAX_BYTES, 50 * 1024 * 1024);
  assert.ok(TEXT_LOG_MAX_BYTES < PAGE_SOURCE_MAX_BYTES);
  assert.ok(PAGE_SOURCE_MAX_BYTES < TOTAL_DIAGNOSTICS_MAX_BYTES);
});

test('truncateTail returns content verbatim just under and exactly at the cap', () => {
  const under = truncateTail('abcd', 10);
  assert.equal(under.truncated, false);
  assert.equal(under.content.toString('utf8'), 'abcd');
  assert.equal(under.keptBytes, 4);

  const atCap = truncateTail('abcde', 5);
  assert.equal(atCap.truncated, false);
  assert.equal(atCap.content.toString('utf8'), 'abcde');
});

test('truncateTail over the cap keeps the tail, drops the head, and never exceeds the cap', () => {
  const input = `HEADMARK${'x'.repeat(10_000)}TAILMARK`;
  const cap = 500;
  const truncated = truncateTail(input, cap);

  assert.equal(truncated.truncated, true);
  assert.ok(truncated.content.length <= cap);
  const text = truncated.content.toString('utf8');
  assert.ok(text.endsWith('TAILMARK'));
  assert.doesNotMatch(text, /HEADMARK/);
  assert.ok(truncated.originalBytes > cap);
});

test('truncateTail degrades to a pure tail slice when the cap is smaller than the notice', () => {
  const input = '0123456789';
  const truncated = truncateTail(input, 4);
  assert.equal(truncated.truncated, true);
  assert.equal(truncated.content.length, 4);
  assert.equal(truncated.content.toString('utf8'), '6789');
});

test('DiagnosticBudget enforces the total across files and empties writes once exhausted', () => {
  const budget = new DiagnosticBudget(100);
  assert.equal(budget.remaining, 100);

  const first = budget.fit('a'.repeat(60), 1000);
  assert.equal(first.content.length, 60);
  assert.equal(budget.remaining, 40);

  const second = budget.fit('b'.repeat(60), 1000);
  assert.ok(second.content.length <= 40);

  const third = budget.fit('c'.repeat(60), 1000);
  assert.equal(third.content.length, 0);
  assert.equal(budget.remaining, 0);

  const totalKept =
    first.content.length + second.content.length + third.content.length;
  assert.ok(totalKept <= 100);
});

test('DiagnosticBudget.reserve debits untruncatable bytes and floors at zero', () => {
  const budget = new DiagnosticBudget(50);
  budget.reserve(30);
  assert.equal(budget.remaining, 20);
  budget.reserve(1000);
  assert.equal(budget.remaining, 0);
});

// --- Collector integration -------------------------------------------------

test('a failed attempt writes a manifest referencing every diagnostic with accurate byte sizes', async () => {
  await withTempArtifacts(async ({ root, workerLog }) => {
    clearActionTrace();
    recordAction(DRAG_ACTION);
    const hooks = createFailureArtifactHooks(WEB_TARGET, {
      artifactsRoot: root,
      webdriverLogPath: workerLog(WEB_TARGET.id),
      now: () => new Date('2026-07-16T00:00:00.000Z'),
      driver: webDriver(),
    });

    await hooks.afterTest(
      TEST,
      MOCHA_CONTEXT,
      result(false, 0, new Error('x')),
    );

    const directory = attemptDirectory(root, WEB_TARGET);
    const manifest = await readManifest(directory);

    assert.equal(manifest.version, 1);
    assert.deepEqual(manifest.target, WEB_TARGET);
    assert.deepEqual(manifest.test, {
      specFile: IDENTITY.specFile,
      fullTitle: IDENTITY.fullTitle,
      attempt: 1,
      durationMs: 42,
    });
    assert.deepEqual(manifest.renderer, {
      expected: 'wasm',
      observedLabel: 'WASM',
    });
    assert.deepEqual(manifest.viewport, {
      window: { x: 4, y: 8, width: 1200, height: 800 },
      dpr: 2,
    });
    assert.deepEqual(manifest.inputActions, [DRAG_ACTION]);

    const kinds = manifest.files.map((file) => file.kind).sort();
    assert.deepEqual(kinds, [
      'ax-source',
      'environment',
      'input-actions',
      'mirror-excerpt',
      'screenshot',
      'webdriver-log',
    ]);

    for (const file of manifest.files) {
      const info = await stat(resolve(directory, file.relativePath));
      assert.equal(info.size, file.bytes);
    }
    // The manifest indexes the OTHER files; it does not list itself.
    assert.ok(
      !manifest.files.some((file) => file.relativePath === 'manifest.json'),
    );
  });
});

test('web attempts add browser console and current URL evidence to the manifest', async () => {
  await withTempArtifacts(async ({ root, workerLog }) => {
    const hooks = createFailureArtifactHooks(WEB_TARGET, {
      artifactsRoot: root,
      webdriverLogPath: workerLog(WEB_TARGET.id),
      driver: webDriver({
        getBrowserLogs: async () => [
          { level: 'SEVERE', message: 'boom at canvas' },
        ],
        getCurrentUrl: async () => 'http://127.0.0.1:4173/editor/e2e',
      }),
    });

    await hooks.afterTest(TEST, MOCHA_CONTEXT, result(false));

    const directory = attemptDirectory(root, WEB_TARGET);
    const manifest = await readManifest(directory);
    const kinds = new Set(manifest.files.map((file) => file.kind));
    assert.ok(kinds.has('browser-console'));
    assert.ok(kinds.has('current-url'));
    assert.ok(!kinds.has('appium-wda-log'));

    assert.match(
      await readFile(join(directory, 'browser-console.log'), 'utf8'),
      /boom at canvas/,
    );
    assert.match(
      await readFile(join(directory, 'current-url.txt'), 'utf8'),
      /127\.0\.0\.1:4173/,
    );
  });
});

test('Mac2 attempts add Appium/WDA logs and app state, not web evidence', async () => {
  await withTempArtifacts(async ({ root, workerLog }) => {
    const hooks = createFailureArtifactHooks(MACOS_TARGET, {
      artifactsRoot: root,
      webdriverLogPath: workerLog(MACOS_TARGET.id),
      driver: macDriver({
        getAppiumLogs: async () => 'WDA session log line\n',
        getAppState: async () => ({ state: 4, bundleId: 'com.crystal.design' }),
      }),
    });

    await hooks.afterTest(TEST, MOCHA_CONTEXT, result(false));

    const directory = attemptDirectory(root, MACOS_TARGET);
    const manifest = await readManifest(directory);
    const kinds = new Set(manifest.files.map((file) => file.kind));
    assert.equal(manifest.renderer.expected, 'metal');
    assert.equal(manifest.renderer.observedLabel, 'Metal');
    assert.ok(kinds.has('appium-wda-log'));
    assert.ok(kinds.has('app-state'));
    assert.ok(!kinds.has('browser-console'));
    assert.ok(!kinds.has('current-url'));

    assert.match(
      await readFile(join(directory, 'app-state.txt'), 'utf8'),
      /com\.crystal\.design/,
    );
  });
});

test('visual actual/diff PNGs are referenced by the manifest; the dead expected bucket is ignored', async () => {
  await withTempArtifacts(async ({ root, workerLog }) => {
    const execution = testExecution(WEB_TARGET);
    const visualRoot = join(
      root,
      execution.profile.key,
      execution.runId,
      'visual',
    );
    // Seed all three buckets — including a stray `expected` — to prove the scan
    // references only `actual`/`diff`; committed spec-owned baselines never live
    // under `screenshotPath/expected`, so that bucket is not real.
    for (const bucket of ['actual', 'expected', 'diff'] as const) {
      const dir = join(visualRoot, bucket);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'rectangle-moved.png'), `${bucket}-png-bytes`);
    }

    const hooks = createFailureArtifactHooks(WEB_TARGET, {
      artifactsRoot: root,
      webdriverLogPath: workerLog(WEB_TARGET.id),
      driver: webDriver(),
    });

    await hooks.afterTest(TEST, MOCHA_CONTEXT, result(false));

    const directory = attemptDirectory(root, WEB_TARGET);
    const manifest = await readManifest(directory);
    const visual = manifest.files.filter((file) =>
      file.kind.startsWith('visual-'),
    );
    assert.deepEqual(visual.map((file) => file.kind).sort(), [
      'visual-actual',
      'visual-diff',
    ]);
    for (const file of visual) {
      assert.match(file.relativePath, /^\.\.\/\.\.\/visual\//);
      const info = await stat(resolve(directory, file.relativePath));
      assert.equal(info.size, file.bytes);
    }
  });
});

test('oversized worker logs are truncated to the 2 MB tail and the manifest records the bounded size', async () => {
  await withTempArtifacts(async ({ root, workerLog }) => {
    const path = workerLog(WEB_TARGET.id);
    const oversized = `${'h'.repeat(TEXT_LOG_MAX_BYTES + 500_000)}WORKER-TAIL-MARK`;
    await writeFile(path, oversized);

    const hooks = createFailureArtifactHooks(WEB_TARGET, {
      artifactsRoot: root,
      webdriverLogPath: path,
      driver: webDriver(),
    });

    await hooks.afterTest(TEST, MOCHA_CONTEXT, result(false));

    const directory = attemptDirectory(root, WEB_TARGET);
    const stored = await readFile(join(directory, 'webdriver.log'), 'utf8');
    assert.ok(Buffer.byteLength(stored, 'utf8') <= TEXT_LOG_MAX_BYTES);
    assert.ok(stored.endsWith('WORKER-TAIL-MARK'));

    const manifest = await readManifest(directory);
    const entry = manifest.files.find((file) => file.kind === 'webdriver-log');
    assert.ok(entry !== undefined);
    const info = await stat(join(directory, 'webdriver.log'));
    assert.equal(entry.bytes, info.size);
  });
});

test('a screenshot collector failure still writes the manifest and preserves the product assertion error', async () => {
  await withTempArtifacts(async ({ root, workerLog }) => {
    const original = new Error('product assertion failed');
    const hooks = createFailureArtifactHooks(WEB_TARGET, {
      artifactsRoot: root,
      webdriverLogPath: workerLog(WEB_TARGET.id),
      driver: webDriver({
        takeScreenshot: async () => {
          throw new Error('screenshot transport failed');
        },
      }),
    });
    const failedResult = result(false, 0, original);

    await assert.doesNotReject(
      hooks.afterTest(TEST, MOCHA_CONTEXT, failedResult),
    );
    // The artifact failure never replaces the original product error.
    assert.equal(failedResult.error, original);

    const directory = attemptDirectory(root, WEB_TARGET);
    const manifest = await readManifest(directory);
    assert.equal(manifest.version, 1);
    // The failed screenshot is absent; the remaining diagnostics are present.
    assert.ok(!manifest.files.some((file) => file.kind === 'screenshot'));
    assert.ok(manifest.files.some((file) => file.kind === 'environment'));
    assert.ok(manifest.files.some((file) => file.kind === 'input-actions'));

    const entries = await readdir(directory);
    assert.ok(entries.includes('manifest.json'));
    assert.ok(entries.includes('environment.json'));
    assert.match(
      await readFile(join(directory, 'artifact-errors.txt'), 'utf8'),
      /window\.png.*screenshot transport failed/,
    );
    // The manifest references the flushed error file too.
    assert.ok(manifest.files.some((file) => file.kind === 'artifact-errors'));
  });
});

test('opt-in native video is captured only for macOS when the config enables it', async () => {
  await withTempArtifacts(async ({ root, workerLog }) => {
    const recording = { captured: 0 };
    const capture = async () => {
      recording.captured += 1;
      return Buffer.from('mp4-bytes').toString('base64');
    };

    // Enabled + macOS → recording written and referenced.
    const macHooks = createFailureArtifactHooks(MACOS_TARGET, {
      artifactsRoot: root,
      webdriverLogPath: workerLog(MACOS_TARGET.id),
      captureNativeVideo: true,
      driver: macDriver({ captureScreenRecording: capture }),
    });
    await macHooks.afterTest(TEST, MOCHA_CONTEXT, result(false, 1));

    const macDir = attemptDirectory(root, MACOS_TARGET, IDENTITY, 2);
    const macManifest = await readManifest(macDir);
    assert.equal(recording.captured, 1);
    assert.ok(
      macManifest.files.some((file) => file.kind === 'screen-recording'),
    );
    assert.ok((await readdir(macDir)).includes('screen-recording.mp4'));

    // Web target with the flag on → target guard prevents capture.
    const webHooks = createFailureArtifactHooks(WEB_TARGET, {
      artifactsRoot: root,
      webdriverLogPath: workerLog(WEB_TARGET.id),
      captureNativeVideo: true,
      driver: webDriver(),
    });
    await webHooks.afterTest(TEST, MOCHA_CONTEXT, result(false));
    const webManifest = await readManifest(attemptDirectory(root, WEB_TARGET));
    assert.ok(
      !webManifest.files.some((file) => file.kind === 'screen-recording'),
    );
  });
});

test('opt-in native video arms the recording in beforeTest and stops it on failure', async () => {
  await withTempArtifacts(async ({ root, workerLog }) => {
    let started = 0;
    let stopped = 0;
    const hooks = createFailureArtifactHooks(MACOS_TARGET, {
      artifactsRoot: root,
      webdriverLogPath: workerLog(MACOS_TARGET.id),
      captureNativeVideo: true,
      driver: macDriver({
        beginScreenRecording: async () => {
          started += 1;
        },
        captureScreenRecording: async () => {
          stopped += 1;
          return Buffer.from('mp4-bytes').toString('base64');
        },
      }),
    });

    hooks.beforeTest(TEST, MOCHA_CONTEXT);
    // beforeTest arms the recording fire-and-forget; let the microtask settle.
    await new Promise((resolve) => setImmediate(resolve));
    await hooks.afterTest(TEST, MOCHA_CONTEXT, result(false, 1));

    assert.equal(started, 1);
    assert.equal(stopped, 1);
    const directory = attemptDirectory(root, MACOS_TARGET, IDENTITY, 2);
    assert.ok((await readdir(directory)).includes('screen-recording.mp4'));
  });
});

test('beforeTest never arms a recording on web even with the opt-in flag', async () => {
  await withTempArtifacts(async ({ root, workerLog }) => {
    let started = 0;
    const hooks = createFailureArtifactHooks(WEB_TARGET, {
      artifactsRoot: root,
      webdriverLogPath: workerLog(WEB_TARGET.id),
      captureNativeVideo: true,
      driver: {
        ...webDriver(),
        beginScreenRecording: async () => {
          started += 1;
        },
      },
    });

    hooks.beforeTest(TEST, MOCHA_CONTEXT);
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(started, 0);
  });
});

test('native video is skipped when the opt-in flag is absent even if the driver supports it', async () => {
  await withTempArtifacts(async ({ root, workerLog }) => {
    let captured = 0;
    const hooks = createFailureArtifactHooks(MACOS_TARGET, {
      artifactsRoot: root,
      webdriverLogPath: workerLog(MACOS_TARGET.id),
      driver: macDriver({
        captureScreenRecording: async () => {
          captured += 1;
          return '';
        },
      }),
    });

    await hooks.afterTest(TEST, MOCHA_CONTEXT, result(false));

    const directory = attemptDirectory(root, MACOS_TARGET);
    const manifest = await readManifest(directory);
    assert.equal(captured, 0);
    assert.ok(!manifest.files.some((file) => file.kind === 'screen-recording'));
  });
});
