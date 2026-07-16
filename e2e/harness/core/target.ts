import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface E2ETarget {
  id:
    | "web-chromium-wasm"
    | "macos-metal"
    | "ios-simulator"
    | "android-emulator";
  host: "web" | "native";
  os: "web" | "macos" | "ios" | "android";
  /**
   * The product rendering backend. `wasm` = render-core over WebGL (web);
   * `metal` = render-core native over Metal (macOS AND iOS share this backend).
   * `skia-gl` is a PLACEHOLDER for the not-yet-built Android render-core backend
   * — revise it the moment an Android product renderer ships (there is no
   * Android product host today; see `packagedAppPath`).
   */
  renderer: "wasm" | "metal" | "skia-gl";
  input: "mouse-keyboard" | "touch";
  baselineKey:
    | "web-chromium-wasm"
    | "macos-metal"
    | "ios-simulator"
    | "android-emulator";
}

/**
 * A capability a target may or may not expose. Grows as new interaction modes
 * (multi-touch, stylus, …) and host integrations (the native OS shell) are
 * added; each primitive that needs one gates on the binding/host that provides
 * it rather than branching on the target itself.
 *
 * `multiTouch` and `scrollWheel` are input-binding capabilities — the touch
 * binding (`touch.ts`) provides `multiTouch` (pinch/rotate) but not `scrollWheel`
 * (a finger has no scroll wheel), while the mouse-keyboard bindings provide
 * `scrollWheel` but not `multiTouch`. So a pinch on a mouse target and a wheel
 * on a touch target BOTH fail loudly with the SAME `CapabilityUnavailableError`
 * shape rather than one throwing a plain `Error`. The remaining members are
 * native OS-shell capabilities the macOS (`native.ts`) extensions require — a
 * web or mobile target exposes none of them, so each native primitive fails
 * loudly with `CapabilityUnavailableError` instead of pretending the OS surface
 * exists.
 */
export type Capability =
  | "multiTouch"
  | "scrollWheel"
  | "nativeWindow"
  | "nativeMenu"
  | "nativeClipboard"
  | "nativeDialog"
  | "deepLink"
  | "permissionPrompt";

/**
 * Thrown when a scenario asks for a capability the current target cannot honor.
 * Never silently emulated — e.g. a multi-touch pinch on a mouse-keyboard target
 * fails loudly instead of being faked with mouse input.
 */
export class CapabilityUnavailableError extends Error {
  readonly capability: Capability;
  readonly targetId: string;

  constructor(capability: Capability, targetId: string) {
    super(
      `Capability ${JSON.stringify(capability)} is unavailable on target ${JSON.stringify(targetId)}`,
    );
    this.name = "CapabilityUnavailableError";
    this.capability = capability;
    this.targetId = targetId;
  }
}

/**
 * The complete, order-stable runtime enumeration of `E2ETarget["os"]`. Derived
 * from a `Record<E2ETarget["os"], true>` so adding an os to the union WITHOUT
 * adding it here is a compile error — the single source registries key off (the
 * locator-strategy registry in `element.ts`, and this file's target set) are
 * checked against it at runtime, so a new os can't slip in half-wired.
 */
const E2E_OS_PRESENCE: Record<E2ETarget["os"], true> = {
  web: true,
  macos: true,
  ios: true,
  android: true,
};

export const E2E_OS_VALUES: readonly E2ETarget["os"][] = Object.freeze(
  Object.keys(E2E_OS_PRESENCE) as E2ETarget["os"][],
);

export const WEB_TARGET: Readonly<E2ETarget> = Object.freeze({
  id: "web-chromium-wasm",
  host: "web",
  os: "web",
  renderer: "wasm",
  input: "mouse-keyboard",
  baselineKey: "web-chromium-wasm",
});

export const MACOS_TARGET: Readonly<E2ETarget> = Object.freeze({
  id: "macos-metal",
  host: "native",
  os: "macos",
  renderer: "metal",
  input: "mouse-keyboard",
  baselineKey: "macos-metal",
});

/**
 * iOS simulator target. Runs the SAME shared editor scenarios as web/macOS
 * through touch input (`input: 'touch'`), against the render-core native Metal
 * backend (identical renderer key to macOS — same product code path). Its
 * packaged `.app` path is DERIVED from the deterministic simulator build-output
 * location (`packagedAppPath`), failing fast when the artifact is absent.
 */
