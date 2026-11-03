import assert from 'node:assert/strict';
import test from 'node:test';

import {
  CrystalNativeRuntimeService,
  NATIVE_RUNTIME_INVOKE_REJECTED,
  NATIVE_RUNTIME_INVOKE_RESOLVED,
  NativePointerCommandError,
  NativePointerPerformAndCleanupError,
  getNativePointerCleanupEvidence,
  parseNativeRuntimeInvokeEnvelope,
} from '../../../services/nativeRuntime/CrystalNativeRuntimeService.ts';
import {
  NATIVE_POINTER_PROTOCOL_VERSION,
  type NativePointerError,
  type NativePointerProgramRequest,
  type NativeReleaseSuccess,
} from '../../../services/nativeRuntime/pointerProtocol.ts';
import {
  NATIVE_RUNTIME_PROTOCOL_VERSION,
  type NativeRuntimeAckCommand,
  type NativeSessionStorageFaultCommand,
} from '../../../services/nativeRuntime/runtimeProtocol.ts';

type RegisteredCommand = (...args: never[]) => unknown;

interface InvokeCall {
  readonly command: string;
  readonly payload: unknown;
}

type InvokeOutcome =
  | { readonly kind: 'resolve'; readonly value: unknown }
  | { readonly kind: 'reject'; readonly reason: unknown };

const capabilities = {
  protocolVersion: NATIVE_POINTER_PROTOCOL_VERSION,
  platform: 'macos',
  supportedCoordinateSpaces: ['viewport-css-pixels', 'screen-points'],
  supportedDevices: [
    'pointer',
    'modifier-state',
    'physical-key',
    'scroll-wheel',
  ],
  scrollDeltaRange: [-2_147_483_647, 2_147_483_647],
};

const runtimeBase = {
  status: 'success',
  protocolVersion: NATIVE_RUNTIME_PROTOCOL_VERSION,
} as const;

function runtimeAck(command: NativeRuntimeAckCommand): unknown {
  return { ...runtimeBase, command };
}

function storageFaults(
  command: NativeSessionStorageFaultCommand,
  read: boolean,
  write: boolean,
): unknown {
  return { ...runtimeBase, command, read, write };
}

const request: NativePointerProgramRequest = {
  protocolVersion: NATIVE_POINTER_PROTOCOL_VERSION,
  coordinateSpace: 'viewport-css-pixels',
  programId: 'create-rectangle',
  ticks: [
    {
      durationMs: 0,
      actions: [{ type: 'pointerMove', x: 120, y: 80 }],
    },
    {
      durationMs: 0,
      actions: [{ type: 'pointerDown', button: 'primary' }],
    },
    {
      durationMs: 80,
      actions: [{ type: 'pointerMove', x: 220, y: 180 }],
    },
    {
      durationMs: 0,
      actions: [{ type: 'pointerUp', button: 'primary' }],
    },
  ],
};

function performSuccess(programId = request.programId): unknown {
  return {
    status: 'success',
    protocolVersion: NATIVE_POINTER_PROTOCOL_VERSION,
    command: 'perform',
    programId,
    executedEventCount: 4,
    elapsedDurationMs: 80,
    finalPointerState: {
      position: { x: 220, y: 180 },
      pressedButtons: [],
      pressedModifiers: [],
      pressedKeys: [],
    },
    nativeDispatchLog: [],
  };
}

function releaseSuccess(): NativeReleaseSuccess {
  return {
    status: 'success',
    protocolVersion: NATIVE_POINTER_PROTOCOL_VERSION,
    command: 'release_all',
    executedEventCount: 0,
    elapsedDurationMs: 0,
    finalPointerState: {
      position: null,
      pressedButtons: [],
      pressedModifiers: [],
      pressedKeys: [],
    },
  };
}

function nativeError(
  command: 'capabilities' | 'perform' | 'release_all',
  code:
    | 'version-mismatch'
    | 'unsupported-capability'
    | 'invalid-request'
    | 'viewport-out-of-bounds'
    | 'missing-webview'
    | 'native-dispatch-failed'
    | 'cleanup-failed',
  programId: string | null = null,
): NativePointerError {
  return {
    status: 'error',
    protocolVersion: NATIVE_POINTER_PROTOCOL_VERSION,
    command,
    code,
    message: `${command} failed`,
    programId,
    tickIndex: null,
    actionIndex: null,
    platformReason: null,
    executedEventCount: 0,
    elapsedDurationMs: 0,
    finalPointerState: {
      position: null,
      pressedButtons: [],
      pressedModifiers: [],
      pressedKeys: [],
    },
  };
}

