export interface E2ETarget {
  id: "web-chromium-wasm" | "macos-metal";
  host: "web" | "native";
  os: "web" | "macos";
  renderer: "wasm" | "metal";
  input: "mouse-keyboard";
  baselineKey: "web-chromium-wasm" | "macos-metal";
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