export const IOS_TARGET: Readonly<E2ETarget> = Object.freeze({
  id: "ios-simulator",
  host: "native",
  os: "ios",
  renderer: "metal",
  input: "touch",
  baselineKey: "ios-simulator",
});

/**
 * Android emulator target. Same shared scenarios through touch input. NOTE: no
 * Android product renderer exists yet, so `renderer: 'skia-gl'` is an explicit
 * PLACEHOLDER (documented on `E2ETarget.renderer`) to be revised when an Android
 * product host ships. Its packaged app path is DERIVED from the deterministic
 * emulator build-output location (`packagedAppPath`).
 */
export const ANDROID_TARGET: Readonly<E2ETarget> = Object.freeze({
  id: "android-emulator",
  host: "native",
  os: "android",
  renderer: "skia-gl",
  input: "touch",
  baselineKey: "android-emulator",
});

const TARGETS_BY_ID: ReadonlyMap<string, Readonly<E2ETarget>> = new Map<
  string,
  Readonly<E2ETarget>
>([
  [WEB_TARGET.id, WEB_TARGET],
  [MACOS_TARGET.id, MACOS_TARGET],
  [IOS_TARGET.id, IOS_TARGET],
  [ANDROID_TARGET.id, ANDROID_TARGET],
]);

export function targetById(id: string): Readonly<E2ETarget> | undefined {
  return TARGETS_BY_ID.get(id);
}

// ── Active target ────────────────────────────────────────────────────────────
//
// "Which target this run drives" is a CONFIG concern, not an environment one:
// each `wdio.<target>.ts` is already target-specific, so it DECLARES its target
// by registering it here (via `configureTarget`) at config construction. Both
// the launcher and every spec worker import the target config before running,
// so the module-level active target is set in whichever process later calls
// `currentTarget()`. There is no cross-process channel and no env var.

let activeTarget: Readonly<E2ETarget> | undefined;

/**
 * Register the target this WDIO run drives. Called from the target-specific
 * config at construction time. The passed OBJECT is the single source of truth —
 * no id round-trip, no environment cross-check.
 */
export function setActiveTarget(target: Readonly<E2ETarget>): void {
  activeTarget = target;
}

/**
 * Register `target` as active and return it — the one call a target config
 * makes: `const target = configureTarget(WEB_TARGET)`.
 */
export function configureTarget(
  target: Readonly<E2ETarget>,
): Readonly<E2ETarget> {
  setActiveTarget(target);
  return target;
}

/**
 * The target the current run drives. Valid ONLY inside a WDIO run, after the
 * target config has registered itself (`configureTarget`/`setActiveTarget`).
 * Throws a clear error when no target is active so a stray call outside a run
 * fails loudly instead of silently defaulting.
 */
export function currentTarget(): Readonly<E2ETarget> {
  if (activeTarget === undefined) {
    throw new Error(
      "No active E2E target: the target-specific WDIO config must call configureTarget()/setActiveTarget() before currentTarget() is used. currentTarget() is only valid inside a WDIO run.",
    );
  }
  return activeTarget;
}

// ── Packaged-native app path ─────────────────────────────────────────────────
//
// A packaged-native target's application bundle is produced out-of-band by that
// target's e2e build script, but its LOCATION is fixed by the toolchain — a
// deterministic path under the monorepo build output. So it is DERIVED here from
// the repo root + build mode, never passed in and never read from an env var.

const E2E_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const REPO_ROOT = resolve(E2E_ROOT, "..");

/** Which build the app-path resolves — the config passes this deliberately. */
export type BuildMode = "debug" | "release";

/**
 * Relative-to-repo-root build-output location of each packaged-native target's
 * app bundle, as a function of the build mode.
 *
 * - `macos-metal`: the Tauri bundle. VERIFIED against apps-native +
 *   `e2e:build:macos` (`cargo tauri build --debug` →
 *   `target/debug/bundle/macos/glaze.app`).
 * - `ios-simulator` / `android-emulator`: best-effort, **UNVERIFIED**. No
 *   product host is built for either yet (see `E2ETarget.renderer`), so these
 *   are the EXPECTED Tauri `gen/{apple,android}` output locations — confirm and
 *   correct them the moment a mobile product host actually ships.
 *
 * INTENTIONALLY `Partial` (unlike a compile-total `Record<E2ETarget["id"], …>`):
 * a non-native os (web) has NO packaged application bundle — it is served as
 * static `dist` — so the missing `web-chromium-wasm` row is correct, not a gap.
 * The contract is enforced at RUNTIME instead — `requirePackagedApp` /
 * `packagedAppPath` throw naming the target when one with no bundle is asked for
 * a path.
 */