class FakeBrowser {
  readonly invokeCalls: InvokeCall[] = [];
  readonly registeredNames: string[] = [];
  readonly executeScriptKinds: string[] = [];
  readonly tauri?: {
    readonly execute: (
      script:
        | string
        | ((
            tauri: {
              readonly core: {
                readonly invoke: (
                  command: string,
                  payload?: unknown,
                ) => Promise<unknown>;
              };
            },
            ...args: unknown[]
          ) => unknown),
      ...args: unknown[]
    ) => Promise<unknown>;
  };

  private readonly commands = new Map<string, RegisteredCommand>();
  private readonly outcomes: InvokeOutcome[] = [];
  private readonly outerExecuteFailure:
    | { readonly atCall: number; readonly reason: unknown }
    | undefined;
  private readonly stringifyCallbackRejections: boolean;
  private executeCallCount = 0;

  constructor(
    options: {
      readonly exposeTauriExecute?: boolean;
      readonly outerExecuteFailure?: {
        readonly atCall: number;
        readonly reason: unknown;
      };
      readonly stringifyCallbackRejections?: boolean;
    } = {},
  ) {
    this.outerExecuteFailure = options.outerExecuteFailure;
    this.stringifyCallbackRejections =
      options.stringifyCallbackRejections ?? true;
    if (options.exposeTauriExecute === false) return;
    this.tauri = {
      execute: async (script, ...args) => {
        this.executeCallCount += 1;
        this.executeScriptKinds.push(typeof script);
        if (this.outerExecuteFailure?.atCall === this.executeCallCount) {
          throw this.outerExecuteFailure.reason;
        }
        if (typeof script === 'string') {
          const command = args[0];
          if (typeof command !== 'string') {
            throw new Error('Fake string execute requires a command');
          }
          if (args.length === 2 && !command.startsWith('plugin:')) {
            const payload = args[1];
            this.invokeCalls.push({ command: `page:${command}`, payload });
            const outcome = this.outcomes.shift();
            if (outcome === undefined) {
              throw new Error(`No fake page outcome for ${command}`);
            }
            if (outcome.kind === 'reject') throw outcome.reason;
            return outcome.value;
          }
          const withPayload = args.length === 4;
          const payload = withPayload ? args[1] : undefined;
          const resolvedKind = args[withPayload ? 2 : 1];
          const rejectedKind = args[withPayload ? 3 : 2];
          this.invokeCalls.push({ command, payload });
          const outcome = this.outcomes.shift();
          if (outcome === undefined) {
            throw new Error(`No fake invoke outcome for ${command}`);
          }
          try {
            if (outcome.kind === 'reject') throw outcome.reason;
            return { kind: resolvedKind, value: await outcome.value };
          } catch (reason: unknown) {
            return { kind: rejectedKind, reason };
          }
        }
        try {
          return await script(
            {
              core: {
                invoke: async (command, payload) => {
                  this.invokeCalls.push({ command, payload });
                  const outcome = this.outcomes.shift();
                  if (outcome === undefined) {
                    throw new Error(`No fake invoke outcome for ${command}`);
                  }
                  if (outcome.kind === 'reject') throw outcome.reason;
                  return outcome.value;
                },
              },
            },
            ...args,
          );
        } catch (reason: unknown) {
          if (!this.stringifyCallbackRejections) throw reason;
          throw new Error(
            `Promise error: ${reason instanceof Error ? reason.message : String(reason)}`,
          );
        }
      },
    };
  }

  addCommand(name: string, command: RegisteredCommand): void {
    assert.equal(this.commands.has(name), false, `duplicate command ${name}`);
    this.commands.set(name, command);
    this.registeredNames.push(name);
  }

  resolve(value: unknown): void {
    this.outcomes.push({ kind: 'resolve', value });
  }

  reject(reason: unknown): void {
    this.outcomes.push({ kind: 'reject', reason });
  }

  async call(name: string, ...args: readonly unknown[]): Promise<unknown> {
    const command = this.commands.get(name);
    if (command === undefined) throw new Error(`Missing command ${name}`);
    const result: unknown = Reflect.apply(command, undefined, args);
    return await Promise.resolve(result);
  }

  async directInvoke(command: string, payload?: unknown): Promise<unknown> {
    const execute = this.tauri?.execute;
    if (execute === undefined) throw new Error('Missing fake Tauri execute');
    return await execute(({ core }) => core.invoke(command, payload));
  }
}

async function register(browser: FakeBrowser): Promise<void> {
  const service = new CrystalNativeRuntimeService();
  await service.before({}, [], browser);
}

