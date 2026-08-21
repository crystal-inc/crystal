import { statSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export type HarnessCapability =
  | "accessibility"
  | "pointer"
  | "touch"
  | "keyboard"
  | "multiTouch"
  | "scrollWheel"
  | "canvasPan"
  | "fileImport"
  | "visualComparison"
  | "webPageExecution"
  | "sessionLifecycle"
  | "failureEvidence"
  | "macosShell"
  | "nativeWindow"
  | "nativeMenu"
  | "nativeClipboard"
  | "nativeDialog"
  | "deepLink"
  | "permissionPrompt";

interface TargetDefinition {
  readonly id: string;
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
  readonly supports: readonly HarnessCapability[];
}

/**
 * Freeze a target together with its capability set while retaining every literal
 * field. `E2ETarget` is derived from the resulting registry, so its identity
 * fields form a discriminated union instead of an independently mixable product.
 */
function defineTarget<const Target extends TargetDefinition>(
  target: Target,
): Readonly<Target> {
  return Object.freeze({
    ...target,
    supports: Object.freeze([...target.supports]),
  }) as Readonly<Target>;
}

export const WEB_TARGET = defineTarget({
  id: "web-chromium-wasm",
  host: "web",
  os: "web",
  renderer: "wasm",
  supports: [
    "accessibility",
    "pointer",
    "keyboard",
    "scrollWheel",
    "canvasPan",
    "fileImport",
    "visualComparison",
    "webPageExecution",
    "sessionLifecycle",
    "failureEvidence",
  ],
});

export const MACOS_TARGET = defineTarget({
  id: "macos-metal",
  host: "native",
  os: "macos",
  renderer: "metal",
  supports: [
    "accessibility",
    "pointer",
    "keyboard",
    "scrollWheel",
    "canvasPan",
    "fileImport",
    "visualComparison",
    "sessionLifecycle",
    "failureEvidence",
    "macosShell",
    "nativeWindow",
    "nativeMenu",
    "nativeClipboard",
    "nativeDialog",
    "deepLink",
    "permissionPrompt",
  ],
});

export const IOS_TARGET = defineTarget({
  id: "ios-simulator",
  host: "native",
  os: "ios",
  renderer: "metal",
  supports: [
    "accessibility",
    "pointer",
    "touch",
    "multiTouch",
    "canvasPan",
    "sessionLifecycle",
    "failureEvidence",
  ],
});

export const ANDROID_TARGET = defineTarget({
  id: "android-emulator",
  host: "native",
  os: "android",
  renderer: "skia-gl",
  supports: [
    "accessibility",
    "pointer",
    "touch",
    "multiTouch",
    "canvasPan",
    "sessionLifecycle",
    "failureEvidence",
  ],
});

export const E2E_TARGETS = Object.freeze({
  [WEB_TARGET.id]: WEB_TARGET,
  [MACOS_TARGET.id]: MACOS_TARGET,
  [IOS_TARGET.id]: IOS_TARGET,
  [ANDROID_TARGET.id]: ANDROID_TARGET,
});

export type E2ETarget = (typeof E2E_TARGETS)[keyof typeof E2E_TARGETS];

export function supportsCapability(
  target: Readonly<E2ETarget>,
  capability: HarnessCapability,
): boolean {
  return (target.supports as readonly HarnessCapability[]).includes(capability);
}

/**
 * Thrown when a scenario asks for a capability the current target cannot honor.
 * Never silently emulated — e.g. a multi-touch pinch on a mouse-keyboard target
 * fails loudly instead of being faked with mouse input.
 */
export class CapabilityUnavailableError extends Error {
  readonly capability: HarnessCapability;
  readonly targetId: string;

  constructor(capability: HarnessCapability, targetId: string) {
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

const TARGETS_BY_ID: ReadonlyMap<string, Readonly<E2ETarget>> = new Map(
  Object.entries(E2E_TARGETS),
);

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

const E2E_ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const REPO_ROOT = resolve(E2E_ROOT, "..");

const WEB_APP_BUILD_OUTPUT = "apps/web/dist";
const WEB_APP_BUILD_SCRIPT = "pnpm e2e:build:web";

export interface ArtifactStat {
  readonly isFile: () => boolean;
  readonly isDirectory: () => boolean;
}

export type ArtifactStatProbe = (path: string) => ArtifactStat;

export interface ArtifactValidationOptions {
  /** Stat probe; injected in tests. Defaults to the real filesystem. */
  readonly stat?: ArtifactStatProbe;
}

type ExpectedArtifactKind = "file" | "directory";

const DEFAULT_ARTIFACT_STAT: ArtifactStatProbe = (path) => statSync(path);

function isMissingArtifactError(error: unknown): boolean {
  if (!(error instanceof Error) || !("code" in error)) return false;
  return error.code === "ENOENT" || error.code === "ENOTDIR";
}

function actualArtifactKind(stat: ArtifactStat): string {
  if (stat.isFile()) return "regular file";
  if (stat.isDirectory()) return "directory";
  return "other filesystem entry";
}

interface RequireArtifactKindOptions {
  readonly path: string;
  readonly expectedKind: ExpectedArtifactKind;
  readonly expectedKindLabel: string;
  readonly artifactLabel: string;
  readonly buildScript: string;
  readonly runTargetId: string;
  readonly stat: ArtifactStatProbe;
}

function requireArtifactKind({
  path,
  expectedKind,
  expectedKindLabel,
  artifactLabel,
  buildScript,
  runTargetId,
  stat,
}: RequireArtifactKindOptions): string {
  let artifactStat: ArtifactStat;
  try {
    artifactStat = stat(path);
  } catch (error) {
    if (!isMissingArtifactError(error)) throw error;
    throw new Error(
      `${artifactLabel} was not found at ${path}. Build it first with \`${buildScript}\` before starting the ${runTargetId} e2e run.`,
    );
  }

  const matchesExpectedKind =
    expectedKind === "file"
      ? artifactStat.isFile()
      : artifactStat.isDirectory();
  if (!matchesExpectedKind) {
    throw new Error(
      `${artifactLabel} at ${path} must be a ${expectedKindLabel}, but found a ${actualArtifactKind(artifactStat)}. Remove the invalid artifact and rebuild it with \`${buildScript}\` before starting the ${runTargetId} e2e run.`,
    );
  }
  return path;
}

/** Resolve the canonical web build-output directory. */
export function webAppBuildOutputPath(): string {
  return resolve(REPO_ROOT, WEB_APP_BUILD_OUTPUT);
}

/** Resolve the canonical built web entry point without touching the filesystem. */
export function webAppArtifactPath(): string {
  return resolve(webAppBuildOutputPath(), "index.html");
}

export type RequireWebAppArtifactOptions = ArtifactValidationOptions;

/**
 * Resolve and validate the canonical built web entry point before WDIO starts
 * its static server.
 */
export function requireWebAppArtifact({
  stat = DEFAULT_ARTIFACT_STAT,
}: RequireWebAppArtifactOptions = {}): string {
  const path = webAppArtifactPath();
  return requireArtifactKind({
    path,
    expectedKind: "file",
    expectedKindLabel: "regular file",
    artifactLabel: `Built web app for target ${JSON.stringify(WEB_TARGET.id)}`,
    buildScript: WEB_APP_BUILD_SCRIPT,
    runTargetId: WEB_TARGET.id,
    stat,
  });
}

/** Which build the app-path resolves — the config passes this deliberately. */
export type BuildMode = "debug" | "release";

/**
 * Relative-to-repo-root build-output location of each packaged-native target's
 * app bundle, as a function of the build mode.
 *
 * - `macos-metal`: the Tauri bundle. VERIFIED against apps-native +
 *   `e2e:build:macos` (`cargo tauri build --debug` →
 *   `target/debug/bundle/macos/Crystal.app`).
 * - `ios-simulator`: the iPadOS product host and generated Xcode project exist,
 *   but the packaged `.app` output path remains **UNVERIFIED** until the first
 *   Appium build proof.
 * - `android-emulator`: best-effort, **UNVERIFIED**. No Android product host is
 *   generated yet, so this is the expected Tauri Gradle output location.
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
    `apps/native/src-tauri/target/${mode}/bundle/macos/Crystal.app`,
  // UNVERIFIED — expected Xcode simulator product path for a Tauri iOS build.
  "ios-simulator": (mode: BuildMode) =>
    `apps/native/src-tauri/gen/apple/build/Build/Products/${mode === "debug" ? "Debug" : "Release"}-iphonesimulator/crystal.app`,
  // UNVERIFIED — expected Gradle APK output for a Tauri Android build.
  "android-emulator": (mode: BuildMode) =>
    `apps/native/src-tauri/gen/android/app/build/outputs/apk/universal/${mode}/app-universal-${mode}.apk`,
} as const satisfies Partial<
  Record<E2ETarget["id"], (mode: BuildMode) => string>
>;

export type PackagedNativeTargetId = keyof typeof PACKAGED_APP_BUILD_OUTPUT;

const PACKAGED_NATIVE_TARGET_IDS = Object.keys(
  PACKAGED_APP_BUILD_OUTPUT,
) as PackagedNativeTargetId[];

/**
 * The e2e build script that produces each packaged-native target's bundle —
 * named in the fail-fast error so an absent artifact tells you exactly what to
 * run. iOS/Android E2E build scripts do not exist yet; these names describe the
 * commands the live platform proof must add after verifying real outputs.
 */
const PACKAGED_APP_BUILD_SCRIPT: Record<PackagedNativeTargetId, string> = {
  "macos-metal": "pnpm e2e:build:macos",
  "ios-simulator": "pnpm e2e:build:ios",
  "android-emulator": "pnpm e2e:build:android",
};

const PACKAGED_APP_ARTIFACT_KIND: Record<
  PackagedNativeTargetId,
  ExpectedArtifactKind
> = {
  "macos-metal": "directory",
  "ios-simulator": "directory",
  "android-emulator": "file",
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

/**
 * Resolve the executable inside the packaged macOS Tauri bundle. Embedded
 * WebDriver launches the binary directly, while Appium Mac2 consumes the
 * enclosing `.app` path.
 */
export function packagedMacosExecutablePath(
  options: PackagedAppPathOptions,
): string {
  return resolve(
    packagedAppPath(MACOS_TARGET, options),
    "Contents",
    "MacOS",
    "Crystal",
  );
}

export type RequirePackagedAppOptions = PackagedAppPathOptions &
  ArtifactValidationOptions;

/**
 * Resolve the packaged app path AND fail fast when the artifact is absent on
 * disk — throwing an error that names the expected path AND the build script to
 * run. Called from the target config's `onPrepare` hook (before Appium starts),
 * so a missing build surfaces as an actionable message instead of an opaque
 * driver error mid-session. Replaces the old "missing env var" fail-fast.
 */
export function requirePackagedApp(
  target: Readonly<E2ETarget>,
  { mode, stat = DEFAULT_ARTIFACT_STAT }: RequirePackagedAppOptions,
): string {
  if (!isPackagedNativeTarget(target)) {
    // Delegates the canonical "no packaged bundle" throw (e.g. web).
    return packagedAppPath(target, { mode });
  }
  const path = packagedAppPath(target, { mode });
  const expectedKind = PACKAGED_APP_ARTIFACT_KIND[target.id];
  return requireArtifactKind({
    path,
    expectedKind,
    expectedKindLabel:
      expectedKind === "file" ? "regular file" : "directory bundle",
    artifactLabel: `Packaged ${target.os} app for target ${JSON.stringify(target.id)}`,
    buildScript: PACKAGED_APP_BUILD_SCRIPT[target.id],
    runTargetId: target.id,
    stat,
  });
}
