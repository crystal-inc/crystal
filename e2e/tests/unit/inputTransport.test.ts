import assert from "node:assert/strict";
import test from "node:test";

import {
  SEQUENCE_TRANSPORTS,
  createInputSequenceTransport,
  type InputSequenceTransportFactory,
  type SequenceInputAdapterKey,
} from "../../harness/core/inputTransport.js";
import {
  compileInputSequence,
  keyDown,
  keyUp,
  pointerMove,
  tick,
  viewportPoint,
  wheelScroll,
  type InputSequence,
} from "../../harness/core/inputSequence.js";
import { createMacosInputTransport } from "../../harness/core/macosInputTransport.js";
import {
  CapabilityUnavailableError,
  IOS_TARGET,
  MACOS_TARGET,
  WEB_TARGET,
  type E2ETarget,
} from "../../harness/core/target.js";
import { createWebInputTransport } from "../../harness/core/webInputTransport.js";

function browserDriver(driver: object): WebdriverIO.Browser {
  return driver as unknown as WebdriverIO.Browser;
}

function allSourceSequence(): InputSequence {
  return compileInputSequence("all-sources", [
    tick(
      keyDown("Shift"),
      pointerMove(viewportPoint(10, 20), 120),
      wheelScroll(viewportPoint(30, 40), 5, -8, 100),
    ),
    tick(keyUp("Shift")),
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

test("sequence transport registry is total only for eligible adapter keys", () => {
  const total: Readonly<
    Record<SequenceInputAdapterKey, InputSequenceTransportFactory>
  > = SEQUENCE_TRANSPORTS;

  assert.deepEqual(Object.keys(total).sort(), ["macos-w3c", "web-bidi"]);
  assert.equal(total["web-bidi"], createWebInputTransport);
  assert.equal(total["macos-w3c"], createMacosInputTransport);
  assert.equal(Reflect.get(total, "appium-touch"), undefined);

  if (false) {
    // @ts-expect-error appium-touch has no whole-sequence transport.
    const _unsupportedKey: SequenceInputAdapterKey = "appium-touch";
    // @ts-expect-error the registry must not provide an appium fallback.
    total["appium-touch"];
  }
});

test("resolves every web sequence capability once and selects one transport", async () => {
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
  const sequence = allSourceSequence();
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

  const transport = createInputSequenceTransport(target, sequence, driver);

  assert.equal(transport.key, "web-bidi");
  assert.deepEqual(checks, ["pointer", "keyboard", "scrollWheel"]);
  await transport.perform(sequence);
  assert.equal(calls.length, 2);
});

test("selects one macOS transport for a whole multi-source sequence", async () => {
  const sequence = allSourceSequence();
  const calls: unknown[] = [];
  const transport = createInputSequenceTransport(
    MACOS_TARGET,
    sequence,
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
  await transport.perform(sequence);
  assert.deepEqual(calls, [sequence.sources, "release"]);
});

test("fails unsupported and unregistered capabilities before driver access", () => {
  const keyboard = compileInputSequence("keyboard", [
    tick(keyDown("A")),
    tick(keyUp("A")),
  ]);
  const pointer = compileInputSequence("pointer", [
    tick(pointerMove(viewportPoint(1, 2))),
  ]);

  for (const [sequence, check] of [
    [
      keyboard,
      (error: unknown) =>
        error instanceof CapabilityUnavailableError &&
        error.capability === "keyboard",
    ],
    [pointer, (error: unknown) => /appium-touch.*sequence transport/i.test(String(error))],
  ] as const) {
    const recording = inaccessibleDriver();
    assert.throws(
      () => createInputSequenceTransport(IOS_TARGET, sequence, recording.driver),
      check,
    );
    assert.deepEqual(recording.accesses, []);
  }
});

test("rejects mixed adapter keys without splitting or accessing the driver", () => {
  const sequence = compileInputSequence("mixed", [
    tick(keyDown("Shift"), pointerMove(viewportPoint(1, 2))),
    tick(keyUp("Shift")),
  ]);
  const ids = [WEB_TARGET.id, MACOS_TARGET.id];
  const mixedTarget = {
    host: WEB_TARGET.host,
    os: WEB_TARGET.os,
    renderer: WEB_TARGET.renderer,
    supports: WEB_TARGET.supports,
    get id() {
      return ids.shift() ?? MACOS_TARGET.id;
    },
  } as unknown as Readonly<E2ETarget>;
  const recording = inaccessibleDriver();

  assert.throws(
    () => createInputSequenceTransport(mixedTarget, sequence, recording.driver),
    /different input adapter|single sequence transport/i,
  );
  assert.deepEqual(recording.accesses, []);
});

interface TransportFixture {
  readonly label: string;
  readonly key: SequenceInputAdapterKey;
  readonly calls: unknown[];
  readonly transport: ReturnType<typeof createWebInputTransport>;
  readonly performError?: Error;
  readonly releaseError?: Error;
}

function webFixture(options: {
  readonly performError?: Error;
  readonly releaseError?: Error;
  readonly contexts?: readonly string[];
  readonly isBidi?: boolean;
} = {}): TransportFixture {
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

function macosFixture(options: {
  readonly performError?: Error;
  readonly releaseError?: Error;
} = {}): TransportFixture {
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

test("web sends the raw whole sequence once then releases its context", async () => {
  const sequence = allSourceSequence();
  const fixture = webFixture();

  await fixture.transport.perform(sequence);

  assert.equal(fixture.transport.key, fixture.key);
  assert.deepEqual(fixture.calls, [
    ["tree", { maxDepth: 0 }],
    [
      "perform",
      { context: "web-context", actions: sequence.sources },
    ],
    ["release", { context: "web-context" }],
  ]);
});

test("macOS sends the raw whole sequence once then releases actions", async () => {
  const sequence = allSourceSequence();
  const fixture = macosFixture();

  await fixture.transport.perform(sequence);

  assert.equal(fixture.transport.key, fixture.key);
  assert.deepEqual(fixture.calls, [
    ["perform", sequence.sources],
    ["release"],
  ]);
});

for (const createFixture of [webFixture, macosFixture]) {
  test(`${createFixture().label} releases after perform failure and preserves the primary error`, async () => {
    const primary = new Error("perform failed");
    const fixture = createFixture({ performError: primary });

    await assert.rejects(
      fixture.transport.perform(allSourceSequence()),
      (error: unknown) => error === primary,
    );
    assert.equal(
      fixture.calls.filter((call) => (call as unknown[])[0] === "release").length,
      1,
    );
  });

  test(`${createFixture().label} surfaces release failure after successful perform`, async () => {
    const release = new Error("release failed");
    const fixture = createFixture({ releaseError: release });

    await assert.rejects(
      fixture.transport.perform(allSourceSequence()),
      (error: unknown) => error === release,
    );
  });

  test(`${createFixture().label} keeps perform failure primary and attaches release failure`, async () => {
    const primary = new Error("perform failed");
    const release = new Error("release failed");
    const fixture = createFixture({
      performError: primary,
      releaseError: release,
    });

    await assert.rejects(
      fixture.transport.perform(allSourceSequence()),
      (error: unknown) =>
        error === primary &&
        error instanceof Error &&
        error.cause === release,
    );
  });
}

test("web context validation fails before perform and does not release", async () => {
  for (const fixture of [
    webFixture({ isBidi: false }),
    webFixture({ contexts: [] }),
    webFixture({ contexts: ["one", "two"] }),
  ]) {
    await assert.rejects(fixture.transport.perform(allSourceSequence()));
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

  await assert.rejects(web.perform(allSourceSequence()), /inputPerformActions/i);
  await assert.rejects(macos.perform(allSourceSequence()), /performActions/i);
  assert.equal(webReleases, 0);
  assert.equal(macosReleases, 0);
});