const RUNTIME_COMMAND_NAMES = [
  'crystalGetNativeRuntimeIdentity',
  'crystalActivateMainWindow',
  'crystalReloadMainWebview',
  'crystalActivateAccessibleControl',
  'crystalCanvasPointerReceipt',
  'crystalSceneNodeLocalSize',
  'crystalObserveOnboardingState',
  'crystalLayerWindow',
  'crystalScrollAccessibleControlIntoView',
  'crystalReadAccessibleControlValue',
  'crystalGetSessionStorageItem',
  'crystalSetSessionStorageItem',
  'crystalRemoveSessionStorageItem',
  'crystalEnableSessionStorageFaults',
  'crystalRestoreSessionStorageFaults',
  'crystalSampleRendererPixel',
  'crystalBeginNativePointer',
  'crystalPerformNativePointer',
  'crystalReleaseNativePointer',
] as const;

test('before registers the exact typed native runtime without invoking Tauri', async () => {
  const browser = new FakeBrowser();

  await register(browser);

  assert.deepEqual(browser.registeredNames, RUNTIME_COMMAND_NAMES);
  assert.deepEqual(browser.invokeCalls, []);
});

test('layer window command validates data before eval and correlates the named tree', async () => {
  const browser = new FakeBrowser();
  await register(browser);
  const request = {
    treeName: 'Main layers',
    scrollTop: null,
    alignPosition: null,
  };
  const result = {
    kind: 'layer-window',
    treeName: 'Main layers',
    window: {
      scrollTop: 0,
      clientHeight: 120,
      scrollHeight: 120,
      nextScrollTop: null,
      rows: [],
    },
  };
  await assert.rejects(
    () => browser.call('crystalLayerWindow', { ...request, scrollTop: NaN }),
    /layer window protocol/,
  );
  assert.deepEqual(browser.invokeCalls, []);
  browser.resolve(result);
  assert.deepEqual(await browser.call('crystalLayerWindow', request), result);
  assert.deepEqual(browser.invokeCalls, [
    { command: 'page:layer-window', payload: request },
  ]);
  browser.resolve({ ...result, treeName: 'Side layers' });
  await assert.rejects(
    () => browser.call('crystalLayerWindow', request),
    /lost tree identity/,
  );
});

test('embedded service samples the native renderer instead of the transparent WebView', async () => {
  const browser = new FakeBrowser();
  browser.resolve([250, 251, 252, 255]);
  await register(browser);

  assert.deepEqual(await browser.call('crystalSampleRendererPixel', 20, 30), {
    r: 250,
    g: 251,
    b: 252,
    a: 255,
  });
  assert.deepEqual(browser.invokeCalls, [
    {
      command: 'sample_pixels',
      payload: { x: 20, y: 30, w: 1, h: 1 },
    },
  ]);
});

test('embedded service activates the packaged application once before registering input commands', async () => {
  const browser = new FakeBrowser();
  const activated: string[] = [];
  const service = new CrystalNativeRuntimeService(
    { applicationPath: '/tmp/crystal.app' },
    undefined,
    undefined,
    async (applicationPath) => {
      activated.push(applicationPath);
    },
  );

  await service.before({}, [], browser);

  assert.deepEqual(activated, ['/tmp/crystal.app']);
  assert.deepEqual(browser.registeredNames, RUNTIME_COMMAND_NAMES);
});

