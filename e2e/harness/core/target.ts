export interface E2ETarget {
  id: "web-chromium-wasm" | "macos-metal";
  host: "web" | "native";
  os: "web" | "macos";
  renderer: "wasm" | "metal";
  input: "mouse-keyboard";
  baselineKey: "web-chromium-wasm" | "macos-metal";
}

/**
 * A capability a target may or may not expose. Grows as new interaction modes
 * (multi-touch, stylus, …) and host integrations (the native OS shell) are
 * added; each primitive that needs one gates on the binding/host that provides
 * it rather than branching on the target itself.
 *
 * `multiTouch` is an input-binding capability. The remaining members are native
 * OS-shell capabilities the macOS (`native.ts`) extensions require — a web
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

const TARGETS_BY_ID: ReadonlyMap<string, Readonly<E2ETarget>> = new Map<
  string,
  Readonly<E2ETarget>
>([
  [WEB_TARGET.id, WEB_TARGET],
  [MACOS_TARGET.id, MACOS_TARGET],
]);

const VALID_TARGET_IDS = [WEB_TARGET.id, MACOS_TARGET.id] as const;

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
