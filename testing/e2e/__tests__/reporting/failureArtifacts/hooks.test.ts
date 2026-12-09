import assert from 'node:assert/strict';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import test from 'node:test';

import type { Frameworks } from '@wdio/types';
import { _setGlobal } from '@wdio/globals';

import {
  clearActionTrace,
  readActionTrace,
  recordAction,
  type InputActionTraceEntry,
} from '../../../harness/core/input/actionTrace.ts';
import { createFailureArtifactHooks as createFailureArtifactHooksCore } from '../../../reporting/failureArtifacts/hooks.ts';
import {
  failureArtifactDir as failureArtifactDirCore,
  type FailureArtifactIdentity,
} from '../../../reporting/failureArtifacts/identity.ts';
import {
  clearArtifactErrors,
  readArtifactErrors,
  recordArtifactError,
} from '../../../reporting/failureArtifacts/state.ts';
import {
  MACOS_TARGET,
  WEB_TARGET,
} from '../../../harness/core/runtime/target.ts';
import { createWdioConfig, e2eRoot } from '../../../config/createWdioConfig.ts';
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

const INPUT_ACTION: InputActionTraceEntry = {
  id: 'drag-through',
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

const MOCHA_CONTEXT = {
  test: {
    file: resolve(e2eRoot, IDENTITY.specFile),
    fullTitle: () => IDENTITY.fullTitle,
  },
};

function artifactDirectory(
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

function result(
  passed: boolean,
  attempts = 0,
  error?: Error,
): Frameworks.TestResult {
  return {
    passed,
    duration: 20,
    retries: { attempts, limit: 2 },
    exception: error?.message ?? '',
    status: passed ? 'passed' : 'failed',
    error,
  };
}

function driver(
  overrides: Partial<{
    readonly takeScreenshot: () => Promise<string>;
    readonly getPageSource: () => Promise<string>;
    readonly getWindowRect: () => Promise<{
      x: number;
      y: number;
      width: number;
      height: number;
    }>;
    readonly readWebDpr: () => Promise<unknown>;
  }> = {},
) {
  return {
    capabilities: {
      browserName: 'chrome',
      browserVersion: 'stable',
      'vendor:options': {
        build: 'local-proof',
        accessKey: 'must-not-leak',
        nested: { authToken: 'also-secret' },
      },
    },
    takeScreenshot: async () => Buffer.from('window-png').toString('base64'),
    getPageSource: async () =>
      `<html>${'a'.repeat(7_000)}Canvas${'z'.repeat(7_000)}</html>`,
    getWindowRect: async () => ({ x: 4, y: 8, width: 1200, height: 800 }),
    readWebDpr: async () => 2,
    ...overrides,
  };
}

async function withTempArtifacts(
  run: (paths: {
    root: string;
    workerLog: (targetId: string) => string;
  }) => Promise<void>,
): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'crystal-artifacts-'));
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
    await rm(root, { recursive: true, force: true });
  }
}

test('artifact directory is profile/run/test/attempt stable and filesystem safe', () => {
  const directory = failureArtifactDir(WEB_TARGET, IDENTITY, 1);
  assert.match(
    directory,
    /e2e\/artifacts\/web-chromium-wasm-web-chromium-[a-f0-9]{16}\/unit-run\/canvas-accessibility-input-selects-moves-[a-f0-9]{16}\/attempt-1$/,
  );
  const traversal = failureArtifactDir(
    WEB_TARGET,
    {
      specFile: 'specs/editor/move-node.e2e.ts',
      fullTitle: '../../ outside \\ nested / Canvas?!',
    },
    2,
  );
  assert.match(
    traversal,
    /web-chromium-wasm-web-chromium-[a-f0-9]{16}\/unit-run\/outside-nested-canvas-[a-f0-9]{16}\/attempt-2$/,
  );
  assert.throws(() => failureArtifactDir(WEB_TARGET, IDENTITY, 0), /attempt/i);
  assert.throws(
    () => failureArtifactDir(WEB_TARGET, IDENTITY, 1.5),
    /attempt/i,
  );
});