test('runtime commands validate, invoke, and parse one exact native boundary', async () => {
  const browser = new FakeBrowser();
  browser.resolve({
    ...runtimeBase,
    command: 'runtime_identity',
    bootId: 'boot-1',
  });
  browser.resolve({ kind: 'document-identity', id: 'document-1' });
  browser.resolve({ kind: 'reload-scheduled' });
  browser.resolve({ kind: 'document-identity', id: 'document-2' });
  browser.resolve({
    kind: 'accessible-control-activated',
    controlName: 'Prepare E2E scenario: empty',
  });
  browser.resolve({
    kind: 'accessible-control-scrolled',
    controlName: 'Effect 1 details',
  });
  browser.resolve({
    kind: 'accessible-control-value',
    controlName: 'Font family',
    value: 'Inter',
  });
  browser.resolve({
    kind: 'session-storage-value',
    key: 'sticky-text',
    value: 'raw',
  });
  browser.resolve({ kind: 'session-storage-mutated' });
  browser.resolve({ kind: 'session-storage-mutated' });
  browser.resolve({
    kind: 'session-storage-faults',
    read: true,
    write: false,
  });
  browser.resolve({
    kind: 'session-storage-faults',
    read: false,
    write: false,
  });
  await register(browser);

  assert.deepEqual(await browser.call('crystalGetNativeRuntimeIdentity'), {
    ...runtimeBase,
    command: 'runtime_identity',
    bootId: 'boot-1',
  });
  assert.deepEqual(await browser.call('crystalReloadMainWebview'), {
    ...runtimeBase,
    command: 'reload_main_webview',
  });
  assert.deepEqual(
    await browser.call('crystalActivateAccessibleControl', {
      controlName: 'Prepare E2E scenario: empty',
      textInput: null,
    }),
    runtimeAck('activate_accessible_control'),
  );
  assert.deepEqual(
    await browser.call('crystalScrollAccessibleControlIntoView', {
      controlName: 'Effect 1 details',
      x: 1065,
      y: 950,
    }),
    runtimeAck('scroll_accessible_control_into_view'),
  );
  assert.deepEqual(
    await browser.call('crystalReadAccessibleControlValue', 'Font family'),
    {
      ...runtimeBase,
      command: 'read_accessible_control_value',
      controlName: 'Font family',
      value: 'Inter',
    },
  );
  assert.deepEqual(
    await browser.call('crystalGetSessionStorageItem', 'sticky-text'),
    {
      ...runtimeBase,
      command: 'get_session_storage_item',
      key: 'sticky-text',
      value: 'raw',
    },
  );
  assert.deepEqual(
    await browser.call('crystalSetSessionStorageItem', 'sticky-text', 'raw'),
    runtimeAck('set_session_storage_item'),
  );
  assert.deepEqual(
    await browser.call('crystalRemoveSessionStorageItem', 'sticky-text'),
    runtimeAck('remove_session_storage_item'),
  );
  assert.deepEqual(
    await browser.call('crystalEnableSessionStorageFaults', {
      read: true,
      write: false,
    }),
    storageFaults('enable_session_storage_faults', true, false),
  );
  assert.deepEqual(await browser.call('crystalRestoreSessionStorageFaults'), {
    ...runtimeBase,
    command: 'restore_session_storage_faults',
    read: false,
    write: false,
  });

  assert.deepEqual(browser.invokeCalls, [
    {
      command: 'plugin:crystal-e2e-runtime|runtime_identity',
      payload: undefined,
    },
    {
      command: 'page:document-identity',
      payload: {},
    },
    {
      command: 'page:reload-main-webview',
      payload: {},
    },
    {
      command: 'page:document-identity',
      payload: {},
    },
    {
      command: 'page:activate-accessible-control',
      payload: {
        controlName: 'Prepare E2E scenario: empty',
        textInput: null,
      },
    },
    {
      command: 'page:scroll-accessible-control-into-view',
      payload: { controlName: 'Effect 1 details', x: 1065, y: 950 },
    },
    {
      command: 'page:read-accessible-control-value',
      payload: { controlName: 'Font family' },
    },
    {
      command: 'page:get-session-storage-item',
      payload: { key: 'sticky-text' },
    },
    {
      command: 'page:set-session-storage-item',
      payload: { key: 'sticky-text', value: 'raw' },
    },
    {
      command: 'page:remove-session-storage-item',
      payload: { key: 'sticky-text' },
    },
    {
      command: 'page:enable-session-storage-faults',
      payload: { read: true, write: false },
    },
    {
      command: 'page:restore-session-storage-faults',
      payload: {},
    },
  ]);
});

test('invalid runtime storage input fails before native invocation', async () => {
  const browser = new FakeBrowser();
  await register(browser);

  await assert.rejects(
    browser.call('crystalSetSessionStorageItem', '', 'raw'),
    /native runtime protocol/i,
  );
  await assert.rejects(
    browser.call('crystalEnableSessionStorageFaults', {
      read: true,
      write: 'no',
    }),
    /native runtime protocol/i,
  );
  assert.deepEqual(browser.invokeCalls, []);
});

test('embedded invokes use the official string execute path that reads window.__TAURI__', async () => {
  const browser = new FakeBrowser();
  browser.resolve(capabilities);
  browser.resolve(releaseSuccess());
  await register(browser);

  await browser.call('crystalReleaseNativePointer');

  assert.deepEqual(browser.executeScriptKinds, ['string', 'string']);
});

test('the official-style execute wrapper loses a directly rejected structured value', async () => {
  const browser = new FakeBrowser();
  browser.reject(nativeError('capabilities', 'version-mismatch'));

  await assert.rejects(
    browser.directInvoke('plugin:crystal-e2e-runtime|capabilities'),
    (error: unknown) =>
      error instanceof Error &&
      error.message === 'Promise error: [object Object]',
  );
});

