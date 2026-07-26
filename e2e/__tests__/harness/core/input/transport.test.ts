import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  clearActionTrace,
  readActionTrace,
} from "../../../../harness/core/input/actionTrace.ts";
import {
  createInputProgramTransport,
  performInputProgram,
} from "../../../../harness/core/input/transport/transport.ts";
import {
  InputPerformAndReleaseError,
  createInputReleaseFailureAttempt,
  performAndReleaseInputActions,
  type InputProgramTransport,
} from "../../../../harness/core/input/transport/lifecycle.ts";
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
} from "../../../../harness/core/input/program.ts";
import { clickGesture } from "../../../../harness/core/input/gesture.ts";
import { encodeW3cInputProgram } from "../../../../harness/core/input/encoding/w3c.ts";
import { encodeNativePointerProgram } from "../../../../harness/core/input/encoding/nativePointer.ts";
import { createMacosEmbeddedInputTransport } from "../../../../harness/core/input/transport/macosEmbedded.ts";
import { createMacosInputTransport } from "../../../../harness/core/input/transport/macos.ts";
import {
  CapabilityUnavailableError,
  IOS_TARGET,
  MACOS_TARGET,
  WEB_TARGET,
  type E2ETarget,
} from "../../../../harness/core/runtime/target.ts";
import {
  IOS_APPIUM_PROFILE,
  MACOS_EMBEDDED_PROFILE,
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
} from "../../../../harness/core/runtime/automationProfile.ts";
import { createWebInputTransport } from "../../../../harness/core/input/transport/web.ts";
import { GlazeNativePointerService } from "../../../../services/nativePointer/GlazeNativePointerService.ts";
import {
  NATIVE_POINTER_PROTOCOL_VERSION,
  type NativePerformSuccess,
} from "../../../../services/nativePointer/protocol.ts";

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
        if (typeof command !== "string") {
          throw new Error("Native pointer test execute requires a command");
        }
        const withPayload = args.length === 4;
        const resolvedKind = args[withPayload ? 2 : 1];
        const rejectedKind = args[withPayload ? 3 : 2];
        this.invokeCalls.push(command);
        try {
          if (command.endsWith("|capabilities")) {
            return {
              kind: resolvedKind,
              value: {
                protocolVersion: NATIVE_POINTER_PROTOCOL_VERSION,
                platform: "macos",
                coordinateSpace: "viewport-css-pixels",
                supportedDevices: ["pointer"],
              },
            };
          }
          if (command.endsWith("|perform")) throw this.performFailure;
          if (command.endsWith("|release_all")) throw this.cleanupFailure;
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
    const command = this.commands.get("glazePerformNativePointer");
    if (command === undefined) {
      throw new Error("Missing glazePerformNativePointer command");
    }
    return await Promise.resolve(Reflect.apply(command, undefined, [request]));
  }
}

function browserDriver(driver: object): WebdriverIO.Browser {
  return driver as unknown as WebdriverIO.Browser;
}