test('artifact identity is collision-resistant, bounded, stable, and retry-aware', () => {
  const specFile = 'specs/editor/move-node.e2e.ts';
  const identities = [
    { specFile, fullTitle: 'outer a inner / a+b' },
    { specFile, fullTitle: 'outer b inner / a+b' },
    { specFile, fullTitle: 'outer a inner / a b' },
    { specFile, fullTitle: 'outer a inner / ąęść 🧪' },
    { specFile, fullTitle: `outer a inner / ${'very-long-title-'.repeat(40)}` },
    {
      specFile: 'specs/editor/another-spec.e2e.ts',
      fullTitle: 'outer a inner / a+b',
    },
  ] as const;
  const directories = identities.map((identity) =>
    failureArtifactDir(WEB_TARGET, identity, 1),
  );

  assert.equal(new Set(directories).size, identities.length);
  assert.equal(
    failureArtifactDir(WEB_TARGET, identities[0], 1),
    directories[0],
  );
  assert.notEqual(
    failureArtifactDir(WEB_TARGET, identities[0], 2),
    directories[0],
  );
  for (const directory of directories) {
    const testComponent = directory.split('/').at(-2);
    assert.ok(testComponent !== undefined && testComponent.length <= 96);
  }
});

test('failed attempt writes input-actions.json with a complete immutable trace', async () => {
  await withTempArtifacts(async ({ root, workerLog }) => {
    clearActionTrace();
    recordAction(INPUT_ACTION);
    const previousLogPath = process.env.WDIO_LOG_PATH;
    process.env.WDIO_LOG_PATH = workerLog(WEB_TARGET.id);
    try {
      const hooks = createFailureArtifactHooks(WEB_TARGET, {
        artifactsRoot: root,
        now: () => new Date('2026-07-15T08:09:10.000Z'),
        driver: driver(),
      });

      const capture = hooks.afterTest(
        TEST,
        MOCHA_CONTEXT,
        result(false, 1, new Error('original')),
      );
      recordAction({ ...INPUT_ACTION, id: 'late-action' });
      await capture;
    } finally {
      if (previousLogPath === undefined) delete process.env.WDIO_LOG_PATH;
      else process.env.WDIO_LOG_PATH = previousLogPath;
    }

    const directory = artifactDirectory(root, WEB_TARGET, IDENTITY, 2);
    assert.deepEqual((await readdir(directory)).sort(), [
      'ax-source.xml-or-html',
      'environment.json',
      'input-actions.json',
      'manifest.json',
      'mirror-excerpt.xml-or-html',
      'webdriver.log',
      'window.png',
    ]);
    assert.equal(
      (await readFile(join(directory, 'window.png'))).toString(),
      'window-png',
    );
    assert.equal(
      await readFile(join(directory, 'webdriver.log'), 'utf8'),
      'webdriver worker output\n',
    );
    const source = await readFile(
      join(directory, 'ax-source.xml-or-html'),
      'utf8',
    );
    const excerpt = await readFile(
      join(directory, 'mirror-excerpt.xml-or-html'),
      'utf8',
    );
    assert.equal(excerpt.length, 12_000);
    assert.match(excerpt, /Canvas/);
    assert.ok(source.length > excerpt.length);
    assert.deepEqual(
      JSON.parse(await readFile(join(directory, 'input-actions.json'), 'utf8')),
      [INPUT_ACTION],
    );
    assert.deepEqual(
      JSON.parse(await readFile(join(directory, 'environment.json'), 'utf8')),
      {
        targetId: 'web-chromium-wasm',
        profile: testExecution(WEB_TARGET).profile,
        runId: 'unit-run',
        expectedRenderer: 'wasm',
        capabilities: {
          browserName: 'chrome',
          browserVersion: 'stable',
          'vendor:options': {
            build: 'local-proof',
            accessKey: '[REDACTED]',
            nested: { authToken: '[REDACTED]' },
          },
        },
        windowRect: { x: 4, y: 8, width: 1200, height: 800 },
        dpr: 2,
        timestamp: '2026-07-15T08:09:10.000Z',
      },
    );
    assert.equal(Object.isFrozen(readActionTrace()), true);
  });
});