test('invoke envelopes use stable tags and reject every inexact boundary shape', () => {
  const value = { protocolVersion: 1 };
  const reason = { status: 'error' };

  assert.deepEqual(
    parseNativeRuntimeInvokeEnvelope({
      kind: NATIVE_RUNTIME_INVOKE_RESOLVED,
      value,
    }),
    { kind: NATIVE_RUNTIME_INVOKE_RESOLVED, value },
  );
  assert.deepEqual(
    parseNativeRuntimeInvokeEnvelope({
      kind: NATIVE_RUNTIME_INVOKE_REJECTED,
      reason,
    }),
    { kind: NATIVE_RUNTIME_INVOKE_REJECTED, reason },
  );

  for (const candidate of [
    null,
    [],
    {},
    { kind: 'resolved', value },
    { kind: NATIVE_RUNTIME_INVOKE_RESOLVED },
    { kind: NATIVE_RUNTIME_INVOKE_REJECTED },
    { kind: NATIVE_RUNTIME_INVOKE_RESOLVED, value, extra: true },
    {
      kind: NATIVE_RUNTIME_INVOKE_REJECTED,
      reason,
      value,
    },
  ]) {
    assert.throws(
      () => parseNativeRuntimeInvokeEnvelope(candidate),
      /Invalid native runtime invoke envelope/,
    );
  }
});

test('the first custom command negotiates capabilities once and later commands reuse it', async () => {
  const browser = new FakeBrowser();
  browser.resolve(capabilities);
  browser.resolve(performSuccess());
  browser.resolve(releaseSuccess());
  browser.resolve(releaseSuccess());
  await register(browser);

  assert.deepEqual(
    await browser.call('crystalPerformNativePointer', request),
    performSuccess(),
  );
  assert.deepEqual(
    await browser.call('crystalReleaseNativePointer'),
    releaseSuccess(),
  );
  assert.deepEqual(
    browser.invokeCalls.map(({ command }) => command),
    [
      'plugin:crystal-e2e-runtime|capabilities',
      'plugin:crystal-e2e-runtime|perform',
      'plugin:crystal-e2e-runtime|release_all',
      'plugin:crystal-e2e-runtime|release_all',
    ],
  );
  assert.deepEqual(browser.invokeCalls[1]?.payload, { request });
});

test('concurrent first calls share one capability handshake', async () => {
  const browser = new FakeBrowser();
  let resolveCapabilities: ((value: unknown) => void) | undefined;
  browser.resolve(
    new Promise<unknown>((resolve) => {
      resolveCapabilities = resolve;
    }),
  );
  browser.resolve(releaseSuccess());
  browser.resolve(releaseSuccess());
  await register(browser);

  const first = browser.call('crystalReleaseNativePointer');
  const second = browser.call('crystalReleaseNativePointer');
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });

  assert.deepEqual(
    browser.invokeCalls.map(({ command }) => command),
    ['plugin:crystal-e2e-runtime|capabilities'],
  );
  assert.notEqual(resolveCapabilities, undefined);
  const completeHandshake = resolveCapabilities;
  if (completeHandshake === undefined) {
    throw new Error('Missing capability handshake resolver');
  }
  completeHandshake(capabilities);
  await Promise.all([first, second]);
  assert.equal(
    browser.invokeCalls.filter(
      ({ command }) => command === 'plugin:crystal-e2e-runtime|capabilities',
    ).length,
    1,
  );
});

test('a failed capability handshake is shared, then a later call retries it', async () => {
  const browser = new FakeBrowser();
  const failure = nativeError('capabilities', 'version-mismatch');
  browser.reject(failure);
  browser.resolve(capabilities);
  browser.resolve(releaseSuccess());
  await register(browser);

  await assert.rejects(
    browser.call('crystalReleaseNativePointer'),
    (error: unknown) => {
      assert.ok(error instanceof NativePointerCommandError);
      assert.deepEqual(error.detail, failure);
      return true;
    },
  );
  assert.deepEqual(
    await browser.call('crystalReleaseNativePointer'),
    releaseSuccess(),
  );
  assert.equal(
    browser.invokeCalls.filter(
      ({ command }) => command === 'plugin:crystal-e2e-runtime|capabilities',
    ).length,
    2,
  );
});