const PACKAGED_APP_BUILD_OUTPUT = {
  "macos-metal": (mode: BuildMode) =>
    `apps/native/src-tauri/target/${mode}/bundle/macos/glaze.app`,
  // UNVERIFIED — expected Xcode simulator product path for a Tauri iOS build.
  "ios-simulator": (mode: BuildMode) =>
    `apps/native/src-tauri/gen/apple/build/Build/Products/${mode === "debug" ? "Debug" : "Release"}-iphonesimulator/glaze.app`,
  // UNVERIFIED — expected Gradle APK output for a Tauri Android build.
  "android-emulator": (mode: BuildMode) =>
    `apps/native/src-tauri/gen/android/app/build/outputs/apk/universal/${mode}/app-universal-${mode}.apk`,
} as const satisfies Partial<Record<E2ETarget["id"], (mode: BuildMode) => string>>;

export type PackagedNativeTargetId = keyof typeof PACKAGED_APP_BUILD_OUTPUT;

const PACKAGED_NATIVE_TARGET_IDS = Object.keys(
  PACKAGED_APP_BUILD_OUTPUT,
) as PackagedNativeTargetId[];

/**
 * The e2e build script that produces each packaged-native target's bundle —
 * named in the fail-fast error so an absent artifact tells you exactly what to
 * run. iOS/android scripts don't exist yet (no product host); named for when
 * they do (see the UNVERIFIED note on `PACKAGED_APP_BUILD_OUTPUT`).
 */
const PACKAGED_APP_BUILD_SCRIPT: Record<PackagedNativeTargetId, string> = {
  "macos-metal": "pnpm e2e:build:macos",
  "ios-simulator": "pnpm e2e:build:ios",
  "android-emulator": "pnpm e2e:build:android",
};

export function isPackagedNativeTarget(
  target: Readonly<E2ETarget>,
): target is Readonly<E2ETarget> & { id: PackagedNativeTargetId } {
  return (PACKAGED_NATIVE_TARGET_IDS as readonly string[]).includes(target.id);
}

export interface PackagedAppPathOptions {
  readonly mode: BuildMode;
}

/**
 * Resolve a packaged-native target's app-bundle path from the deterministic
 * build-output location. PURE — path arithmetic only, no filesystem access.
 * Throws for a target that has no packaged bundle (e.g. web, which is served as
 * static `dist` and has no binary).
 */
export function packagedAppPath(
  target: Readonly<E2ETarget>,
  { mode }: PackagedAppPathOptions,
): string {
  if (!isPackagedNativeTarget(target)) {
    throw new Error(
      `Target ${JSON.stringify(target.id)} has no packaged application bundle; only packaged-native targets (${PACKAGED_NATIVE_TARGET_IDS.join(", ")}) resolve one`,
    );
  }
  return resolve(REPO_ROOT, PACKAGED_APP_BUILD_OUTPUT[target.id](mode));
}

export interface RequirePackagedAppOptions extends PackagedAppPathOptions {
  /** Existence probe; injected in tests. Defaults to a real filesystem check. */
  readonly exists?: (path: string) => boolean;
}

/**
 * Resolve the packaged app path AND fail fast when the artifact is absent on
 * disk — throwing an error that names the expected path AND the build script to
 * run. Called from the target config's `onPrepare` hook (before Appium starts),
 * so a missing build surfaces as an actionable message instead of an opaque
 * driver error mid-session. Replaces the old "missing env var" fail-fast.
 */
export function requirePackagedApp(
  target: Readonly<E2ETarget>,
  { mode, exists = existsSync }: RequirePackagedAppOptions,
): string {
  if (!isPackagedNativeTarget(target)) {
    // Delegates the canonical "no packaged bundle" throw (e.g. web).
    return packagedAppPath(target, { mode });
  }
  const path = packagedAppPath(target, { mode });
  if (!exists(path)) {
    throw new Error(
      `Packaged ${target.os} app for target ${JSON.stringify(target.id)} was not found at ${path}. Build it first with \`${PACKAGED_APP_BUILD_SCRIPT[target.id]}\` before starting the ${target.id} e2e run.`,
    );
  }
  return path;
}