test('an over-budget input trace is omitted with evidence instead of writing malformed JSON', async () => {
  await withTempArtifacts(async ({ root, workerLog }) => {
    clearActionTrace();
    recordAction(INPUT_ACTION);
    const options = {
      artifactsRoot: root,
      webdriverLogPath: workerLog(WEB_TARGET.id),
      diagnosticBudgetBytes: 100,
      driver: driver({ getPageSource: async () => '<html></html>' }),
    } satisfies Parameters<typeof createFailureArtifactHooksCore>[3];
    const hooks = createFailureArtifactHooks(WEB_TARGET, options);

    await hooks.afterTest(TEST, MOCHA_CONTEXT, result(false));

    const directory = artifactDirectory(root, WEB_TARGET);
    const names = await readdir(directory);
    assert.ok(!names.includes('input-actions.json'));
    for (const name of names.filter((candidate) =>
      candidate.endsWith('.json'),
    )) {
      const contents = await readFile(join(directory, name), 'utf8');
      assert.doesNotThrow(() => JSON.parse(contents));
    }
    assert.match(
      await readFile(join(directory, 'artifact-errors.txt'), 'utf8'),
      /input-actions\.json.*complete JSON.*budget/i,
    );
    const manifest = JSON.parse(
      await readFile(join(directory, 'manifest.json'), 'utf8'),
    ) as {
      readonly files: readonly { readonly kind: string }[];
    };
    assert.ok(!manifest.files.some((file) => file.kind === 'input-actions'));
  });
});

test('mirror excerpt targets the web accessibility root instead of CanvasPool preload text', async () => {
  await withTempArtifacts(async ({ root, workerLog }) => {
    const identity = {
      specFile: 'specs/editor/web-excerpt.e2e.ts',
      fullTitle: 'web mirror excerpt',
    };
    const source = `<html>CanvasPool${'a'.repeat(7_000)}<output aria-label="Canvas renderer: WASM"></output>${'b'.repeat(13_000)}<main aria-label="Canvas"><button aria-label="Rectangle"></button></main></html>`;
    const hooks = createFailureArtifactHooks(WEB_TARGET, {
      artifactsRoot: root,
      webdriverLogPath: workerLog(WEB_TARGET.id),
      driver: driver({ getPageSource: async () => source }),
    });
    await hooks.afterTest(
      TEST,
      {
        test: {
          file: resolve(e2eRoot, identity.specFile),
          fullTitle: () => identity.fullTitle,
        },
      },
      result(false),
    );

    const excerpt = await readFile(
      join(
        artifactDirectory(root, WEB_TARGET, identity),
        'mirror-excerpt.xml-or-html',
      ),
      'utf8',
    );
    assert.equal(excerpt.length, 12_000);
    assert.match(excerpt, /aria-label="Canvas"/);
    assert.doesNotMatch(excerpt, /CanvasPool/);
    assert.doesNotMatch(excerpt, /Canvas renderer:/);
  });
});

test('mirror excerpt targets the Mac2 accessibility root and falls back to renderer status', async () => {
  await withTempArtifacts(async ({ root, workerLog }) => {
    const cases = [
      {
        identity: {
          specFile: 'specs/editor/mac-root-excerpt.e2e.ts',
          fullTitle: 'mac root excerpt',
        },
        source: `<XCUIElementTypeApplication><Asset name="CanvasPool"/>${'x'.repeat(13_000)}<XCUIElementTypeGroup label="Canvas"><XCUIElementTypeButton label="Rectangle"/></XCUIElementTypeGroup></XCUIElementTypeApplication>`,
        expected: /label="Canvas"/,
      },
      {
        identity: {
          specFile: 'specs/editor/renderer-excerpt.e2e.ts',
          fullTitle: 'renderer fallback excerpt',
        },
        source: `<html>CanvasPool${'x'.repeat(13_000)}<output aria-label="Canvas renderer: Metal"></output>${'z'.repeat(7_000)}</html>`,
        expected: /Canvas renderer: Metal/,
      },
    ] as const;

    for (const sample of cases) {
      const target = MACOS_TARGET;
      const hooks = createFailureArtifactHooks(target, {
        artifactsRoot: root,
        webdriverLogPath: workerLog(target.id),
        driver: driver({ getPageSource: async () => sample.source }),
      });
      await hooks.afterTest(
        TEST,
        {
          test: {
            file: resolve(e2eRoot, sample.identity.specFile),
            fullTitle: () => sample.identity.fullTitle,
          },
        },
        result(false),
      );
      const excerpt = await readFile(
        join(
          artifactDirectory(root, target, sample.identity),
          'mirror-excerpt.xml-or-html',
        ),
        'utf8',
      );
      assert.equal(excerpt.length, 12_000);
      assert.match(excerpt, sample.expected);
      assert.doesNotMatch(excerpt, /CanvasPool/);
    }
  });
});