test('concurrent callers observe one failed handshake and the same parsed failure', async () => {
  const browser = new FakeBrowser();
  let rejectCapabilities: ((reason: unknown) => void) | undefined;
  browser.resolve(
    new Promise<unknown>((_resolve, reject) => {
      rejectCapabilities = reject;
    }),
  );
  await register(browser);

  const first = browser.call('crystalReleaseNativePointer');
  const second = browser.call('crystalReleaseNativePointer');
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
  const failHandshake = rejectCapabilities;
  if (failHandshake === undefined) {
    throw new Error('Missing rejected capability handshake resolver');
  }
  failHandshake(nativeError('capabilities', 'version-mismatch'));

  const settled = await Promise.allSettled([first, second]);
  assert.equal(settled[0]?.status, 'rejected');
  assert.equal(settled[1]?.status, 'rejected');
  if (settled[0]?.status !== 'rejected' || settled[1]?.status !== 'rejected') {
    throw new Error('Expected both capability consumers to reject');
  }
  assert.equal(settled[0].reason, settled[1].reason);
  assert.ok(settled[0].reason instanceof NativePointerCommandError);
  assert.equal(
    browser.invokeCalls.filter(
      ({ command }) => command === 'plugin:crystal-e2e-runtime|capabilities',
    ).length,
    1,
  );
});

test('protocol-version mismatch rejects before perform and cleanup start', async () => {
  const browser = new FakeBrowser();
  browser.resolve({ ...capabilities, protocolVersion: 4 });
  await register(browser);

  await assert.rejects(
    browser.call('crystalPerformNativePointer', request),
    /expected protocol version 5/,
  );
  assert.deepEqual(
    browser.invokeCalls.map(({ command }) => command),
    ['plugin:crystal-e2e-runtime|capabilities'],
  );
});

test('a successful perform is always followed by one release_all', async () => {
  const browser = new FakeBrowser();
  browser.resolve(capabilities);
  browser.resolve(performSuccess());
  browser.resolve(releaseSuccess());
  await register(browser);

  assert.deepEqual(
    await browser.call('crystalPerformNativePointer', request),
    performSuccess(),
  );
  assert.deepEqual(
    browser.invokeCalls.map(({ command }) => command),
    [
      'plugin:crystal-e2e-runtime|capabilities',
      'plugin:crystal-e2e-runtime|perform',
      'plugin:crystal-e2e-runtime|release_all',
    ],
  );
});

test('a failed perform remains primary and is followed by one release_all', async () => {
  const browser = new FakeBrowser();
  const failure = new Error('native invoke disconnected');
  browser.resolve(capabilities);
  browser.reject(failure);
  browser.resolve(releaseSuccess());
  await register(browser);

  await assert.rejects(
    browser.call('crystalPerformNativePointer', request),
    (error: unknown) => error === failure,
  );
  assert.deepEqual(
    browser.invokeCalls.map(({ command }) => command),
    [
      'plugin:crystal-e2e-runtime|capabilities',
      'plugin:crystal-e2e-runtime|perform',
      'plugin:crystal-e2e-runtime|release_all',
    ],
  );
});

test('a matching native structured perform failure is parsed before cleanup', async () => {
  const browser = new FakeBrowser();
  const failure = nativeError(
    'perform',
    'native-dispatch-failed',
    request.programId,
  );
  browser.resolve(capabilities);
  browser.reject(failure);
  browser.resolve(releaseSuccess());
  await register(browser);

  await assert.rejects(
    browser.call('crystalPerformNativePointer', request),
    (error: unknown) => {
      assert.ok(error instanceof NativePointerCommandError);
      assert.deepEqual(error.detail, failure);
      return true;
    },
  );
  assert.equal(
    browser.invokeCalls.at(-1)?.command,
    'plugin:crystal-e2e-runtime|release_all',
  );
});

test('cleanup-only failure is surfaced', async () => {
  const browser = new FakeBrowser();
  const cleanupFailure = nativeError('release_all', 'cleanup-failed');
  browser.resolve(capabilities);
  browser.resolve(performSuccess());
  browser.reject(cleanupFailure);
  await register(browser);

  await assert.rejects(
    browser.call('crystalPerformNativePointer', request),
    (error: unknown) => {
      assert.ok(error instanceof NativePointerCommandError);
      assert.deepEqual(error.detail, cleanupFailure);
      return true;
    },
  );
});

