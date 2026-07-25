import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createInputProgramTransport } from "../../../../harness/core/input/transport/transport.ts";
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
  pointerMove,
  viewportPoint,
  wheelScroll,
  type InputProgram,
} from "../../../../harness/core/input/program.ts";
import { encodeW3cInputProgram } from "../../../../harness/core/input/encoding/w3c.ts";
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
  for (const file of ["web.ts", "macos.ts"]) {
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

test("selects one macOS transport for a whole multi-source program", async () => {
  const program = allSourceProgram();
  const calls: unknown[] = [];
  const transport = createInputProgramTransport(
    MACOS_TARGET,
    MACOS_MAC2_PROFILE,
    program,
    browserDriver({
      async performActions(sources: unknown) {
        calls.push(sources);
      },
      async releaseActions() {
        calls.push("release");
      },
    }),
  );

  assert.equal(transport.key, "macos-w3c");
  await transport.perform(program);
  assert.deepEqual(calls, [encodeW3cInputProgram(program), "release"]);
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

test("rejects mixed adapter keys without splitting or accessing the driver", () => {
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
    /different input adapter|single program transport/i,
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

for (const createFixture of [webFixture, macosFixture]) {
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
