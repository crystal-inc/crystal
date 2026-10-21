import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  clearActionTrace,
  readActionTrace,
} from '../../../../harness/core/input/actionTrace.ts';
import {
  createInputProgramTransport,
  beginInputProgram,
  performInputProgram,
} from '../../../../harness/core/input/transport/transport.ts';
import {
  InputPerformAndReleaseError,
  createInputReleaseFailureAttempt,
  performAndReleaseInputActions,
  type InputProgramTransport,
} from '../../../../harness/core/input/transport/lifecycle.ts';
import {
  createInputProgram,
  inputTick,
  keyDown,
  keyUp,
  pointerDown,
  pointerMove,
  pointerUp,
  viewportPoint,
  waitTick,
  wheelScroll,
  type InputProgram,
} from '../../../../harness/core/input/program.ts';
import {
  beginDragGesture,
  clickGesture,
  doubleClickGesture,
  dragAndCancelGesture,
  dragGesture,
  dragThroughGesture,
  longPressGesture,
  movePointerGesture,
  rightClickGesture,
  wheelGesture,
} from '../../../../harness/core/input/gesture.ts';
import {
  encodeW3cHeldInputProgram,
  encodeW3cInputProgram,
} from '../../../../harness/core/input/encoding/w3c.ts';
import {
  encodeNativeHeldPointerProgram,
  encodeNativePointerProgram,
} from '../../../../harness/core/input/encoding/nativePointer.ts';
import { DOUBLE_CLICK_PAUSE_MS } from '../../../../harness/core/input/motionProfile.ts';
import {
  createMac2InputTransport,
  UnsupportedMac2MixedInputError,
} from '../../../../harness/core/input/transport/mac2.ts';
import { createMacosEmbeddedInputTransport } from '../../../../harness/core/input/transport/macosEmbedded.ts';
import { createMacosInputTransport } from '../../../../harness/core/input/transport/macos.ts';
import {
  CapabilityUnavailableError,
  IOS_TARGET,
  MACOS_TARGET,
  WEB_TARGET,
  type E2ETarget,
} from '../../../../harness/core/runtime/target.ts';
import {
  IOS_APPIUM_PROFILE,
  MACOS_EMBEDDED_PROFILE,
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
} from '../../../../harness/core/runtime/automationProfile.ts';
import { createWebInputTransport } from '../../../../harness/core/input/transport/web.ts';
import { CrystalNativeRuntimeService } from '../../../../services/nativeRuntime/CrystalNativeRuntimeService.ts';
import {
  NATIVE_POINTER_PROTOCOL_VERSION,
  type NativePerformSuccess,
} from '../../../../services/nativeRuntime/pointerProtocol.ts';

type NativeRegisteredCommand = (...args: never[]) => unknown;

class NativeDualFailureServiceBrowser {
  readonly invokeCalls: string[] = [];
  readonly tauri: {
    readonly execute: (
      script: string,
      ...args: readonly unknown[]
    ) => Promise<unknown>;
  };

  private readonly commands = new Map<string, NativeRegisteredCommand>();

  constructor(
    private readonly performFailure: Error,
    private readonly cleanupFailure: Error,
  ) {
    this.tauri = {
      execute: async (_script, ...args) => {
        const command = args[0];
        if (typeof command !== 'string') {
          throw new Error('Native pointer test execute requires a command');
        }
        const withPayload = args.length === 4;
        const resolvedKind = args[withPayload ? 2 : 1];
        const rejectedKind = args[withPayload ? 3 : 2];
        this.invokeCalls.push(command);
        try {
          if (command.endsWith('|capabilities')) {
            return {
              kind: resolvedKind,
              value: {
                protocolVersion: NATIVE_POINTER_PROTOCOL_VERSION,
                platform: 'macos',
                supportedCoordinateSpaces: [
                  'viewport-css-pixels',
                  'screen-points',
                ],
                supportedDevices: [
                  'pointer',
                  'modifier-state',
                  'physical-key',
                  'scroll-wheel',
                ],
                scrollDeltaRange: [-2_147_483_647, 2_147_483_647],
              },
            };
          }
          if (command.endsWith('|perform')) throw this.performFailure;
          if (command.endsWith('|release_all')) throw this.cleanupFailure;
          throw new Error(`Unexpected native pointer command ${command}`);
        } catch (reason: unknown) {
          return { kind: rejectedKind, reason };
        }
      },
    };
  }

  addCommand(name: string, command: NativeRegisteredCommand): void {
    this.commands.set(name, command);
  }

  async perform(request: unknown): Promise<unknown> {
    const command = this.commands.get('crystalPerformNativePointer');
    if (command === undefined) {
      throw new Error('Missing crystalPerformNativePointer command');
    }
    return await Promise.resolve(Reflect.apply(command, undefined, [request]));
  }
}

function browserDriver(driver: object): WebdriverIO.Browser {
  if (!('$$' in driver))
    Object.defineProperty(driver, '$$', { value: async () => [] });
  return driver as unknown as WebdriverIO.Browser;
}

function allSourceProgram(): InputProgram {
  return createInputProgram('all-sources', [
    inputTick(
      [
        keyDown('Shift'),
        pointerMove(viewportPoint(10, 20)),
        wheelScroll(viewportPoint(30, 40), 5, -8),
      ],
      120,
    ),
    inputTick([keyUp('Shift')]),
  ]);
}

function inaccessibleDriver(): {
  readonly driver: WebdriverIO.Browser;
  readonly accesses: string[];
} {
  const accesses: string[] = [];
  return {
    accesses,
    driver: browserDriver(
      new Proxy(
        {},
        {
          get(_target, property) {
            accesses.push(String(property));
            throw new Error(`Driver accessed through ${String(property)}`);
          },
        },
      ),
    ),
  };
}