test('an outer execute failure remains primary and still triggers cleanup after perform starts', async () => {
  const bridgeFailure = new Error('Tauri execute bridge failed');
  const browser = new FakeBrowser({
    outerExecuteFailure: { atCall: 2, reason: bridgeFailure },
  });
  browser.resolve(capabilities);
  browser.resolve(releaseSuccess());
  await register(browser);

  await assert.rejects(
    browser.call('crystalPerformNativePointer', request),
    (error: unknown) => error === bridgeFailure,
  );
  assert.deepEqual(
    browser.invokeCalls.map(({ command }) => command),
    [
      'plugin:crystal-e2e-runtime|capabilities',
      'plugin:crystal-e2e-runtime|release_all',
    ],
  );
});

test('dual failure preserves a hostile perform Error and exposes separate cleanup evidence', async () => {
  const browser = new FakeBrowser();
  const performFailure = Object.preventExtensions(
    new Error('perform failed', { cause: 'existing cause' }),
  );
  const cleanupFailure = nativeError('release_all', 'cleanup-failed');
  browser.resolve(capabilities);
  browser.reject(performFailure);
  browser.reject(cleanupFailure);
  await register(browser);

  await assert.rejects(
    browser.call('crystalPerformNativePointer', request),
    (error: unknown) => {
      assert.equal(error, performFailure);
      assert.equal(performFailure.cause, 'existing cause');
      const evidence = getNativePointerCleanupEvidence(error);
      assert.equal(evidence?.performFailure, performFailure);
      assert.ok(evidence?.cleanupFailure instanceof NativePointerCommandError);
      return true;
    },
  );
});

test('reusing a primary Error cannot leak cleanup evidence into a later attempt', async () => {
  const browser = new FakeBrowser();
  const reusedFailure = new Error('reused perform failure');
  browser.resolve(capabilities);
  browser.reject(reusedFailure);
  browser.reject('first cleanup');
  browser.reject(reusedFailure);
  browser.resolve(releaseSuccess());
  await register(browser);

  await assert.rejects(
    browser.call('crystalPerformNativePointer', request),
    (error: unknown) => {
      assert.equal(error, reusedFailure);
      assert.deepEqual(getNativePointerCleanupEvidence(error), {
        performFailure: reusedFailure,
        cleanupFailure: 'first cleanup',
      });
      return true;
    },
  );
  await assert.rejects(
    browser.call('crystalPerformNativePointer', request),
    (error: unknown) => error === reusedFailure,
  );
  assert.equal(getNativePointerCleanupEvidence(reusedFailure), undefined);
});

test('dual primitive failure uses a typed wrapper with both original values', async () => {
  const browser = new FakeBrowser();
  browser.resolve(capabilities);
  browser.reject('perform primitive');
  browser.reject('cleanup primitive');
  await register(browser);

  await assert.rejects(
    browser.call('crystalPerformNativePointer', request),
    (error: unknown) => {
      assert.ok(error instanceof NativePointerPerformAndCleanupError);
      assert.equal(error.performFailure, 'perform primitive');
      assert.equal(error.cleanupFailure, 'cleanup primitive');
      return true;
    },
  );
});

test('invalid request rejection happens before handshake and cleanup', async () => {
  const browser = new FakeBrowser();
  await register(browser);

  await assert.rejects(
    browser.call('crystalPerformNativePointer', {
      ...request,
      protocolVersion: 2,
    }),
    /Invalid native pointer protocol value/,
  );
  assert.deepEqual(browser.invokeCalls, []);
});

test('perform success must correlate its programId with the validated request', async () => {
  const browser = new FakeBrowser();
  browser.resolve(capabilities);
  browser.resolve(performSuccess('different-program'));
  browser.resolve(releaseSuccess());
  await register(browser);

  await assert.rejects(
    browser.call('crystalPerformNativePointer', request),
    /perform\.programId.*create-rectangle.*different-program/,
  );
  assert.equal(
    browser.invokeCalls.at(-1)?.command,
    'plugin:crystal-e2e-runtime|release_all',
  );
});

test('resolved and rejected native structured errors are parsed and command-correlated', async () => {
  const resolvedBrowser = new FakeBrowser();
  resolvedBrowser.resolve(capabilities);
  resolvedBrowser.resolve(
    nativeError('release_all', 'native-dispatch-failed', request.programId),
  );
  resolvedBrowser.resolve(releaseSuccess());
  await register(resolvedBrowser);

  await assert.rejects(
    resolvedBrowser.call('crystalPerformNativePointer', request),
    /expected native command perform/,
  );

  const rejectedBrowser = new FakeBrowser();
  rejectedBrowser.reject(
    nativeError('release_all', 'version-mismatch', request.programId),
  );
  await register(rejectedBrowser);
  await assert.rejects(
    rejectedBrowser.call('crystalReleaseNativePointer'),
    /expected native command capabilities/,
  );
});