function allSourceProgram(): InputProgram {
  return createInputProgram("all-sources", [
    inputTick(
      [
        keyDown("Shift"),
        pointerMove(viewportPoint(10, 20)),
        wheelScroll(viewportPoint(30, 40), 5, -8),
      ],
      120,
    ),
    inputTick([keyUp("Shift")]),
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

test("last-mile transports depend on a neutral lifecycle leaf, not the resolver", () => {
  const resolver = readFileSync(
    new URL(
      "../../../../harness/core/input/transport/transport.ts",
      import.meta.url,
    ),
    "utf8",
  );
  for (const file of ["web.ts", "macos.ts", "mac2.ts", "macosEmbedded.ts"]) {
    const source = readFileSync(
      new URL(
        `../../../../harness/core/input/transport/${file}`,
        import.meta.url,
      ),
      "utf8",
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

test("resolves every web program capability once and selects one transport", async () => {
  const checks: string[] = [];
  const supports = new Proxy(WEB_TARGET.supports, {
    get(target, property, receiver) {
      if (property === "includes") {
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
      return { contexts: [{ context: "top" }] };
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

  assert.equal(transport.key, "web-bidi");
  assert.deepEqual(checks, ["pointer", "keyboard", "scrollWheel"]);
  await transport.perform(program);
  assert.equal(calls.length, 2);
});

test("Mac2 lowers a modifier click into ordered real-action ticks without pointer padding pauses", async () => {
  const program = clickGesture(viewportPoint(10, 20), {
    whileHolding: ["Shift"],
  });
  const calls: unknown[] = [];
  const transport = createInputProgramTransport(
    MACOS_TARGET,
    MACOS_MAC2_PROFILE,
    program,
    browserDriver({
      async performActions(sources: unknown) {
        calls.push(["perform", sources]);
      },
      async pause(duration: number) {
        calls.push(["pause", duration]);
      },
      async releaseActions() {
        calls.push(["release"]);
      },
    }),
  );

  assert.equal(transport.key, "macos-w3c");
  await transport.perform(program);
  assert.deepEqual(
    calls.map((call) => {
      if (!Array.isArray(call) || call[0] !== "perform") return call;
      const sources = call[1];
      assert.ok(Array.isArray(sources));
      return [
        "perform",
        sources.map((source: unknown) => {
          assert.ok(source !== null && typeof source === "object");
          const candidate = source as Readonly<Record<string, unknown>>;
          return {
            type: candidate.type,
            id: candidate.id,
            actions: candidate.actions,
          };
        }),
      ];
    }),
    [
      [
        "perform",
        [
          {
            type: "key",
            id: "glaze-keyboard",
            actions: [{ type: "keyDown", value: "\uE008" }],
          },
        ],
      ],
      [
        "perform",
        [
          {
            type: "pointer",
            id: "glaze-mouse",
            actions: [
              {
                type: "pointerMove",
                origin: "viewport",
                x: 10,
                y: 20,
                duration: 120,
              },
            ],
          },
        ],
      ],
      [
        "perform",
        [
          {
            type: "pointer",
            id: "glaze-mouse",
            actions: [
              {
                type: "pointerMove",
                origin: "viewport",
                x: 10,
                y: 20,
                duration: 10,
              },
              { type: "pointerDown", button: 0 },
            ],
          },
        ],
      ],
      [
        "perform",
        [
          {
            type: "pointer",
            id: "glaze-mouse",
            actions: [
              {
                type: "pointerMove",
                origin: "viewport",
                x: 10,
                y: 20,
                duration: 10,
              },
              { type: "pointerUp", button: 0 },
            ],
          },
        ],
      ],
      [
        "perform",
        [
          {
            type: "key",
            id: "glaze-keyboard",
            actions: [{ type: "keyUp", value: "\uE008" }],
          },
        ],
      ],
      ["release"],
    ],
  );
});

test("selects native pointer transport for an embedded pointer-only program", () => {
  const program = createInputProgram("embedded-pointer", [
    inputTick([pointerMove(viewportPoint(10, 20))]),
  ]);
  const recording = inaccessibleDriver();

  const transport = createInputProgramTransport(
    MACOS_TARGET,
    MACOS_EMBEDDED_PROFILE,
    program,
    recording.driver,
  );

  assert.equal(transport.key, "macos-native-pointer");
  assert.deepEqual(recording.accesses, []);
});

test("keeps embedded keyboard-only programs on the macOS W3C transport", () => {
  const program = createInputProgram("embedded-keyboard", [
    inputTick([keyDown("A")]),
    inputTick([keyUp("A")]),
  ]);
  const recording = inaccessibleDriver();

  const transport = createInputProgramTransport(
    MACOS_TARGET,
    MACOS_EMBEDDED_PROFILE,
    program,
    recording.driver,
  );

  assert.equal(transport.key, "macos-w3c");
  assert.deepEqual(recording.accesses, []);
});

test("keeps embedded wheel-only programs on the macOS W3C transport", () => {
  const program = createInputProgram("embedded-wheel", [
    inputTick([wheelScroll(viewportPoint(10, 20), 0, 120)]),
  ]);
  const recording = inaccessibleDriver();

  const transport = createInputProgramTransport(
    MACOS_TARGET,
    MACOS_EMBEDDED_PROFILE,
    program,
    recording.driver,
  );

  assert.equal(transport.key, "macos-w3c");
  assert.deepEqual(recording.accesses, []);
});

test("fails unsupported and unregistered capabilities before driver access", () => {
  const keyboard = createInputProgram("keyboard", [
    inputTick([keyDown("A")]),
    inputTick([keyUp("A")]),
  ]);
  const pointer = createInputProgram("pointer", [
    inputTick([pointerMove(viewportPoint(1, 2))]),
  ]);

  for (const [program, check] of [
    [
      keyboard,
      (error: unknown) =>
        error instanceof CapabilityUnavailableError &&
        error.capability === "keyboard",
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

test("explicitly rejects embedded native pointer plus W3C keyboard programs without driver access", () => {
  const program = createInputProgram("mixed", [
    inputTick([keyDown("Shift"), pointerMove(viewportPoint(1, 2))]),
    inputTick([keyUp("Shift")]),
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

test("explicitly rejects embedded native pointer plus W3C wheel programs without driver access", () => {
  const program = createInputProgram("mixed-pointer-wheel", [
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

test("rejects a program with no required capabilities before driver access", () => {
  const recording = inaccessibleDriver();
  const program: InputProgram = {
    id: "no-capabilities",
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
  readonly key: InputProgramTransport["key"];
  readonly calls: unknown[];
  readonly transport: InputProgramTransport;
  readonly performError?: Error;
  readonly releaseError?: Error;
}

function webFixture(
  options: {
    readonly performError?: Error;
    readonly releaseError?: Error;
    readonly contexts?: readonly string[];
    readonly isBidi?: boolean;
  } = {},
): TransportFixture {
  const calls: unknown[] = [];
  const driver = browserDriver({
    isBidi: options.isBidi ?? true,
    async browsingContextGetTree(parameters: unknown) {
      calls.push(["tree", parameters]);
      return {
        contexts: (options.contexts ?? ["web-context"]).map((context) => ({
          context,
        })),
      };
    },
    async inputPerformActions(parameters: unknown) {
      calls.push(["perform", parameters]);
      if (options.performError !== undefined) throw options.performError;
    },
    async inputReleaseActions(parameters: unknown) {
      calls.push(["release", parameters]);
      if (options.releaseError !== undefined) throw options.releaseError;
    },
  });
  return {
    label: "web",
    key: "web-bidi",
    calls,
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
      calls.push(["perform", sources]);
      if (options.performError !== undefined) throw options.performError;
    },
    async releaseActions() {
      calls.push(["release"]);
      if (options.releaseError !== undefined) throw options.releaseError;
    },
  });
  return {
    label: "macOS",
    key: "macos-w3c",
    calls,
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
  const calls: unknown[] = [];
  const driver = browserDriver({
    async performActions(sources: unknown) {
      calls.push(["perform", sources]);
      if (options.performError !== undefined) throw options.performError;
    },
    async pause(duration: number) {
      calls.push(["pause", duration]);
    },
    async releaseActions() {
      calls.push(["release"]);
      if (options.releaseError !== undefined) throw options.releaseError;
    },
  });
  return {
    label: "Mac2",
    key: "macos-w3c",
    calls,
    transport: createInputProgramTransport(
      MACOS_TARGET,
      MACOS_MAC2_PROFILE,
      allSourceProgram(),
      driver,
    ),
    ...options,
  };
}

test("web encodes the whole program once then releases its context", async () => {
  const program = allSourceProgram();
  const fixture = webFixture();

  await fixture.transport.perform(program);

  assert.equal(fixture.transport.key, fixture.key);
  assert.deepEqual(fixture.calls, [
    ["tree", { maxDepth: 0 }],
    [
      "perform",
      { context: "web-context", actions: encodeW3cInputProgram(program) },
    ],
    ["release", { context: "web-context" }],
  ]);
});

test("macOS encodes the whole program once then releases actions", async () => {
  const program = allSourceProgram();
  const fixture = macosFixture();

  await fixture.transport.perform(program);

  assert.equal(fixture.transport.key, fixture.key);
  assert.deepEqual(fixture.calls, [
    ["perform", encodeW3cInputProgram(program)],
    ["release"],
  ]);
});

test("Mac2 keeps move durations in actions and lowers long-press waits plus immediate durations to client waits", async () => {
  const program = createInputProgram("mac2-timing", [
    inputTick([pointerMove(viewportPoint(10, 20))], 120),
    inputTick([pointerDown("left")]),
    waitTick(400),
    inputTick([pointerMove(viewportPoint(30, 40))], 240),
    inputTick([pointerUp("left")], 50),
  ]);
  const calls: unknown[] = [];
  const driver = browserDriver({
    async performActions(sources: unknown) {
      calls.push(["perform", sources]);
    },
    async pause(duration: number) {
      calls.push(["pause", duration]);
    },
    async releaseActions() {
      calls.push(["release"]);
    },
  });
  const transport = createInputProgramTransport(
    MACOS_TARGET,
    MACOS_MAC2_PROFILE,
    program,
    driver,
  );

  await transport.perform(program);

  const performCalls = calls.filter(
    (call): call is readonly ["perform", readonly unknown[]] =>
      Array.isArray(call) && call[0] === "perform" && Array.isArray(call[1]),
  );
  assert.equal(performCalls.length, 4);
  assert.deepEqual(
    performCalls.map(([, sources]) =>
      sources.flatMap((source) => {
        assert.ok(source !== null && typeof source === "object");
        const actions = (source as Readonly<Record<string, unknown>>).actions;
        assert.ok(Array.isArray(actions));
        return actions;
      }),
    ),
    [
      [
        {
          type: "pointerMove",
          origin: "viewport",
          x: 10,
          y: 20,
          duration: 120,
        },
      ],
      [
        {
          type: "pointerMove",
          origin: "viewport",
          x: 10,
          y: 20,
          duration: 10,
        },
        { type: "pointerDown", button: 0 },
      ],
      [
        {
          type: "pointerMove",
          origin: "viewport",
          x: 30,
          y: 40,
          duration: 240,
        },
      ],
      [
        {
          type: "pointerMove",
          origin: "viewport",
          x: 30,
          y: 40,
          duration: 10,
        },
        { type: "pointerUp", button: 0 },
      ],
    ],
  );
  assert.equal(
    performCalls.some(([, sources]) =>
      sources.some((source) => {
        assert.ok(source !== null && typeof source === "object");
        const actions = (source as Readonly<Record<string, unknown>>).actions;
        return (
          Array.isArray(actions) &&
          actions.some(
            (action) =>
              action !== null &&
              typeof action === "object" &&
              (action as Readonly<Record<string, unknown>>).type === "pause",
          )
        );
      }),
    ),
    false,
  );
  assert.deepEqual(
    calls.filter((call) => Array.isArray(call) && call[0] !== "perform"),
    [["pause", 400], ["pause", 50], ["release"]],
  );
});

test("Mac2 rejects a pointer button without a prior canonical pointer position before driver access", async () => {
  const program = createInputProgram("button-without-position", [
    inputTick([pointerDown("left")]),
    inputTick([pointerUp("left")]),
  ]);
  const calls: string[] = [];
  const transport = createInputProgramTransport(
    MACOS_TARGET,
    MACOS_MAC2_PROFILE,
    program,
    browserDriver({
      async performActions() {
        calls.push("perform");
      },
      async pause() {
        calls.push("pause");
      },
      async releaseActions() {
        calls.push("release");
      },
    }),
  );

  await assert.rejects(
    transport.perform(program),
    /Mac2 pointer button.*prior pointerMove/i,
  );
  assert.deepEqual(calls, []);
});

test("Mac2 releases exactly once when a primed pointer button call fails", async () => {
  const primary = new Error("primed pointerDown failed");
  const program = createInputProgram("primed-button-failure", [
    inputTick([pointerMove(viewportPoint(10, 20))]),
    inputTick([pointerDown("left")]),
    inputTick([pointerUp("left")]),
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
        if (performCalls === 2) throw primary;
      },
      async pause() {
        calls.push("pause");
      },
      async releaseActions() {
        calls.push("release");
      },
    }),
  );

  await assert.rejects(
    transport.perform(program),
    (error: unknown) => error === primary,
  );
  assert.deepEqual(calls, ["perform:1", "perform:2", "release"]);
});

test("embedded macOS sends one encoded pointer program and leaves timing and cleanup to the native service", async () => {
  clearActionTrace();
  const program = createInputProgram("embedded-native-pointer", [
    inputTick([pointerMove(viewportPoint(10, 20))], 120),
    inputTick([pointerMove(viewportPoint(30, 40))], 240),
  ]);
  const calls: unknown[] = [];
  const nativeDispatchLog = [
    "delivery=window-send-event phase=Down responder=WKWebView eventDispatched=true",
  ];
  const transport = createMacosEmbeddedInputTransport(
    browserDriver({
      async glazePerformNativePointer(
        request: unknown,
      ): Promise<NativePerformSuccess> {
        calls.push(request);
        return {
          status: "success",
          protocolVersion: NATIVE_POINTER_PROTOCOL_VERSION,
          command: "perform",
          programId: program.id,
          executedEventCount: 2,
          elapsedDurationMs: 360,
          finalPointerState: {
            position: { x: 30, y: 40 },
            pressedButtons: [],
          },
          nativeDispatchLog,
        };
      },
      async glazeReleaseNativePointer() {
        calls.push("unexpected-release");
      },
    }),
  );

  await performInputProgram(transport, program);

  assert.equal(transport.key, "macos-native-pointer");
  assert.deepEqual(calls, [encodeNativePointerProgram(program)]);
  const [entry] = readActionTrace();
  assert.deepEqual(
    entry !== undefined && "sources" in entry
      ? entry.nativeDispatchLog
      : undefined,
    nativeDispatchLog,
  );
});

test("embedded native transport preserves primary failure identity and forwards service cleanup evidence to the action trace", async () => {
  clearActionTrace();
  const performFailure = Object.preventExtensions(
    new Error("native perform failed", { cause: "existing cause" }),
  );
  const cleanupFailure = new Error("native cleanup failed");
  const serviceBrowser = new NativeDualFailureServiceBrowser(
    performFailure,
    cleanupFailure,
  );
  new GlazeNativePointerService().before({}, [], serviceBrowser);
  const transport = createMacosEmbeddedInputTransport(
    browserDriver({
      async glazePerformNativePointer(request: unknown) {
        return await serviceBrowser.perform(request);
      },
    }),
  );
  const program = createInputProgram("native-dual-failure", [
    inputTick([pointerMove(viewportPoint(10, 20))]),
  ]);

  await assert.rejects(
    performInputProgram(transport, program),
    (error: unknown) => error === performFailure,
  );

  assert.equal(performFailure.cause, "existing cause");
  const [entry] = readActionTrace();
  assert.deepEqual(entry?.error, {
    name: "Error",
    message: "native perform failed",
  });
  assert.deepEqual(
    entry !== undefined && "sources" in entry ? entry.cleanupError : undefined,
    {
      name: "Error",
      message: "native cleanup failed",
    },
  );
  assert.deepEqual(serviceBrowser.invokeCalls, [
    "plugin:glaze-e2e-native-pointer|capabilities",
    "plugin:glaze-e2e-native-pointer|perform",
    "plugin:glaze-e2e-native-pointer|release_all",
  ]);
});

for (const createFixture of [webFixture, macosFixture, mac2Fixture]) {
  test(`${createFixture().label} releases after perform failure and preserves the primary error`, async () => {
    const primary = new Error("perform failed");
    const fixture = createFixture({ performError: primary });

    await assert.rejects(
      fixture.transport.perform(allSourceProgram()),
      (error: unknown) => error === primary,
    );
    assert.equal(
      fixture.calls.filter((call) => (call as unknown[])[0] === "release")
        .length,
      1,
    );
  });

  test(`${createFixture().label} surfaces release failure after successful perform`, async () => {
    const release = new Error("release failed");
    const fixture = createFixture({ releaseError: release });

    await assert.rejects(
      fixture.transport.perform(allSourceProgram()),
      (error: unknown) => error === release,
    );
  });

  test(`${createFixture().label} keeps Error perform failure primary with queryable release evidence`, async () => {
    const primary = new Error("perform failed");
    const release = new Error("release failed");
    const fixture = createFixture({
      performError: primary,
      releaseError: release,
    });
    const attempt = createInputReleaseFailureAttempt();

    await assert.rejects(
      fixture.transport.perform(allSourceProgram(), attempt),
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
  const originalCause = new Error("existing cause");
  const primary = new Error("perform failed", { cause: originalCause });
  const release = new Error("release failed");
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

test("non-extensible and hostile-cause Errors remain primary with safe cleanup evidence", async () => {
  const nonExtensible = Object.preventExtensions(new Error("sealed perform"));
  const hostileCause = new Error("hostile cause");
  Object.defineProperty(hostileCause, "cause", {
    get() {
      throw new Error("cause getter must not be read");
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

test("primitive perform failures with cleanup failures are normalized with both values", async () => {
  const primary = "primitive perform";
  const release = new Error("release failed");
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

test("a non-Error perform failure is rethrown exactly when cleanup succeeds", async () => {
  const primary = { code: "perform-only" };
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

test("concurrent attempts that reuse one Error retain only their own cleanup evidence", async () => {
  const firstAttempt = createInputReleaseFailureAttempt();
  const secondAttempt = createInputReleaseFailureAttempt();
  const primary = new Error("shared concurrent primary");
  const firstCleanup = new Error("first cleanup");
  const secondCleanup = new Error("second cleanup");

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
  assert.equal(first.status, "rejected");
  assert.equal(second.status, "rejected");
  if (first.status === "rejected" && second.status === "rejected") {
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

test("web context validation fails before perform and does not release", async () => {
  for (const fixture of [
    webFixture({ isBidi: false }),
    webFixture({ contexts: [] }),
    webFixture({ contexts: ["one", "two"] }),
  ]) {
    await assert.rejects(fixture.transport.perform(allSourceProgram()));
    assert.equal(
      fixture.calls.some((call) =>
        ["perform", "release"].includes(String((call as unknown[])[0])),
      ),
      false,
    );
  }
});

test("missing driver commands fail before a perform attempt and do not release", async () => {
  let webReleases = 0;
  const web = createWebInputTransport(
    browserDriver({
      isBidi: true,
      async browsingContextGetTree() {
        return { contexts: [{ context: "top" }] };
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