test('last-mile transports depend on a neutral lifecycle leaf, not the resolver', () => {
  const resolver = readFileSync(
    new URL(
      '../../../../harness/core/input/transport/transport.ts',
      import.meta.url,
    ),
    'utf8',
  );
  for (const file of ['web.ts', 'macos.ts', 'mac2.ts', 'macosEmbedded.ts']) {
    const source = readFileSync(
      new URL(
        `../../../../harness/core/input/transport/${file}`,
        import.meta.url,
      ),
      'utf8',
    );
    assert.doesNotMatch(source, /from\s+["']\.\/transport\.ts["']/);
    assert.match(source, /from\s+["']\.\/lifecycle\.ts["']/);
  }
  assert.match(resolver, /from\s+["']\.\/lifecycle\.ts["']/);
  assert.doesNotMatch(
    resolver,
    /export\s+(?:const|type)\s+(?:PROGRAM_TRANSPORTS|InputProgramTransportFactory)/,
  );
});

test('resolves every web program capability once and selects one transport', async () => {
  const checks: string[] = [];
  const supports = new Proxy(WEB_TARGET.supports, {
    get(target, property, receiver) {
      if (property === 'includes') {
        return (capability: (typeof WEB_TARGET.supports)[number]) => {
          checks.push(capability);
          return WEB_TARGET.supports.includes(capability);
        };
      }
      return Reflect.get(target, property, receiver);
    },
  });
  const target = { ...WEB_TARGET, supports };
  const program = allSourceProgram();
  const calls: unknown[] = [];
  const driver = browserDriver({
    isBidi: true,
    async browsingContextGetTree() {
      return { contexts: [{ context: 'top' }] };
    },
    async inputPerformActions(parameters: unknown) {
      calls.push(parameters);
    },
    async inputReleaseActions(parameters: unknown) {
      calls.push(parameters);
    },
  });

  const transport = createInputProgramTransport(
    target,
    WEB_CHROMIUM_PROFILE,
    program,
    driver,
  );

  assert.equal(transport.key, 'web-bidi');
  assert.deepEqual(checks, ['pointer', 'keyboard', 'scrollWheel']);
  await transport.perform(program);
  assert.equal(calls.length, 2);
});

test('Mac2 routes a Shift click through the versioned native modifier transport', async () => {
  const program = clickGesture(viewportPoint(10, 20), {
    whileHolding: ['Shift'],
  });
  const calls: unknown[] = [];
  const transport = createInputProgramTransport(
    MACOS_TARGET,
    MACOS_MAC2_PROFILE,
    program,
    browserDriver({
      async crystalPerformNativePointer(request: unknown) {
        calls.push(request);
        return {
          status: 'success',
          protocolVersion: NATIVE_POINTER_PROTOCOL_VERSION,
          command: 'perform',
          programId: program.id,
          executedEventCount: 3,
          elapsedDurationMs: 0,
          finalPointerState: {
            position: { x: 10, y: 20 },
            pressedButtons: [],
            pressedModifiers: [],
          },
          nativeDispatchLog: [],
        } as const;
      },
    }),
  );

  assert.equal(transport.key, 'macos-native-pointer');
  await transport.perform(program);
  assert.deepEqual(calls, [
    encodeNativePointerProgram(program, 'screen-points'),
  ]);
});

test('Mac2 maps every XCTest modifier flag and combines them with bitwise OR', async () => {
  const cases = [
    { modifiers: ['Alt'], flags: 8 },
    { modifiers: ['Control'], flags: 4 },
    { modifiers: ['Meta'], flags: 16 },
    {
      modifiers: ['Shift', 'Control', 'Alt', 'Meta'],
      flags: 30,
    },
  ] as const;

  for (const { modifiers, flags } of cases) {
    const calls: unknown[] = [];
    const program = clickGesture(viewportPoint(30, 40), {
      whileHolding: modifiers,
    });
    const transport = createMac2InputTransport(
      browserDriver({
        async execute(command: string, parameters: unknown) {
          calls.push([command, parameters]);
        },
      }),
    );

    await transport.perform(program);
    assert.deepEqual(calls, [
      ['macos: click', { x: 30, y: 40, keyModifierFlags: flags }],
    ]);
  }
});

test('Mac2 routes a modifier wheel through one atomic scroll extension', async () => {
  const program = wheelGesture(viewportPoint(30, 40), {
    deltaX: 5,
    deltaY: -8,
    whileHolding: ['Meta'],
  });
  const calls: unknown[] = [];
  const transport = createMac2InputTransport(
    browserDriver({
      async execute(command: string, parameters: unknown) {
        calls.push(['execute', command, parameters]);
      },
      async performActions() {
        calls.push(['perform']);
      },
      async releaseActions() {
        calls.push(['release']);
      },
    }),
  );

  await transport.perform(program);
  assert.deepEqual(calls, [
    [
      'execute',
      'macos: scroll',
      {
        x: 30,
        y: 40,
        deltaX: 5,
        deltaY: -8,
        keyModifierFlags: 16,
      },
    ],
  ]);
});

test('Mac2 routes a simple modifier drag through clickAndDrag with an explicit XCTest hold duration', async () => {
  const program = dragGesture(viewportPoint(10, 20), viewportPoint(80, 90), {
    whileHolding: ['Shift', 'Alt'],
  });
  const calls: unknown[] = [];
  const transport = createMac2InputTransport(
    browserDriver({
      async execute(command: string, parameters: unknown) {
        calls.push([command, parameters]);
      },
    }),
  );

  await transport.perform(program);
  assert.deepEqual(calls, [
    [
      'macos: clickAndDrag',
      {
        startX: 10,
        startY: 20,
        endX: 80,
        endY: 90,
        duration: 0.1,
        keyModifierFlags: 10,
      },
    ],
  ]);
});

test('Mac2 structurally maps modifier hover, right-click, and double-click extensions', async () => {
  const cases = [
    {
      program: movePointerGesture(viewportPoint(10, 20), {
        whileHolding: ['Shift'],
      }),
      command: 'macos: hover',
      parameters: { x: 10, y: 20, keyModifierFlags: 2 },
    },
    {
      program: rightClickGesture(viewportPoint(30, 40), {
        whileHolding: ['Control'],
      }),
      command: 'macos: rightClick',
      parameters: { x: 30, y: 40, keyModifierFlags: 4 },
    },
    {
      program: doubleClickGesture(viewportPoint(50, 60), {
        whileHolding: ['Alt'],
      }),
      command: 'macos: doubleClick',
      parameters: { x: 50, y: 60, keyModifierFlags: 8 },
    },
  ] as const;

  for (const { program, command, parameters } of cases) {
    const calls: unknown[] = [];
    const transport = createMac2InputTransport(
      browserDriver({
        async execute(receivedCommand: string, receivedParameters: unknown) {
          calls.push([receivedCommand, receivedParameters]);
        },
      }),
    );

    await transport.perform(program);
    assert.deepEqual(calls, [[command, parameters]]);
  }
});

test('Mac2 rejects a double-click-shaped modifier program whose pause is not canonical', async () => {
  const canonical = doubleClickGesture(viewportPoint(50, 60), {
    whileHolding: ['Alt'],
  });
  const program = createInputProgram(
    'non-canonical-double-click',
    canonical.ticks.map((tick) =>
      tick.durationMs === DOUBLE_CLICK_PAUSE_MS
        ? { ...tick, durationMs: DOUBLE_CLICK_PAUSE_MS + 1 }
        : tick,
    ),
  );
  const recording = inaccessibleDriver();

  await assert.rejects(
    createMac2InputTransport(recording.driver).perform(program),
    UnsupportedMac2MixedInputError,
  );
  assert.deepEqual(recording.accesses, []);
});

test('Mac2 routes an unmodified wheel through one atomic scroll extension without modifier flags', async () => {
  const program = wheelGesture(viewportPoint(30, 40), {
    deltaX: -3,
    deltaY: 12,
  });
  const calls: unknown[] = [];
  const transport = createMac2InputTransport(
    browserDriver({
      async execute(command: string, parameters: unknown) {
        calls.push([command, parameters]);
      },
    }),
  );

  await transport.perform(program);
  assert.deepEqual(calls, [
    ['macos: scroll', { x: 30, y: 40, deltaX: -3, deltaY: 12 }],
  ]);
});

test('Mac2 rejects modifier long-press, modifier multi-segment drag, and pointer-wheel mixtures before driver access', async () => {
  const programs = [
    longPressGesture(viewportPoint(10, 20), {
      whileHolding: ['Shift'],
    }),
    dragThroughGesture(
      [viewportPoint(10, 20), viewportPoint(30, 40), viewportPoint(50, 60)],
      { whileHolding: ['Control'] },
    ),
    createInputProgram('custom-pointer-wheel', [
      inputTick([
        pointerMove(viewportPoint(10, 20)),
        wheelScroll(viewportPoint(10, 20), 0, 20),
      ]),
    ]),
  ];
  const recording = inaccessibleDriver();
  const transport = createMac2InputTransport(recording.driver);

  for (const program of programs) {
    await assert.rejects(
      transport.perform(program),
      UnsupportedMac2MixedInputError,
    );
  }
  assert.deepEqual(recording.accesses, []);
});

test('selects native pointer transport for an embedded pointer-only program', () => {
  const program = createInputProgram('embedded-pointer', [
    inputTick([pointerMove(viewportPoint(10, 20))]),
  ]);
  const recording = inaccessibleDriver();

  const transport = createInputProgramTransport(
    MACOS_TARGET,
    MACOS_EMBEDDED_PROFILE,
    program,
    recording.driver,
  );

  assert.equal(transport.key, 'macos-native-pointer');
  assert.deepEqual(recording.accesses, []);
});

test('selects native modifier transport for matched modifier drags on both macOS profiles', async () => {
  const program = dragGesture(viewportPoint(10, 20), viewportPoint(80, 90), {
    whileHolding: ['Shift'],
  });

  for (const profile of [MACOS_EMBEDDED_PROFILE, MACOS_MAC2_PROFILE]) {
    const calls: unknown[] = [];
    const transport = createInputProgramTransport(
      MACOS_TARGET,
      profile,
      program,
      browserDriver({
        async crystalPerformNativePointer(request: unknown) {
          calls.push(request);
          return {
            status: 'success',
            protocolVersion: NATIVE_POINTER_PROTOCOL_VERSION,
            command: 'perform',
            programId: program.id,
            executedEventCount: 4,
            elapsedDurationMs: 180,
            finalPointerState: {
              position: { x: 80, y: 90 },
              pressedButtons: [],
              pressedModifiers: [],
            },
            nativeDispatchLog: [],
          } as const;
        },
      }),
    );

    assert.equal(transport.key, 'macos-native-pointer');
    await transport.perform(program);
    assert.deepEqual(calls, [
      encodeNativePointerProgram(
        program,
        profile.id === 'macos-mac2' ? 'screen-points' : 'viewport-css-pixels',
      ),
    ]);
  }
});

test('keeps embedded keyboard-only programs on the macOS W3C transport', () => {
  const program = createInputProgram('embedded-keyboard', [
    inputTick([keyDown('A')]),
    inputTick([keyUp('A')]),
  ]);
  const recording = inaccessibleDriver();

  const transport = createInputProgramTransport(
    MACOS_TARGET,
    MACOS_EMBEDDED_PROFILE,
    program,
    recording.driver,
  );

  assert.equal(transport.key, 'macos-w3c');
  assert.deepEqual(recording.accesses, []);
});

test('selects native keyboard transport for embedded macOS clipboard chords', () => {
  for (const key of ['c', 'v', 'x']) {
    const program = createInputProgram(`clipboard-${key}`, [
      inputTick([keyDown('Meta')]),
      inputTick([keyDown(key)]),
      inputTick([keyUp(key)]),
      inputTick([keyUp('Meta')]),
    ]);
    const recording = inaccessibleDriver();

    const transport = createInputProgramTransport(
      MACOS_TARGET,
      MACOS_EMBEDDED_PROFILE,
      program,
      recording.driver,
    );

    assert.equal(transport.key, 'macos-native-pointer');
    assert.deepEqual(recording.accesses, []);
  }
});

test('delivers an embedded modifier wheel through the owned native tick stream', async () => {
  const program = wheelGesture(viewportPoint(956, 343), {
    deltaX: 60,
    deltaY: -80,
    whileHolding: ['Control'],
  });
  const calls: unknown[] = [];
  const transport = createInputProgramTransport(
    MACOS_TARGET,
    MACOS_EMBEDDED_PROFILE,
    program,
    browserDriver({
      async crystalPerformNativePointer(request: unknown) {
        calls.push(request);
        return {
          status: 'success',
          protocolVersion: NATIVE_POINTER_PROTOCOL_VERSION,
          command: 'perform',
          programId: program.id,
          executedEventCount: 1,
          elapsedDurationMs: 100,
          finalPointerState: {
            position: null,
            pressedButtons: [],
            pressedModifiers: [],
            pressedKeys: [],
          },
          nativeDispatchLog: [],
        } as const;
      },
      async performActions() {
        assert.fail(
          'modifier wheel must not use the driver that loses its modifier state',
        );
      },
      async releaseActions() {},
    }),
  );
  await transport.perform(program);
  assert.equal(transport.key, 'macos-native-pointer');
  assert.deepEqual(calls, [
    {
      protocolVersion: NATIVE_POINTER_PROTOCOL_VERSION,
      coordinateSpace: 'viewport-css-pixels',
      programId: 'wheel',
      ticks: [
        {
          durationMs: 0,
          actions: [{ type: 'modifierDown', modifier: 'control' }],
        },
        {
          durationMs: 100,
          actions: [
            { type: 'scroll', x: 956, y: 343, deltaX: 60, deltaY: -80 },
          ],
        },
        {
          durationMs: 0,
          actions: [{ type: 'modifierUp', modifier: 'control' }],
        },
      ],
    },
  ]);
});

test('delivers sequential pointer and wheel ticks as one native program', async () => {
  for (const withControl of [false, true]) {
    const program = createInputProgram('sequential-pointer-wheel', [
      ...(withControl ? [inputTick([keyDown('Control')])] : []),
      inputTick([pointerMove(viewportPoint(10, 20))]),
      inputTick([pointerDown('left')]),
      inputTick([wheelScroll(viewportPoint(30, 40), 60, -80)], 100),
      inputTick([pointerUp('left')]),
      ...(withControl ? [inputTick([keyUp('Control')])] : []),
    ]);
    const calls: unknown[] = [];
    const transport = createInputProgramTransport(
      MACOS_TARGET,
      MACOS_EMBEDDED_PROFILE,
      program,
      browserDriver({
        async crystalPerformNativePointer(request: unknown) {
          calls.push(request);
          return {
            status: 'success',
            protocolVersion: NATIVE_POINTER_PROTOCOL_VERSION,
            command: 'perform',
            programId: program.id,
            executedEventCount: 4,
            elapsedDurationMs: 100,
            finalPointerState: {
              position: { x: 10, y: 20 },
              pressedButtons: [],
              pressedModifiers: [],
              pressedKeys: [],
            },
            nativeDispatchLog: [],
          } as const;
        },
        async performActions() {
          assert.fail(
            'sequential native ticks must not split across driver transports',
          );
        },
      }),
    );
    assert.equal(transport.key, 'macos-native-pointer');
    await transport.perform(program);
    assert.deepEqual(calls, [
      {
        protocolVersion: NATIVE_POINTER_PROTOCOL_VERSION,
        coordinateSpace: 'viewport-css-pixels',
        programId: program.id,
        ticks: [
          ...(withControl
            ? [
                {
                  durationMs: 0,
                  actions: [{ type: 'modifierDown', modifier: 'control' }],
                },
              ]
            : []),
          { durationMs: 0, actions: [{ type: 'pointerMove', x: 10, y: 20 }] },
          {
            durationMs: 0,
            actions: [{ type: 'pointerDown', button: 'primary' }],
          },
          {
            durationMs: 100,
            actions: [
              { type: 'scroll', x: 30, y: 40, deltaX: 60, deltaY: -80 },
            ],
          },
          {
            durationMs: 0,
            actions: [{ type: 'pointerUp', button: 'primary' }],
          },
          ...(withControl
            ? [
                {
                  durationMs: 0,
                  actions: [{ type: 'modifierUp', modifier: 'control' }],
                },
              ]
            : []),
        ],
      },
    ]);
  }
});

test('rejects physical wheel range overflow before any driver access', () => {
  for (const delta of [
    2_147_483_648,
    -2_147_483_648,
    Number.MAX_SAFE_INTEGER,
  ]) {
    const program = wheelGesture(viewportPoint(10, 20), {
      deltaY: delta,
      whileHolding: ['Control'],
    });
    const recording = inaccessibleDriver();
    assert.throws(
      () =>
        createInputProgramTransport(
          MACOS_TARGET,
          MACOS_EMBEDDED_PROFILE,
          program,
          recording.driver,
        ),
      /scroll delta within \[-2147483647, 2147483647\]/,
    );
    assert.deepEqual(recording.accesses, []);
  }
});

test('selects the native wheel transport for embedded wheel-only programs', () => {
  const program = createInputProgram('embedded-wheel', [
    inputTick([wheelScroll(viewportPoint(10, 20), 0, 120)]),
  ]);
  const recording = inaccessibleDriver();

  const transport = createInputProgramTransport(
    MACOS_TARGET,
    MACOS_EMBEDDED_PROFILE,
    program,
    recording.driver,
  );

  assert.equal(transport.key, 'macos-native-pointer');
  assert.deepEqual(recording.accesses, []);
});

test('fails unsupported and unregistered capabilities before driver access', () => {
  const keyboard = createInputProgram('keyboard', [
    inputTick([keyDown('A')]),
    inputTick([keyUp('A')]),
  ]);
  const pointer = createInputProgram('pointer', [
    inputTick([pointerMove(viewportPoint(1, 2))]),
  ]);

  for (const [program, check] of [
    [
      keyboard,
      (error: unknown) =>
        error instanceof CapabilityUnavailableError &&
        error.capability === 'keyboard',
    ],
    [
      pointer,
      (error: unknown) =>
        /appium-touch.*program transport/i.test(String(error)),
    ],
  ] as const) {
    const recording = inaccessibleDriver();
    assert.throws(
      () =>
        createInputProgramTransport(
          IOS_TARGET,
          IOS_APPIUM_PROFILE,
          program,
          recording.driver,
        ),
      check,
    );
    assert.deepEqual(recording.accesses, []);
  }
});

test('embedded routes a HELD modifier drag through the native pointer, not the mixed-input error', async () => {
  // A held Option-drag ends with button and key still down; judged as COMPLETE
  // it would be split into pointer and keyboard adapters and wrongly refused.
  const program = beginDragGesture(
    viewportPoint(10, 20),
    viewportPoint(130, 60),
    { whileHolding: ['Alt'] },
  );
  const calls: unknown[] = [];
  const transport = createInputProgramTransport(
    MACOS_TARGET,
    MACOS_EMBEDDED_PROFILE,
    program,
    browserDriver({
      async crystalBeginNativePointer(request: unknown) {
        calls.push(request);
        return {
          status: 'success',
          protocolVersion: NATIVE_POINTER_PROTOCOL_VERSION,
          command: 'begin',
          programId: program.id,
          executedEventCount: 3,
          elapsedDurationMs: 0,
          finalPointerState: {
            position: { x: 130, y: 60 },
            pressedButtons: ['left'],
            pressedModifiers: ['alt'],
          },
          nativeDispatchLog: [],
        };
      },
    }),
    { held: true },
  );

  assert.equal(transport.key, 'macos-native-pointer');
  const beginHeld = transport.beginHeld;
  assert.ok(beginHeld);
  await beginHeld(program);
  assert.deepEqual(calls, [encodeNativeHeldPointerProgram(program)]);
});

test('embedded still rejects a COMPLETE modifier drag that fails its own encoding', () => {
  // `held` is not a blanket exemption: an unterminated program claiming to be
  // complete is still refused.
  const program = beginDragGesture(
    viewportPoint(10, 20),
    viewportPoint(130, 60),
    { whileHolding: ['Alt'] },
  );
  const recording = inaccessibleDriver();

  assert.throws(
    () =>
      createInputProgramTransport(
        MACOS_TARGET,
        MACOS_EMBEDDED_PROFILE,
        program,
        recording.driver,
      ),
    /unsupported mixed embedded input transport.*pointer.*keyboard/i,
  );
  assert.deepEqual(recording.accesses, []);
});

test('explicitly rejects embedded native pointer plus W3C keyboard programs without driver access', () => {
  const program = createInputProgram('mixed', [
    inputTick([keyDown('Shift'), pointerMove(viewportPoint(1, 2))]),
    inputTick([keyUp('Shift')]),
  ]);
  const recording = inaccessibleDriver();

  assert.throws(
    () =>
      createInputProgramTransport(
        MACOS_TARGET,
        MACOS_EMBEDDED_PROFILE,
        program,
        recording.driver,
      ),
    /unsupported mixed embedded input transport.*pointer.*keyboard/i,
  );
  assert.deepEqual(recording.accesses, []);
});

test('explicitly rejects embedded simultaneous pointer and wheel programs without driver access', () => {
  const program = createInputProgram('mixed-pointer-wheel', [
    inputTick([
      pointerMove(viewportPoint(1, 2)),
      wheelScroll(viewportPoint(1, 2), 0, 120),
    ]),
  ]);
  const recording = inaccessibleDriver();

  assert.throws(
    () =>
      createInputProgramTransport(
        MACOS_TARGET,
        MACOS_EMBEDDED_PROFILE,
        program,
        recording.driver,
      ),
    /unsupported mixed embedded input transport.*pointer.*wheel/i,
  );
  assert.deepEqual(recording.accesses, []);
});

test('rejects a program with no required capabilities before driver access', () => {
  const recording = inaccessibleDriver();
  const program: InputProgram = {
    id: 'no-capabilities',
    ticks: [],
  };

  assert.throws(
    () =>
      createInputProgramTransport(
        WEB_TARGET,
        WEB_CHROMIUM_PROFILE,
        program,
        recording.driver,
      ),
    /requires no capabilities/i,
  );
  assert.deepEqual(recording.accesses, []);
});

interface TransportFixture {
  readonly label: string;
  readonly key: InputProgramTransport['key'];
  readonly calls: unknown[];
  readonly program: InputProgram;
  readonly transport: InputProgramTransport;
  readonly performError?: Error;
  readonly releaseError?: Error;
}

function webFixture(
  options: {
    readonly performError?: Error;
    readonly releaseError?: Error;
    readonly contexts?: readonly string[];
    readonly currentHandle?: string;
    readonly isBidi?: boolean;
  } = {},
): TransportFixture {
  const calls: unknown[] = [];
  const driver = browserDriver({
    isBidi: options.isBidi ?? true,
    async browsingContextGetTree(parameters: unknown) {
      calls.push(['tree', parameters]);
      return {
        contexts: (options.contexts ?? ['web-context']).map((context) => ({
          context,
        })),
      };
    },
    async getWindowHandle() {
      calls.push(['current-window']);
      return options.currentHandle ?? 'web-context';
    },
    async inputPerformActions(parameters: unknown) {
      calls.push(['perform', parameters]);
      if (options.performError !== undefined) throw options.performError;
    },
    async inputReleaseActions(parameters: unknown) {
      calls.push(['release', parameters]);
      if (options.releaseError !== undefined) throw options.releaseError;
    },
  });
  return {
    label: 'web',
    key: 'web-bidi',
    calls,
    program: allSourceProgram(),
    transport: createWebInputTransport(driver),
    ...options,
  };
}

function macosFixture(
  options: {
    readonly performError?: Error;
    readonly releaseError?: Error;
  } = {},
): TransportFixture {
  const calls: unknown[] = [];
  const driver = browserDriver({
    async performActions(sources: unknown) {
      calls.push(['perform', sources]);
      if (options.performError !== undefined) throw options.performError;
    },
    async releaseActions() {
      calls.push(['release']);
      if (options.releaseError !== undefined) throw options.releaseError;
    },
  });
  return {
    label: 'macOS',
    key: 'macos-w3c',
    calls,
    program: allSourceProgram(),
    transport: createMacosInputTransport(driver),
    ...options,
  };
}

function mac2Fixture(
  options: {
    readonly performError?: Error;
    readonly releaseError?: Error;
  } = {},
): TransportFixture {
  const program = movePointerGesture(viewportPoint(10, 20));
  const calls: unknown[] = [];
  const driver = browserDriver({
    async performActions(sources: unknown) {
      calls.push(['perform', sources]);
      if (options.performError !== undefined) throw options.performError;
    },
    async releaseActions() {
      calls.push(['release']);
      if (options.releaseError !== undefined) throw options.releaseError;
    },
  });
  return {
    label: 'Mac2',
    key: 'macos-w3c',
    calls,
    program,
    transport: createInputProgramTransport(
      MACOS_TARGET,
      MACOS_MAC2_PROFILE,
      program,
      driver,
    ),
    ...options,
  };
}

test('web encodes the whole program once then releases its context', async () => {
  const program = allSourceProgram();
  const fixture = webFixture();

  await fixture.transport.perform(program);

  assert.equal(fixture.transport.key, fixture.key);
  assert.deepEqual(fixture.calls, [
    ['tree', { maxDepth: 0 }],
    [
      'perform',
      { context: 'web-context', actions: encodeW3cInputProgram(program) },
    ],
    ['release', { context: 'web-context' }],
  ]);
});

test('web begins one held program and releases the depressed sources exactly once', async () => {
  const program = beginDragGesture(
    viewportPoint(10, 20),
    viewportPoint(80, 90),
    { whileHolding: ['Control'] },
  );
  const fixture = webFixture();
  const beginHeld = fixture.transport.beginHeld;
  assert.ok(beginHeld);

  const held = await beginHeld(program);
  assert.deepEqual(fixture.calls, [
    ['tree', { maxDepth: 0 }],
    [
      'perform',
      { context: 'web-context', actions: encodeW3cHeldInputProgram(program) },
    ],
  ]);

  const release = held.release;
  await Promise.all([release(), release()]);
  assert.deepEqual(fixture.calls.at(-1), [
    'release',
    { context: 'web-context' },
  ]);
  assert.equal(
    fixture.calls.filter((call) => (call as unknown[])[0] === 'release').length,
    1,
  );
});

test('a held web release failure is identity-safe and never retries inputReleaseActions', async () => {
  const releaseFailure = new Error('held release failed');
  const fixture = webFixture({ releaseError: releaseFailure });
  const beginHeld = fixture.transport.beginHeld;
  assert.ok(beginHeld);
  const held = await beginHeld(
    beginDragGesture(viewportPoint(10, 20), viewportPoint(80, 90)),
  );

  const release = held.release;
  await assert.rejects(release(), (error) => error === releaseFailure);
  await assert.rejects(release(), (error) => error === releaseFailure);
  assert.equal(
    fixture.calls.filter((call) => (call as unknown[])[0] === 'release').length,
    1,
  );
});

test('a failed held web perform releases any partially depressed input in finally', async () => {
  const performFailure = new Error('held perform failed');
  const fixture = webFixture({ performError: performFailure });
  const beginHeld = fixture.transport.beginHeld;
  assert.ok(beginHeld);

  await assert.rejects(
    beginHeld(beginDragGesture(viewportPoint(10, 20), viewportPoint(80, 90))),
    (error) => error === performFailure,
  );
  assert.deepEqual(
    fixture.calls.map((call) => (call as unknown[])[0]),
    ['tree', 'perform', 'release'],
  );
});

test('held web begin keeps perform failure primary when its mandatory cleanup also fails', async () => {
  const performFailure = new Error('held perform failed');
  const releaseFailure = new Error('held cleanup failed');
  const fixture = webFixture({
    performError: performFailure,
    releaseError: releaseFailure,
  });
  const beginHeld = fixture.transport.beginHeld;
  assert.ok(beginHeld);
  const attempt = createInputReleaseFailureAttempt();

  await assert.rejects(
    beginHeld(
      beginDragGesture(viewportPoint(10, 20), viewportPoint(80, 90)),
      attempt,
    ),
    (error: unknown) => {
      assert.equal(error, performFailure);
      assert.deepEqual(attempt.consume(error), {
        performFailure,
        releaseFailure,
      });
      return true;
    },
  );
  assert.deepEqual(
    fixture.calls.map((call) => (call as unknown[])[0]),
    ['tree', 'perform', 'release'],
  );
});

test('W3C macOS transports do not expose a held-program dispatch boundary', () => {
  assert.equal(macosFixture().transport.beginHeld, undefined);
  assert.equal(mac2Fixture().transport.beginHeld, undefined);
});

test('macOS encodes the whole program once then releases actions', async () => {
  const program = allSourceProgram();
  const fixture = macosFixture();

  await fixture.transport.perform(program);

  assert.equal(fixture.transport.key, fixture.key);
  assert.deepEqual(fixture.calls, [
    ['perform', encodeW3cInputProgram(program)],
    ['release'],
  ]);
});

test('Mac2 sends a pointer-only program as one complete canonical W3C payload and releases once', async () => {
  const program = createInputProgram('mac2-timing', [
    inputTick([pointerMove(viewportPoint(10, 20))], 120),
    inputTick([pointerDown('left')]),
    waitTick(400),
    inputTick([pointerMove(viewportPoint(30, 40))], 240),
    inputTick([pointerUp('left')], 50),
  ]);
  const calls: unknown[] = [];
  const driver = browserDriver({
    async performActions(sources: unknown) {
      calls.push(['perform', sources]);
    },
    async releaseActions() {
      calls.push(['release']);
    },
  });
  const transport = createInputProgramTransport(
    MACOS_TARGET,
    MACOS_MAC2_PROFILE,
    program,
    driver,
  );

  await transport.perform(program);
  assert.deepEqual(calls, [
    ['perform', encodeW3cInputProgram(program)],
    ['release'],
  ]);
  // A dispatch acknowledgement is not a DOM-delivery acknowledgement.
  let finishReceipt: (() => void) | undefined;
  let arrived = false;
  const pendingReceipt = new Promise<void>((resolve) => {
    finishReceipt = resolve;
  });
  const canvasDriver = browserDriver({
    $$: async () => [{ elementId: 'canvas' }],
    getElementRect: async () => ({ x: 0, y: 0, width: 800, height: 600 }),
    crystalCanvasPointerReceipt: async (request: { phase: string }) => {
      if (request.phase === 'wait') await pendingReceipt;
      return {
        kind: 'canvas-pointer-receipt',
        status: request.phase === 'begin' ? 'armed' : 'complete',
        token: 'receipt',
      };
    },
    performActions: async () => {},
    releaseActions: async () => {},
  });
  const pending = createMac2InputTransport(canvasDriver)
    .perform(program)
    .then(() => {
      arrived = true;
    });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(
    arrived,
    false,
    'must not allow following native keyboard input before physical pointer delivery',
  );
  finishReceipt?.();
  await pending;
  assert.equal(arrived, true);

  const failedCalls: string[] = [];
  const failure = new Error('physical dispatch failed');
  const failingDriver = browserDriver({
    $$: async () => [{ elementId: 'canvas' }],
    getElementRect: async () => ({ x: 0, y: 0, width: 800, height: 600 }),
    crystalCanvasPointerReceipt: async (request: { phase: string }) => {
      failedCalls.push(request.phase);
      return {
        kind: 'canvas-pointer-receipt',
        status: request.phase === 'begin' ? 'armed' : 'cancelled',
        token: 'receipt',
      };
    },
    performActions: async () => {
      failedCalls.push('perform');
      throw failure;
    },
    releaseActions: async () => {
      failedCalls.push('release');
    },
  });
  await assert.rejects(
    createMac2InputTransport(failingDriver).perform(program),
    (error) => error === failure,
  );
  assert.deepEqual(failedCalls, ['begin', 'perform', 'release', 'cancel']);

  // Chorded buttons dispatch pointermove for intermediate button transitions.
  const chord = createInputProgram('mac2-chord', [
    inputTick([pointerMove(viewportPoint(10, 20))]),
    inputTick([pointerDown('left')]),
    inputTick([pointerDown('right')]),
    inputTick([pointerUp('left')]),
    inputTick([pointerUp('right')]),
  ]);
  const chordCalls: unknown[] = [];
  const chordDriver = browserDriver({
    $$: async () => {
      throw new Error('Chord must skip canvas receipt preflight');
    },
    performActions: async (sources: unknown) => {
      chordCalls.push(['perform', sources]);
    },
    releaseActions: async () => {
      chordCalls.push(['release']);
    },
  });
  await createMac2InputTransport(chordDriver).perform(chord);
  assert.deepEqual(chordCalls, [
    ['perform', encodeW3cInputProgram(chord)],
    ['release'],
  ]);
});

test('Mac2 sends a key-only program as one complete canonical W3C payload and releases once', async () => {
  const program = createInputProgram('key-pair', [
    inputTick([keyDown('A')]),
    inputTick([keyUp('A')]),
  ]);
  const calls: unknown[] = [];
  const transport = createMac2InputTransport(
    browserDriver({
      async performActions(sources: unknown) {
        calls.push(['perform', sources]);
      },
      async releaseActions() {
        calls.push(['release']);
      },
    }),
  );

  await transport.perform(program);
  assert.deepEqual(calls, [
    ['perform', encodeW3cInputProgram(program)],
    ['release'],
  ]);
});

test('Mac2 rejects Space drag and Escape drag-and-cancel before driver access', async () => {
  const programs = [
    dragGesture(viewportPoint(10, 20), viewportPoint(30, 40), {
      whileHolding: ['Space'],
    }),
    dragAndCancelGesture(viewportPoint(10, 20), viewportPoint(30, 40)),
  ];
  const recording = inaccessibleDriver();
  const transport = createMac2InputTransport(recording.driver);

  for (const program of programs) {
    await assert.rejects(transport.perform(program), (error: unknown) => {
      assert.ok(error instanceof UnsupportedMac2MixedInputError);
      assert.equal(error.programId, program.id);
      assert.match(error.reason, /Space|Escape/);
      return true;
    });
  }
  assert.deepEqual(recording.accesses, []);
});

test('Mac2 releases exactly once when a canonical W3C request fails', async () => {
  const primary = new Error('canonical pointer request failed');
  const program = createInputProgram('pointer-failure', [
    inputTick([pointerMove(viewportPoint(10, 20))]),
    inputTick([pointerDown('left')]),
    inputTick([pointerUp('left')]),
  ]);
  const calls: string[] = [];
  let performCalls = 0;
  const transport = createInputProgramTransport(
    MACOS_TARGET,
    MACOS_MAC2_PROFILE,
    program,
    browserDriver({
      async performActions() {
        performCalls += 1;
        calls.push(`perform:${performCalls}`);
        throw primary;
      },
      async releaseActions() {
        calls.push('release');
      },
    }),
  );

  await assert.rejects(
    transport.perform(program),
    (error: unknown) => error === primary,
  );
  assert.deepEqual(calls, ['perform:1', 'release']);
});

test('Mac2 preserves extension failure and never runs W3C cleanup', async () => {
  const primary = new Error('XCTest click failed');
  const program = clickGesture(viewportPoint(10, 20), {
    whileHolding: ['Shift'],
  });
  const calls: string[] = [];
  const transport = createMac2InputTransport(
    browserDriver({
      async execute() {
        calls.push('execute');
        throw primary;
      },
      async performActions() {
        calls.push('perform');
      },
      async releaseActions() {
        calls.push('release');
      },
    }),
  );

  await assert.rejects(
    transport.perform(program),
    (error: unknown) => error === primary,
  );
  assert.deepEqual(calls, ['execute']);
});

test('embedded macOS sends one encoded pointer program and leaves timing and cleanup to the native service', async () => {
  clearActionTrace();
  const program = createInputProgram('embedded-native-pointer', [
    inputTick([pointerMove(viewportPoint(10, 20))], 120),
    inputTick([pointerMove(viewportPoint(30, 40))], 240),
  ]);
  const calls: unknown[] = [];
  const nativeDispatchLog = [
    'delivery=window-send-event phase=Down responder=WKWebView eventDispatched=true',
  ];
  const transport = createMacosEmbeddedInputTransport(
    browserDriver({
      async crystalPerformNativePointer(
        request: unknown,
      ): Promise<NativePerformSuccess> {
        calls.push(request);
        return {
          status: 'success',
          protocolVersion: NATIVE_POINTER_PROTOCOL_VERSION,
          command: 'perform',
          programId: program.id,
          executedEventCount: 2,
          elapsedDurationMs: 360,
          finalPointerState: {
            position: { x: 30, y: 40 },
            pressedButtons: [],
            pressedModifiers: [],
            pressedKeys: [],
          },
          nativeDispatchLog,
        };
      },
      async crystalReleaseNativePointer() {
        calls.push('unexpected-release');
      },
    }),
  );

  await performInputProgram(transport, program);

  assert.equal(transport.key, 'macos-native-pointer');
  assert.deepEqual(calls, [encodeNativePointerProgram(program)]);
  const [entry] = readActionTrace();
  assert.deepEqual(
    entry !== undefined && 'sources' in entry
      ? entry.nativeDispatchLog
      : undefined,
    nativeDispatchLog,
  );
});

test('embedded macOS begins one held pointer program and releases it exactly once', async () => {
  clearActionTrace();
  const program = beginDragGesture(
    viewportPoint(10, 20),
    viewportPoint(80, 90),
  );
  const calls: unknown[] = [];
  const transport = createMacosEmbeddedInputTransport(
    browserDriver({
      async crystalBeginNativePointer(request: unknown) {
        calls.push(['begin', request]);
        return {
          status: 'success',
          protocolVersion: NATIVE_POINTER_PROTOCOL_VERSION,
          command: 'perform',
          programId: program.id,
          executedEventCount: 3,
          elapsedDurationMs: 120,
          finalPointerState: {
            position: { x: 80, y: 90 },
            pressedButtons: ['primary'],
            pressedModifiers: [],
            pressedKeys: [],
          },
          nativeDispatchLog: ['held native coordinates verified'],
        } satisfies NativePerformSuccess;
      },
      async crystalReleaseNativePointer() {
        calls.push(['release']);
      },
    }),
  );

  const beginHeld = transport.beginHeld;
  assert.ok(beginHeld);
  const held = await beginInputProgram(transport, program);
  assert.deepEqual(calls, [['begin', encodeNativeHeldPointerProgram(program)]]);

  const trace = readActionTrace();
  assert.equal(trace.length, 1);
  assert.equal(trace[0]?.outcome, 'succeeded');
  assert.deepEqual(
    trace[0] && 'nativeDispatchLog' in trace[0]
      ? trace[0].nativeDispatchLog
      : undefined,
    ['held native coordinates verified'],
  );

  await Promise.all([held.release(), held.release()]);
  assert.deepEqual(calls, [
    ['begin', encodeNativeHeldPointerProgram(program)],
    ['release'],
  ]);
});

test('embedded native transport preserves primary failure identity and forwards service cleanup evidence to the action trace', async () => {
  clearActionTrace();
  const performFailure = Object.preventExtensions(
    new Error('native perform failed', { cause: 'existing cause' }),
  );
  const cleanupFailure = new Error('native cleanup failed');
  const serviceBrowser = new NativeDualFailureServiceBrowser(
    performFailure,
    cleanupFailure,
  );
  new CrystalNativeRuntimeService().before({}, [], serviceBrowser);
  const transport = createMacosEmbeddedInputTransport(
    browserDriver({
      async crystalPerformNativePointer(request: unknown) {
        return await serviceBrowser.perform(request);
      },
    }),
  );
  const program = createInputProgram('native-dual-failure', [
    inputTick([pointerMove(viewportPoint(10, 20))]),
  ]);

  await assert.rejects(
    performInputProgram(transport, program),
    (error: unknown) => error === performFailure,
  );

  assert.equal(performFailure.cause, 'existing cause');
  const [entry] = readActionTrace();
  assert.deepEqual(entry?.error, {
    name: 'Error',
    message: 'native perform failed',
  });
  assert.deepEqual(
    entry !== undefined && 'sources' in entry ? entry.cleanupError : undefined,
    {
      name: 'Error',
      message: 'native cleanup failed',
    },
  );
  assert.deepEqual(serviceBrowser.invokeCalls, [
    'plugin:crystal-e2e-runtime|capabilities',
    'plugin:crystal-e2e-runtime|perform',
    'plugin:crystal-e2e-runtime|release_all',
  ]);
});

for (const createFixture of [webFixture, macosFixture, mac2Fixture]) {
  test(`${createFixture().label} releases after perform failure and preserves the primary error`, async () => {
    const primary = new Error('perform failed');
    const fixture = createFixture({ performError: primary });

    await assert.rejects(
      fixture.transport.perform(fixture.program),
      (error: unknown) => error === primary,
    );
    assert.equal(
      fixture.calls.filter((call) => (call as unknown[])[0] === 'release')
        .length,
      1,
    );
  });

  test(`${createFixture().label} surfaces release failure after successful perform`, async () => {
    const release = new Error('release failed');
    const fixture = createFixture({ releaseError: release });

    await assert.rejects(
      fixture.transport.perform(fixture.program),
      (error: unknown) => error === release,
    );
  });

  test(`${createFixture().label} keeps Error perform failure primary with queryable release evidence`, async () => {
    const primary = new Error('perform failed');
    const release = new Error('release failed');
    const fixture = createFixture({
      performError: primary,
      releaseError: release,
    });
    const attempt = createInputReleaseFailureAttempt();

    await assert.rejects(
      fixture.transport.perform(fixture.program, attempt),
      (error: unknown) => {
        assert.equal(error, primary);
        assert.deepEqual(attempt.consume(error), {
          performFailure: primary,
          releaseFailure: release,
        });
        return true;
      },
    );
  });
}

test("cleanup evidence preserves an Error's pre-existing cause", async () => {
  const originalCause = new Error('existing cause');
  const primary = new Error('perform failed', { cause: originalCause });
  const release = new Error('release failed');
  const attempt = createInputReleaseFailureAttempt();

  await assert.rejects(
    performAndReleaseInputActions(
      async () => {
        throw primary;
      },
      async () => {
        throw release;
      },
      attempt,
    ),
    (error: unknown) => {
      assert.equal(error, primary);
      assert.equal(primary.cause, originalCause);
      assert.deepEqual(attempt.consume(error), {
        performFailure: primary,
        releaseFailure: release,
      });
      return true;
    },
  );
});

test('non-extensible and hostile-cause Errors remain primary with safe cleanup evidence', async () => {
  const nonExtensible = Object.preventExtensions(new Error('sealed perform'));
  const hostileCause = new Error('hostile cause');
  Object.defineProperty(hostileCause, 'cause', {
    get() {
      throw new Error('cause getter must not be read');
    },
  });

  for (const primary of [nonExtensible, hostileCause]) {
    const release = new Error(`release after ${primary.message}`);
    const attempt = createInputReleaseFailureAttempt();
    await assert.rejects(
      performAndReleaseInputActions(
        async () => {
          throw primary;
        },
        async () => {
          throw release;
        },
        attempt,
      ),
      (error: unknown) => {
        assert.equal(error, primary);
        assert.deepEqual(attempt.consume(error), {
          performFailure: primary,
          releaseFailure: release,
        });
        return true;
      },
    );
  }
});

test('primitive perform failures with cleanup failures are normalized with both values', async () => {
  const primary = 'primitive perform';
  const release = new Error('release failed');
  const attempt = createInputReleaseFailureAttempt();
  await assert.rejects(
    performAndReleaseInputActions(
      async () => {
        throw primary;
      },
      async () => {
        throw release;
      },
      attempt,
    ),
    (error: unknown) => {
      assert.ok(error instanceof InputPerformAndReleaseError);
      assert.equal(error.cause, primary);
      assert.deepEqual(attempt.consume(error), {
        performFailure: primary,
        releaseFailure: release,
      });
      return true;
    },
  );
});

test('a non-Error perform failure is rethrown exactly when cleanup succeeds', async () => {
  const primary = { code: 'perform-only' };
  const attempt = createInputReleaseFailureAttempt();

  await assert.rejects(
    performAndReleaseInputActions(
      async () => {
        throw primary;
      },
      async () => {},
      attempt,
    ),
    (error: unknown) => error === primary,
  );
  assert.equal(attempt.consume(primary), undefined);
});

test('concurrent attempts that reuse one Error retain only their own cleanup evidence', async () => {
  const firstAttempt = createInputReleaseFailureAttempt();
  const secondAttempt = createInputReleaseFailureAttempt();
  const primary = new Error('shared concurrent primary');
  const firstCleanup = new Error('first cleanup');
  const secondCleanup = new Error('second cleanup');

  const run = (
    cleanup: Error,
    attempt: ReturnType<typeof createInputReleaseFailureAttempt>,
  ): Promise<void> =>
    performAndReleaseInputActions(
      async () => {
        throw primary;
      },
      async () => {
        await Promise.resolve();
        throw cleanup;
      },
      attempt,
    );

  const [first, second] = await Promise.allSettled([
    run(firstCleanup, firstAttempt),
    run(secondCleanup, secondAttempt),
  ]);
  assert.equal(first.status, 'rejected');
  assert.equal(second.status, 'rejected');
  if (first.status === 'rejected' && second.status === 'rejected') {
    assert.equal(first.reason, primary);
    assert.equal(second.reason, primary);
    assert.deepEqual(firstAttempt.consume(first.reason), {
      performFailure: primary,
      releaseFailure: firstCleanup,
    });
    assert.deepEqual(secondAttempt.consume(second.reason), {
      performFailure: primary,
      releaseFailure: secondCleanup,
    });
    assert.equal(firstAttempt.consume(first.reason), undefined);
    assert.equal(secondAttempt.consume(second.reason), undefined);
  }
});

test('web context validation fails before perform and does not release', async () => {
  for (const fixture of [
    webFixture({ isBidi: false }),
    webFixture({ contexts: [] }),
    webFixture({ contexts: ['one', 'two'] }),
  ]) {
    await assert.rejects(fixture.transport.perform(allSourceProgram()));
    assert.equal(
      fixture.calls.some((call) =>
        ['perform', 'release'].includes(String((call as unknown[])[0])),
      ),
      false,
    );
  }
});

test('web input targets the currently selected top-level context when several are open', async () => {
  const fixture = webFixture({
    contexts: ['primary-context', 'independent-context'],
    currentHandle: 'independent-context',
  });

  await fixture.transport.perform(fixture.program);

  assert.deepEqual(fixture.calls, [
    ['tree', { maxDepth: 0 }],
    ['current-window'],
    [
      'perform',
      {
        context: 'independent-context',
        actions: encodeW3cInputProgram(fixture.program),
      },
    ],
    ['release', { context: 'independent-context' }],
  ]);
});

test('missing driver commands fail before a perform attempt and do not release', async () => {
  let webReleases = 0;
  const web = createWebInputTransport(
    browserDriver({
      isBidi: true,
      async browsingContextGetTree() {
        return { contexts: [{ context: 'top' }] };
      },
      async inputReleaseActions() {
        webReleases += 1;
      },
    }),
  );
  let macosReleases = 0;
  const macos = createMacosInputTransport(
    browserDriver({
      async releaseActions() {
        macosReleases += 1;
      },
    }),
  );

  await assert.rejects(web.perform(allSourceProgram()), /inputPerformActions/i);
  await assert.rejects(macos.perform(allSourceProgram()), /performActions/i);
  assert.equal(webReleases, 0);
  assert.equal(macosReleases, 0);
});