test('malformed resolved and rejected boundary values never pass through unchecked', async () => {
  const resolvedBrowser = new FakeBrowser();
  resolvedBrowser.resolve({ protocolVersion: 1 });
  await register(resolvedBrowser);
  await assert.rejects(
    resolvedBrowser.call('crystalReleaseNativePointer'),
    /Invalid native pointer protocol value/,
  );

  const rejectedBrowser = new FakeBrowser();
  rejectedBrowser.reject({ status: 'error', command: 'capabilities' });
  await register(rejectedBrowser);
  await assert.rejects(
    rejectedBrowser.call('crystalReleaseNativePointer'),
    /Invalid native pointer protocol value/,
  );
});

test('explicit release is idempotent and validates a fully cleared response', async () => {
  const browser = new FakeBrowser();
  browser.resolve(capabilities);
  browser.resolve(releaseSuccess());
  browser.resolve(releaseSuccess());
  await register(browser);

  assert.deepEqual(
    await browser.call('crystalReleaseNativePointer'),
    releaseSuccess(),
  );
  assert.deepEqual(
    await browser.call('crystalReleaseNativePointer'),
    releaseSuccess(),
  );

  const invalidBrowser = new FakeBrowser();
  invalidBrowser.resolve(capabilities);
  invalidBrowser.resolve({
    ...releaseSuccess(),
    finalPointerState: {
      position: { x: 1, y: 1 },
      pressedButtons: [],
      pressedModifiers: [],
      pressedKeys: [],
    },
  });
  await register(invalidBrowser);
  await assert.rejects(
    invalidBrowser.call('crystalReleaseNativePointer'),
    /expected cleared position, pressed buttons, pressed modifiers, and pressed keys/,
  );
});

test('unavailable tauri.execute rejects before a handshake or cleanup attempt', async () => {
  const browser = new FakeBrowser({ exposeTauriExecute: false });
  await register(browser);

  await assert.rejects(
    browser.call('crystalPerformNativePointer', request),
    /browser\.tauri\.execute is unavailable/,
  );
  assert.deepEqual(browser.invokeCalls, []);
});

test('native activation awaits the exact window before a control can observe layout', async () => {
  const browser = new FakeBrowser();
  let acknowledge!: (value: null) => void;
  const activation = new Promise<null>((resolve) => {
    acknowledge = resolve;
  });
  browser.resolve(activation);
  await register(browser);
  let completed = false;
  const pending = browser.call('crystalActivateMainWindow').then(() => {
    completed = true;
  });
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
  assert.equal(
    completed,
    false,
    'layout must wait for native activation acknowledgement',
  );
  acknowledge(null);
  await pending;
  assert.equal(completed, true);
  assert.deepEqual(browser.invokeCalls, [
    {
      command: 'plugin:crystal-e2e-runtime|activate_main_window',
      payload: undefined,
    },
  ]);
});

test('scene local size command validates and correlates only public named UI reads', async () => {
  const browser = new FakeBrowser();
  await register(browser);
  const request = { nodeName: 'Text' };
  const result = {
    kind: 'scene-node-local-size',
    nodeName: 'Text',
    size: { width: 0, height: 19 },
  };
  await assert.rejects(
    () => browser.call('crystalSceneNodeLocalSize', { nodeName: '' }),
    /accessible node name/,
  );
  assert.deepEqual(browser.invokeCalls, []);
  browser.resolve(result);
  assert.deepEqual(
    await browser.call('crystalSceneNodeLocalSize', request),
    result,
  );
  assert.deepEqual(browser.invokeCalls, [
    { command: 'page:scene-node-local-size', payload: request },
  ]);
  browser.resolve({ ...result, nodeName: 'Other' });
  await assert.rejects(
    () => browser.call('crystalSceneNodeLocalSize', request),
    /lost node identity/,
  );
});

test('onboarding command uses the scoped public-state observer and rejects inconsistent readiness', async () => {
  const browser = new FakeBrowser();
  await register(browser);
  const result = {
    kind: 'onboarding-state',
    dashboard: false,
    question: 'Question 1: Your role',
    skipReady: true,
    skipNeedsScroll: false,
  };
  browser.resolve(result);
  assert.deepEqual(await browser.call('crystalObserveOnboardingState'), result);
  assert.deepEqual(browser.invokeCalls, [
    { command: 'page:onboarding-state', payload: {} },
  ]);
  browser.resolve({ ...result, dashboard: true });
  await assert.rejects(
    () => browser.call('crystalObserveOnboardingState'),
    /Invalid onboarding observation/,
  );
});