test('beforeTest clears trace and passing tests do not create artifacts', async () => {
  await withTempArtifacts(async ({ root, workerLog }) => {
    recordAction(INPUT_ACTION);
    const hooks = createFailureArtifactHooks(WEB_TARGET, {
      artifactsRoot: root,
      webdriverLogPath: workerLog(WEB_TARGET.id),
      driver: driver(),
    });

    hooks.beforeTest(TEST, MOCHA_CONTEXT);
    assert.deepEqual(readActionTrace(), []);
    await hooks.afterTest(TEST, MOCHA_CONTEXT, result(true));
    assert.deepEqual((await readdir(root)).sort(), [
      testExecution(MACOS_TARGET).profile.key,
      testExecution(WEB_TARGET).profile.key,
    ]);
  });
});

test('attempt-scoped artifact errors are cleared before a test and flushed after failure', async () => {
  await withTempArtifacts(async ({ root, workerLog }) => {
    recordArtifactError('visual/stale.png', new Error('stale write'));
    const hooks = createFailureArtifactHooks(WEB_TARGET, {
      artifactsRoot: root,
      webdriverLogPath: workerLog(WEB_TARGET.id),
      driver: driver(),
    });

    hooks.beforeTest(TEST, MOCHA_CONTEXT);
    assert.deepEqual(readArtifactErrors(), []);
    recordArtifactError(
      'visual/actual/rectangle.png',
      new Error('diagnostic write failed'),
    );
    await hooks.afterTest(TEST, MOCHA_CONTEXT, result(false));

    assert.match(
      await readFile(
        join(artifactDirectory(root, WEB_TARGET), 'artifact-errors.txt'),
        'utf8',
      ),
      /visual\/actual\/rectangle\.png.*diagnostic write failed/,
    );
    clearArtifactErrors();
  });
});

test('artifact command failures are isolated and never replace the original test error', async () => {
  await withTempArtifacts(async ({ root, workerLog }) => {
    const original = new Error('product assertion failed');
    const hooks = createFailureArtifactHooks(WEB_TARGET, {
      artifactsRoot: root,
      webdriverLogPath: workerLog(WEB_TARGET.id),
      driver: driver({
        takeScreenshot: async () => {
          throw new Error('screenshot transport failed');
        },
        getWindowRect: async () => {
          throw new Error('window command failed');
        },
      }),
    });
    const failedResult = result(false, 0, original);

    await assert.doesNotReject(
      hooks.afterTest(TEST, MOCHA_CONTEXT, failedResult),
    );
    assert.equal(failedResult.error, original);

    const directory = artifactDirectory(root, WEB_TARGET);
    const errors = await readFile(
      join(directory, 'artifact-errors.txt'),
      'utf8',
    );
    assert.match(errors, /window\.png.*screenshot transport failed/);
    assert.match(errors, /environment\.json.*window command failed/);
    assert.equal(
      JSON.parse(await readFile(join(directory, 'environment.json'), 'utf8'))
        .windowRect,
      null,
    );
    assert.ok((await readdir(directory)).includes('input-actions.json'));
  });
});

test('invalid runner identity cannot replace the original test failure', async () => {
  await withTempArtifacts(async ({ root, workerLog }) => {
    const hooks = createFailureArtifactHooks(WEB_TARGET, {
      artifactsRoot: root,
      webdriverLogPath: workerLog(WEB_TARGET.id),
      driver: driver(),
    });
    const failedResult = result(false, 0, new Error('product failure'));

    await assert.doesNotReject(
      hooks.afterTest(
        TEST,
        {
          test: {
            file: '/outside/e2e/spec.ts',
            fullTitle: () => 'outside spec',
          },
        },
        failedResult,
      ),
    );
    assert.equal(failedResult.error?.message, 'product failure');
  });
});

