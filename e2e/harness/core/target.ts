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
   * Android product host today; see `requirePackagedAppPath`).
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
 * `multiTouch` is an input-binding capability — the touch binding (`touch.ts`)
 * provides it (pinch/rotate), the mouse-keyboard bindings do not, so a pinch on
 * a mouse target fails loudly. The remaining members are native OS-shell
 * capabilities the macOS (`native.ts`) extensions require — a web or mobile
 * target exposes none of them, so each native primitive fails loudly with
 * `CapabilityUnavailableError` instead of pretending the OS surface exists.
 */
export type Capability =
  | "multiTouch"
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
 * packaged `.app` path is read at config load from `GLAZE_IOS_APP`
 * (`requirePackagedAppPath`), failing fast when the artifact is absent.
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
 * product host ships. Its packaged app path is read from `GLAZE_ANDROID_APP`.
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

const VALID_TARGET_IDS = [
  WEB_TARGET.id,
  MACOS_TARGET.id,
  IOS_TARGET.id,
  ANDROID_TARGET.id,
] as const;

/**
 * Packaged-native targets read the path to their built application bundle from
 * an environment variable — the artifact is built out-of-band, so its location
 * is not knowable at authoring time. This is the same env-path + fail-fast
 * mechanism a packaged desktop target (a future Windows `.exe`, a Linux
 * AppImage) would use, hence the generic name — it is NOT mobile-specific. Kept
 * as an explicit map (never derived) so a new packaged target must opt in
 * deliberately.
 */
export const PACKAGED_APP_PATH_ENV = {
  "ios-simulator": "GLAZE_IOS_APP",
  "android-emulator": "GLAZE_ANDROID_APP",
} as const satisfies Partial<Record<E2ETarget["id"], string>>;

export type PackagedNativeTargetId = keyof typeof PACKAGED_APP_PATH_ENV;

const PACKAGED_NATIVE_TARGET_IDS = Object.keys(
  PACKAGED_APP_PATH_ENV,
) as PackagedNativeTargetId[];

export function isPackagedNativeTarget(
  target: Readonly<E2ETarget>,
): target is Readonly<E2ETarget> & { id: PackagedNativeTargetId } {
  return (PACKAGED_NATIVE_TARGET_IDS as readonly string[]).includes(target.id);
}

/**
 * Resolve a packaged-native target's app-bundle path from its env var, throwing
 * a startup error that NAMES the exact missing variable.
 *
 * This runs at WDIO config module-load — i.e. BEFORE Appium starts — so a
 * missing/empty artifact path fails fast with an actionable message instead of
 * surfacing as an opaque driver error mid-session. A missing packaged artifact
 * therefore never touches the web/macOS targets or any local command: those
 * configs never call this.
 */
export function requirePackagedAppPath(target: Readonly<E2ETarget>): string {
  if (!isPackagedNativeTarget(target)) {
    throw new Error(
      `Target ${JSON.stringify(target.id)} does not read its app path from an environment variable`,
    );
  }

  const envVar = PACKAGED_APP_PATH_ENV[target.id];
  const value = process.env[envVar];
  if (value === undefined || value.trim().length === 0) {
    throw new Error(
      `${envVar} must be set to the packaged ${target.os} app bundle path before Appium starts; it is currently ${value === undefined ? "missing" : "empty"}`,
    );
  }
  return value;
}

export function targetById(id: string): Readonly<E2ETarget> | undefined {
  return TARGETS_BY_ID.get(id);
}

export function currentTarget(): Readonly<E2ETarget> {
  const configuredId = process.env.GLAZE_E2E_TARGET;
  const target =
    configuredId === undefined ? undefined : targetById(configuredId);

  if (target === undefined) {
    throw new Error(
      `GLAZE_E2E_TARGET must be one of: ${VALID_TARGET_IDS.join(", ")}; received ${configuredId ?? "missing"}`,
    );
  }

  return target;
}

export function targetForConfig(
  expectedId: E2ETarget["id"],
): Readonly<E2ETarget> {
  const target = currentTarget();

  if (target.id !== expectedId) {
    throw new Error(
      `WDIO config expected target "${expectedId}"; received "${target.id}" from GLAZE_E2E_TARGET`,
    );
  }

  return target;
}
