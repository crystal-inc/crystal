import assert from "node:assert/strict";
import test from "node:test";

import { _setGlobal } from "@wdio/globals";

import { PRIMARY_SUITES, e2eSpec, wdioSuitesForTarget } from "../../config/suites.js";
import {
  remoteRunRequested,
  resolveRemoteSession,
} from "../../config/remoteProvider.js";
import { clearActionTrace } from "../../harness/core/actionTrace.js";
import { REGISTERED_LOCATOR_OS } from "../../harness/core/element.js";
import { createInput } from "../../harness/core/input.js";
import {
  ANDROID_TARGET,
  E2E_OS_VALUES,
  IOS_TARGET,
  MACOS_TARGET,
  WEB_TARGET,
  currentTarget,
  requirePackagedAppPath,
  targetById,
} from "../../harness/core/target.js";

const BOUNDS = { x: 100, y: 200, width: 80, height: 40 } as const;

function withEnv(
  vars: Readonly<Record<string, string | undefined>>,
  run: () => void,
): void {
  const previous = new Map<string, string | undefined>();
  for (const [name, value] of Object.entries(vars)) {
    previous.set(name, process.env[name]);
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  try {
    run();
  } finally {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

interface RecordedStep {
  readonly kind: "move" | "down" | "up" | "pause" | "perform";
  readonly parameters?: Readonly<Record<string, unknown>>;
}

class RecordingTouchAction {
  readonly steps: RecordedStep[] = [];
  move(parameters: Readonly<Record<string, unknown>>): this {
    this.steps.push({ kind: "move", parameters });
    return this;
  }
  down(parameters: Readonly<Record<string, unknown>>): this {
    this.steps.push({ kind: "down", parameters });
    return this;
  }
  up(parameters: Readonly<Record<string, unknown>>): this {
    this.steps.push({ kind: "up", parameters });
    return this;
  }
  pause(duration: number): this {
    this.steps.push({ kind: "pause", parameters: { duration } });
    return this;
  }
  async perform(): Promise<void> {
    this.steps.push({ kind: "perform" });
  }
}

function installTouchBrowser(): {
  readonly actionCalls: Array<{
    readonly type: string;
    readonly options?: Readonly<Record<string, unknown>>;
  }>;
  readonly recorders: RecordingTouchAction[];
  readonly multiActions: RecordingTouchAction[][];
} {
  const actionCalls: Array<{
    readonly type: string;
    readonly options?: Readonly<Record<string, unknown>>;
  }> = [];
  const recorders: RecordingTouchAction[] = [];
  const multiActions: RecordingTouchAction[][] = [];

  _setGlobal(
    "browser",
    {
      action(type: string, options?: Readonly<Record<string, unknown>>) {
        actionCalls.push({ type, options });
        const recorder = new RecordingTouchAction();
        recorders.push(recorder);
        return recorder;
      },
      async actions(sources: RecordingTouchAction[]) {
        multiActions.push(sources);
      },
      async getElementRect() {
        return { x: 100, y: 200, width: 80, height: 40 };
      },
    },
    false,
  );

  return { actionCalls, recorders, multiActions };
}

// ── Step 1: target capability fields ─────────────────────────────────────────

test("ios/android targets pin host, os, renderer, touch input, and baseline", () => {
  assert.deepEqual(IOS_TARGET, {
    id: "ios-simulator",
    host: "native",
    os: "ios",
    renderer: "metal",
    input: "touch",
    baselineKey: "ios-simulator",
  });
  assert.deepEqual(ANDROID_TARGET, {
    id: "android-emulator",
    host: "native",
    os: "android",
    renderer: "skia-gl",
    input: "touch",
    baselineKey: "android-emulator",
  });
  assert.equal(Object.isFrozen(IOS_TARGET), true);
  assert.equal(Object.isFrozen(ANDROID_TARGET), true);
});

test("every target has a distinct baseline key and the new ids are registered", () => {
  const keys = [WEB_TARGET, MACOS_TARGET, IOS_TARGET, ANDROID_TARGET].map(
    (target) => target.baselineKey,
  );
  assert.equal(new Set(keys).size, 4);
  assert.equal(targetById("ios-simulator"), IOS_TARGET);
  assert.equal(targetById("android-emulator"), ANDROID_TARGET);
});

test("every os value has a registered locator strategy (a new os cannot skip one)", () => {
  // The `Record<E2ETarget["os"], LocatorStrategy>` registry already forces this
  // at compile time; this runtime check guards against a partial/ad-hoc registry
  // and keeps the two source lists in lockstep.
  assert.deepEqual(
    [...REGISTERED_LOCATOR_OS].sort(),
    [...E2E_OS_VALUES].sort(),
  );
  assert.deepEqual([...E2E_OS_VALUES].sort(), [
    "android",
    "ios",
    "macos",
    "web",
  ]);
});

test("currentTarget resolves the new touch targets from the environment", () => {
  withEnv({ GLAZE_E2E_TARGET: "ios-simulator" }, () => {
    assert.equal(currentTarget(), IOS_TARGET);
  });
  withEnv({ GLAZE_E2E_TARGET: "android-emulator" }, () => {
    assert.equal(currentTarget(), ANDROID_TARGET);
  });
});

// ── Step 1: fail-fast app-path reader ────────────────────────────────────────

test("the app-path reader throws naming the exact missing env var, and returns it when set", () => {
  withEnv({ GLAZE_IOS_APP: undefined }, () => {
    assert.throws(
      () => requirePackagedAppPath(IOS_TARGET),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /GLAZE_IOS_APP/);
        assert.match(error.message, /missing/);
        return true;
      },
    );
  });
  withEnv({ GLAZE_IOS_APP: "  " }, () => {
    assert.throws(() => requirePackagedAppPath(IOS_TARGET), /GLAZE_IOS_APP.*empty/);
  });
  withEnv({ GLAZE_IOS_APP: "/build/glaze.app" }, () => {
    assert.equal(requirePackagedAppPath(IOS_TARGET), "/build/glaze.app");
  });

  withEnv({ GLAZE_ANDROID_APP: undefined }, () => {
    assert.throws(() => requirePackagedAppPath(ANDROID_TARGET), /GLAZE_ANDROID_APP/);
  });
  withEnv({ GLAZE_ANDROID_APP: "/build/glaze.apk" }, () => {
    assert.equal(requirePackagedAppPath(ANDROID_TARGET), "/build/glaze.apk");
  });
});

test("a missing mobile artifact never affects a mouse-keyboard target", () => {
  withEnv({ GLAZE_IOS_APP: undefined, GLAZE_ANDROID_APP: undefined }, () => {
    // Web/macOS never read a mobile app-path env var, so their reader rejects
    // the request outright rather than depending on the (missing) variable.
    assert.throws(
      () => requirePackagedAppPath(WEB_TARGET),
      /does not read its app path/,
    );
    assert.throws(
      () => requirePackagedAppPath(MACOS_TARGET),
      /does not read its app path/,
    );
  });
});

// ── Step 3: touch binding behind the shared gesture API ──────────────────────

test("createInput binds a touch target to touch pointer taps mirroring the mouse trace", async () => {
  clearActionTrace();
  const { actionCalls, recorders } = installTouchBrowser();
  const input = createInput(IOS_TARGET);

  await input.clickBounds(BOUNDS);

  assert.deepEqual(actionCalls, [
    { type: "pointer", options: { parameters: { pointerType: "touch" } } },
  ]);
  assert.deepEqual(recorders[0]?.steps, [
    { kind: "move", parameters: { origin: "viewport", x: 140, y: 220, duration: 2 } },
    { kind: "down", parameters: { button: 0 } },
    { kind: "up", parameters: { button: 0 } },
    { kind: "perform" },
  ]);
});

test("createInput touch drag emits a touch pointer drag mirroring the mouse trace", async () => {
  clearActionTrace();
  const { actionCalls, recorders } = installTouchBrowser();
  const input = createInput(ANDROID_TARGET);

  await input.dragBoundsBy(BOUNDS, { x: 120, y: 80 });

  assert.deepEqual(actionCalls, [
    { type: "pointer", options: { parameters: { pointerType: "touch" } } },
  ]);
  assert.deepEqual(recorders[0]?.steps, [
    { kind: "move", parameters: { origin: "viewport", x: 140, y: 220, duration: 2 } },
    { kind: "down", parameters: { button: 0 } },
    { kind: "move", parameters: { origin: "viewport", x: 260, y: 300, duration: 300 } },
    { kind: "up", parameters: { button: 0 } },
    { kind: "perform" },
  ]);
});

test("createInput touch pinch drives two synchronized touch fingers", async () => {
  const { actionCalls, recorders, multiActions } = installTouchBrowser();
  const input = createInput(IOS_TARGET);

  await input.pinch(BOUNDS); // center (140,220), scale 0.5 → endSpread 40

  assert.deepEqual(actionCalls, [
    {
      type: "pointer",
      options: { id: "glaze-touch", parameters: { pointerType: "touch" } },
    },
    {
      type: "pointer",
      options: { id: "glaze-touch-2", parameters: { pointerType: "touch" } },
    },
  ]);
  // Both fingers ran through one synchronized multi-action; neither performed alone.
  assert.equal(multiActions.length, 1);
  assert.equal(multiActions[0]?.length, 2);
  assert.deepEqual(recorders[0]?.steps, [
    { kind: "move", parameters: { origin: "viewport", x: 60, y: 220, duration: 2 } },
    { kind: "down", parameters: { button: 0 } },
    { kind: "move", parameters: { origin: "viewport", x: 100, y: 220, duration: 300 } },
    { kind: "up", parameters: { button: 0 } },
  ]);
  assert.deepEqual(recorders[1]?.steps, [
    { kind: "move", parameters: { origin: "viewport", x: 220, y: 220, duration: 2 } },
    { kind: "down", parameters: { button: 0 } },
    { kind: "move", parameters: { origin: "viewport", x: 180, y: 220, duration: 300 } },
    { kind: "up", parameters: { button: 0 } },
  ]);
});

// ── Config scaffold: touch targets resolve the shared suites ─────────────────

test("a touch target resolves the shared suites and skips the macOS-only native suite", () => {
  const suites = wdioSuitesForTarget(IOS_TARGET);

  assert.ok(Array.isArray(suites.editor) && suites.editor.length > 0);
  assert.ok(Array.isArray(suites.smoke) && suites.smoke.length > 0);
  assert.ok(Array.isArray(suites.full) && suites.full.length > 0);
  assert.equal(
    Object.prototype.hasOwnProperty.call(suites, "native"),
    false,
    "a mobile target must not pick up the macOS OS-shell native suite",
  );

  const nativeGlob = e2eSpec(`${PRIMARY_SUITES.native.dir}/**/*.e2e.ts`);
  assert.ok(
    !(suites.full ?? []).includes(nativeGlob),
    "a mobile target's full must not include the native glob",
  );

  // Android resolves the same way.
  assert.equal(
    Object.prototype.hasOwnProperty.call(wdioSuitesForTarget(ANDROID_TARGET), "native"),
    false,
  );
});

// ── Step 5: remote provider is session config only ───────────────────────────

test("no remote provider means local: resolveRemoteSession is null and free", () => {
  assert.equal(remoteRunRequested({}), false);
  assert.equal(resolveRemoteSession({}), null);
});

test("a requested remote run fails naming the exact missing credential", () => {
  assert.equal(remoteRunRequested({ GLAZE_REMOTE_PROVIDER: "browserstack" }), true);
  assert.throws(
    () => resolveRemoteSession({ GLAZE_REMOTE_PROVIDER: "browserstack" }),
    /GLAZE_REMOTE_USER/,
  );
  assert.throws(
    () =>
      resolveRemoteSession({
        GLAZE_REMOTE_PROVIDER: "browserstack",
        GLAZE_REMOTE_USER: "u",
        GLAZE_REMOTE_KEY: "k",
      }),
    /GLAZE_REMOTE_HOST/,
  );
});

test("a fully configured remote run maps into a WDIO session config", () => {
  const session = resolveRemoteSession({
    GLAZE_REMOTE_PROVIDER: "browserstack",
    GLAZE_REMOTE_USER: "user-1",
    GLAZE_REMOTE_KEY: "secret-key",
    GLAZE_REMOTE_HOST: "hub.example.com",
    GLAZE_REMOTE_TUNNEL: "tunnel-7",
    GLAZE_REMOTE_BUILD: "build-42",
    GLAZE_REMOTE_APP_URL: "bs://uploaded-app",
  });

  assert.ok(session);
  assert.deepEqual(session.connection, {
    protocol: "https",
    hostname: "hub.example.com",
    port: 443,
    path: "/wd/hub",
    user: "user-1",
    key: "secret-key",
  });
  assert.equal(session.appOverride, "bs://uploaded-app");
  assert.deepEqual(session.capabilities, {
    "glaze:remoteOptions": { build: "build-42", tunnelIdentifier: "tunnel-7" },
  });
});

test("remote capabilities JSON is merged, and malformed JSON fails naming the var", () => {
  const session = resolveRemoteSession({
    GLAZE_REMOTE_PROVIDER: "saucelabs",
    GLAZE_REMOTE_USER: "u",
    GLAZE_REMOTE_KEY: "k",
    GLAZE_REMOTE_HOST: "ondemand.saucelabs.com",
    GLAZE_REMOTE_PORT: "80",
    GLAZE_REMOTE_PROTOCOL: "http",
    GLAZE_REMOTE_CAPABILITIES: JSON.stringify({ "sauce:options": { region: "eu" } }),
  });
  assert.ok(session);
  assert.equal(session.connection.protocol, "http");
  assert.equal(session.connection.port, 80);
  assert.deepEqual(session.capabilities, {
    "sauce:options": { region: "eu" },
  });

  assert.throws(
    () =>
      resolveRemoteSession({
        GLAZE_REMOTE_PROVIDER: "saucelabs",
        GLAZE_REMOTE_USER: "u",
        GLAZE_REMOTE_KEY: "k",
        GLAZE_REMOTE_HOST: "h",
        GLAZE_REMOTE_CAPABILITIES: "{not-json",
      }),
    /GLAZE_REMOTE_CAPABILITIES/,
  );
});

// ── Non-regression: the current-product targets are untouched ────────────────

test("the existing web/macOS targets and their suite taxonomy are unaffected", () => {
  assert.deepEqual(WEB_TARGET, {
    id: "web-chromium-wasm",
    host: "web",
    os: "web",
    renderer: "wasm",
    input: "mouse-keyboard",
    baselineKey: "web-chromium-wasm",
  });
  assert.equal(MACOS_TARGET.input, "mouse-keyboard");
  assert.equal(MACOS_TARGET.renderer, "metal");

  const web = wdioSuitesForTarget(WEB_TARGET);
  const macos = wdioSuitesForTarget(MACOS_TARGET);
  assert.equal(Object.prototype.hasOwnProperty.call(web, "native"), false);
  assert.ok(Array.isArray(macos.native) && macos.native.length > 0);
});