test('Mac2 environment uses its explicit target and never executes browser JavaScript for DPR', async () => {
  await withTempArtifacts(async ({ root, workerLog }) => {
    let dprReads = 0;
    const nativeDriver = {
      ...driver({
        readWebDpr: async () => {
          dprReads += 1;
          throw new Error('browser JavaScript must not run on Mac2');
        },
      }),
      capabilities: {
        platformName: 'Mac',
        'appium:automationName': 'Mac2',
        'appium:pixelRatio': 2,
      },
    };
    const hooks = createFailureArtifactHooks(MACOS_TARGET, {
      artifactsRoot: root,
      webdriverLogPath: workerLog(MACOS_TARGET.id),
      driver: nativeDriver,
    });

    await hooks.afterTest(TEST, MOCHA_CONTEXT, result(false));

    const environment = JSON.parse(
      await readFile(
        join(artifactDirectory(root, MACOS_TARGET), 'environment.json'),
        'utf8',
      ),
    );
    assert.equal(environment.targetId, 'macos-metal');
    assert.equal(environment.expectedRenderer, 'metal');
    assert.equal(environment.dpr, 2);
    assert.equal(dprReads, 0);
  });
});

test('environment artifacts redact capability credentials in key and URL forms', async () => {
  await withTempArtifacts(async ({ root, workerLog }) => {
    const secrets = [
      'api-key-value',
      'private-key-value',
      'credential-value',
      'authorization-value',
      'vendor-key-value',
      'vendor-user-value',
      'url-user-value',
      'url-password-value',
      'url-token-value',
      'url-query-key-value',
    ];
    const secretDriver = {
      ...driver(),
      capabilities: {
        browserName: 'chrome',
        apiKey: secrets[0],
        privateKey: secrets[1],
        credential: secrets[2],
        authorization: secrets[3],
        'vendor:options': {
          build: 'local-proof',
          key: secrets[4],
          user: secrets[5],
          endpoint: `https://${secrets[6]}:${secrets[7]}@example.test/session?token=${secrets[8]}&apiKey=${secrets[9]}&region=eu`,
        },
      },
    };
    const hooks = createFailureArtifactHooks(WEB_TARGET, {
      artifactsRoot: root,
      webdriverLogPath: workerLog(WEB_TARGET.id),
      driver: secretDriver,
    });

    await hooks.afterTest(TEST, MOCHA_CONTEXT, result(false));

    const serialized = await readFile(
      join(artifactDirectory(root, WEB_TARGET), 'environment.json'),
      'utf8',
    );
    for (const secret of secrets)
      assert.doesNotMatch(serialized, new RegExp(secret));
    assert.match(serialized, /local-proof/);
    assert.match(serialized, /region=eu/);
  });
});

test('webdriver log cannot escape the target artifact root through a symlink', async () => {
  await withTempArtifacts(async ({ root }) => {
    const outside = join(root, 'outside-worker.log');
    const webExecution = testExecution(WEB_TARGET);
    const link = join(
      root,
      webExecution.profile.key,
      webExecution.runId,
      'linked-worker.log',
    );
    await writeFile(outside, 'credential-bearing external log');
    await symlink(outside, link);
    const hooks = createFailureArtifactHooks(WEB_TARGET, {
      artifactsRoot: root,
      webdriverLogPath: link,
      driver: driver(),
    });

    await hooks.afterTest(TEST, MOCHA_CONTEXT, result(false));

    const directory = artifactDirectory(root, WEB_TARGET);
    assert.match(
      await readFile(join(directory, 'artifact-errors.txt'), 'utf8'),
      /webdriver\.log.*inside/i,
    );
    assert.doesNotMatch(
      await readFile(join(directory, 'webdriver.log'), 'utf8'),
      /credential-bearing/,
    );
  });
});

test('WDIO config captures the per-spec worker log before WDIO overwrites its environment path', async () => {
  const identity = {
    specFile: 'specs/editor/worker-log-capture.e2e.ts',
    fullTitle: 'worker log lifecycle capture',
  };
  const targetRoot = resolve(
    e2eRoot,
    'artifacts',
    testExecution(WEB_TARGET).profile.key,
    testExecution(WEB_TARGET).runId,
  );
  const workerLog = join(targetRoot, 'worker-log-capture.e2e-0-0.log');
  const launcherLog = join(targetRoot, 'wdio.log');
  const directory = failureArtifactDir(WEB_TARGET, identity, 1);
  const previousLogPath = process.env.WDIO_LOG_PATH;
  await mkdir(targetRoot, { recursive: true });
  await writeFile(workerLog, 'per-spec worker output\n');
  await writeFile(launcherLog, 'launcher output\n');
  process.env.WDIO_LOG_PATH = workerLog;
  const config = createWdioConfig(
    WEB_TARGET,
    testAutomationProfile(WEB_TARGET),
    testExecution(WEB_TARGET),
  );
  process.env.WDIO_LOG_PATH = launcherLog;
  _setGlobal('browser', driver(), false);

  try {
    const hook = config.afterTest;
    assert.equal(typeof hook, 'function');
    if (typeof hook !== 'function') throw new Error('afterTest hook missing');
    await hook(
      TEST,
      {
        test: {
          file: resolve(e2eRoot, identity.specFile),
          fullTitle: () => identity.fullTitle,
        },
      },
      result(false),
    );
    assert.equal(
      await readFile(join(directory, 'webdriver.log'), 'utf8'),
      'per-spec worker output\n',
    );
  } finally {
    if (previousLogPath === undefined) delete process.env.WDIO_LOG_PATH;
    else process.env.WDIO_LOG_PATH = previousLogPath;
    await Promise.all([
      rm(directory, { recursive: true, force: true }),
      unlink(workerLog).catch(() => undefined),
      unlink(launcherLog).catch(() => undefined),
    ]);
  }
});

test('unexpected artifact serialization failures still preserve the original test error', async () => {
  await withTempArtifacts(async ({ root, workerLog }) => {
    const original = new Error('original application failure');
    const brokenDriver = {
      ...driver(),
      capabilities: {
        browserName: 'chrome',
        'vendor:options': { nonJsonValue: 1n },
      },
    };
    const hooks = createFailureArtifactHooks(WEB_TARGET, {
      artifactsRoot: root,
      webdriverLogPath: workerLog(WEB_TARGET.id),
      driver: brokenDriver,
    });
    const failedResult = result(false, 0, original);

    await assert.doesNotReject(
      hooks.afterTest(TEST, MOCHA_CONTEXT, failedResult),
    );
    assert.equal(failedResult.error, original);
    assert.match(
      await readFile(
        join(artifactDirectory(root, WEB_TARGET), 'artifact-errors.txt'),
        'utf8',
      ),
      /artifact collection.*BigInt/i,
    );
  });
});

test('real WDIO Mocha context derives identity from spec path and complete nested title', async () => {
  await withTempArtifacts(async ({ root, workerLog }) => {
    const hooks = createFailureArtifactHooks(WEB_TARGET, {
      artifactsRoot: root,
      webdriverLogPath: workerLog(WEB_TARGET.id),
      driver: driver(),
    });
    const actualMochaPayload = {
      title: 'selects and moves a canvas object',
      parent: 'canvas accessibility input',
    };
    const nestedIdentity = {
      specFile: 'specs/editor/move-node.e2e.ts',
      fullTitle:
        'editor / nested scenario / canvas accessibility input / selects and moves a canvas object',
    };
    const actualMochaContext = {
      test: {
        file: resolve(e2eRoot, nestedIdentity.specFile),
        fullTitle: () => nestedIdentity.fullTitle,
      },
    };
    const siblingIdentity = {
      ...nestedIdentity,
      fullTitle:
        'another outer suite / nested scenario / canvas accessibility input / selects and moves a canvas object',
    };

    await hooks.afterTest(
      actualMochaPayload,
      actualMochaContext,
      result(false),
    );
    await hooks.afterTest(
      actualMochaPayload,
      {
        test: {
          file: resolve(e2eRoot, siblingIdentity.specFile),
          fullTitle: () => siblingIdentity.fullTitle,
        },
      },
      result(false),
    );

    const directory = artifactDirectory(root, WEB_TARGET, nestedIdentity);
    const siblingDirectory = artifactDirectory(
      root,
      WEB_TARGET,
      siblingIdentity,
    );
    assert.notEqual(directory, siblingDirectory);
    assert.deepEqual((await readdir(directory)).sort(), [
      'ax-source.xml-or-html',
      'environment.json',
      'input-actions.json',
      'manifest.json',
      'mirror-excerpt.xml-or-html',
      'webdriver.log',
      'window.png',
    ]);
    assert.deepEqual(
      (await readdir(siblingDirectory)).sort(),
      (await readdir(directory)).sort(),
    );
  });
});
