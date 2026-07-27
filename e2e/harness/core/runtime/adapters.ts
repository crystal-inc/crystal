import {
  CapabilityUnavailableError,
  E2E_TARGETS,
  supportsCapability,
  type E2ETarget,
  type HarnessCapability,
} from "./target.ts";
import type { SequenceCapability } from "../input/sequence.ts";

export type AdapterSlot =
  | "accessibility"
  | "input"
  | "file"
  | "visual"
  | "session"
  | "evidence";

type CapabilityDefinition =
  | Readonly<{ kind: "eligibility" }>
  | Readonly<{ kind: "adapter"; slot: AdapterSlot }>;

/**
 * One exhaustive classification for every semantic capability. Adapter-backed
 * capabilities must resolve a concrete transport in `TARGET_ADAPTERS`;
 * eligibility-only capabilities describe which scenarios/features make sense
 * but do not own a driver boundary themselves.
 */
export const CAPABILITY_DEFINITIONS = Object.freeze({
  accessibility: { kind: "adapter", slot: "accessibility" },
  pointer: { kind: "adapter", slot: "input" },
  touch: { kind: "eligibility" },
  keyboard: { kind: "adapter", slot: "input" },
  multiTouch: { kind: "adapter", slot: "input" },
  scrollWheel: { kind: "adapter", slot: "input" },
  canvasPan: { kind: "eligibility" },
  fileImport: { kind: "adapter", slot: "file" },
  visualComparison: { kind: "adapter", slot: "visual" },
  webPageExecution: { kind: "eligibility" },
  sessionLifecycle: { kind: "adapter", slot: "session" },
  failureEvidence: { kind: "adapter", slot: "evidence" },
  macosShell: { kind: "eligibility" },
  nativeWindow: { kind: "eligibility" },
  nativeMenu: { kind: "eligibility" },
  nativeClipboard: { kind: "eligibility" },
  nativeDialog: { kind: "eligibility" },
  deepLink: { kind: "eligibility" },
  permissionPrompt: { kind: "eligibility" },
} satisfies Record<HarnessCapability, CapabilityDefinition>);

export type InputAdapterCapability = Extract<
  HarnessCapability,
  "pointer" | "keyboard" | "multiTouch" | "scrollWheel"
>;

/**
 * Explicit bridge from the pure sequence compiler's capability vocabulary to
 * the wider input-adapter vocabulary. The total record makes a newly added
 * sequence capability a compile error until its adapter meaning is declared.
 */
export const SEQUENCE_INPUT_ADAPTER_CAPABILITIES = Object.freeze({
  pointer: "pointer",
  keyboard: "keyboard",
  scrollWheel: "scrollWheel",
} satisfies Record<SequenceCapability, InputAdapterCapability>);

export type AccessibilityAdapterKey =
  | "web-aria"
  | "macos-xctest"
  | "ios-xctest"
  | "android-uiautomator";
export type InputAdapterKey = "web-bidi" | "macos-w3c" | "appium-touch";
export type FileAdapterKey = "web-upload" | "macos-open-panel";
export type VisualAdapterKey = "web-wdio-visual" | "macos-png";
export type SessionAdapterKey = "web-navigation" | "appium-relaunch";
export type EvidenceAdapterKey =
  | "web-webdriver"
  | "macos-appium"
  | "ios-appium"
  | "android-appium";

export interface TargetAdapterRegistration {
  readonly accessibility: AccessibilityAdapterKey;
  readonly input: Partial<
    Readonly<Record<InputAdapterCapability, InputAdapterKey>>
  >;
  readonly file?: FileAdapterKey;
  readonly visual?: VisualAdapterKey;
  readonly session: SessionAdapterKey;
  readonly evidence: EvidenceAdapterKey;
}

/**
 * The complete target-to-transport composition root. Focused implementation
 * modules own the code behind these keys; this registry is the only place that
 * decides which implementation a target receives.
 */
export const TARGET_ADAPTERS = Object.freeze({
  ["web-chromium-wasm"]: {
    accessibility: "web-aria",
    input: {
      pointer: "web-bidi",
      keyboard: "web-bidi",
      scrollWheel: "web-bidi",
    },
    file: "web-upload",
    visual: "web-wdio-visual",
    session: "web-navigation",
    evidence: "web-webdriver",
  },
  ["macos-metal"]: {
    accessibility: "macos-xctest",
    input: {
      pointer: "macos-w3c",
      keyboard: "macos-w3c",
      scrollWheel: "macos-w3c",
    },
    file: "macos-open-panel",
    visual: "macos-png",
    session: "appium-relaunch",
    evidence: "macos-appium",
  },
  ["ios-simulator"]: {
    accessibility: "ios-xctest",
    input: {
      pointer: "appium-touch",
      multiTouch: "appium-touch",
    },
    session: "appium-relaunch",
    evidence: "ios-appium",
  },
  ["android-emulator"]: {
    accessibility: "android-uiautomator",
    input: {
      pointer: "appium-touch",
      multiTouch: "appium-touch",
    },
    session: "appium-relaunch",
    evidence: "android-appium",
  },
} satisfies Record<E2ETarget["id"], TargetAdapterRegistration>);

function registrationFor(
  target: Readonly<E2ETarget>,
): TargetAdapterRegistration {
  const registration = Reflect.get(TARGET_ADAPTERS, target.id) as
    | TargetAdapterRegistration
    | undefined;
  if (registration === undefined) {
    throw new Error(
      `No platform adapter registration for target ${JSON.stringify(target.id)}`,
    );
  }
  return registration;
}

function requireCapability(
  target: Readonly<E2ETarget>,
  capability: HarnessCapability,
): void {
  if (!supportsCapability(target, capability)) {
    throw new CapabilityUnavailableError(capability, target.id);
  }
}

export function accessibilityAdapterKey(
  target: Readonly<E2ETarget>,
): AccessibilityAdapterKey {
  requireCapability(target, "accessibility");
  return registrationFor(target).accessibility;
}

export function inputAdapterKey(
  target: Readonly<E2ETarget>,
  capability: InputAdapterCapability,
): InputAdapterKey {
  requireCapability(target, capability);
  const key = registrationFor(target).input[capability];
  if (key === undefined) {
    throw new Error(
      `No input adapter registered for capability ${JSON.stringify(capability)} on target ${JSON.stringify(target.id)}`,
    );
  }
  return key;
}

export function fileAdapterKey(target: Readonly<E2ETarget>): FileAdapterKey {
  requireCapability(target, "fileImport");
  const key = registrationFor(target).file;
  if (key === undefined) {
    throw new Error(
      `No file adapter registered for target ${JSON.stringify(target.id)}`,
    );
  }
  return key;
}

export function visualAdapterKey(
  target: Readonly<E2ETarget>,
): VisualAdapterKey {
  requireCapability(target, "visualComparison");
  const key = registrationFor(target).visual;
  if (key === undefined) {
    throw new Error(
      `No visual adapter registered for target ${JSON.stringify(target.id)}`,
    );
  }
  return key;
}

export function sessionAdapterKey(
  target: Readonly<E2ETarget>,
): SessionAdapterKey {
  requireCapability(target, "sessionLifecycle");
  return registrationFor(target).session;
}

export function evidenceAdapterKey(
  target: Readonly<E2ETarget>,
): EvidenceAdapterKey {
  requireCapability(target, "failureEvidence");
  return registrationFor(target).evidence;
}

function registeredKey(
  registration: TargetAdapterRegistration,
  capability: HarnessCapability,
): string | undefined {
  const definition = CAPABILITY_DEFINITIONS[capability];
  if (definition.kind === "eligibility") return undefined;
  switch (definition.slot) {
    case "accessibility":
      return registration.accessibility;
    case "input":
      return registration.input[capability as InputAdapterCapability];
    case "file":
      return registration.file;
    case "visual":
      return registration.visual;
    case "session":
      return registration.session;
    case "evidence":
      return registration.evidence;
  }
}

/** Runtime contract used by tests and startup validation; an empty list is valid. */
export function adapterContractViolations(): readonly string[] {
  const violations: string[] = [];
  const adapterCapabilities = Object.entries(CAPABILITY_DEFINITIONS)
    .filter(([, definition]) => definition.kind === "adapter")
    .map(([capability]) => capability as HarnessCapability);

  for (const target of Object.values(E2E_TARGETS)) {
    const registration = TARGET_ADAPTERS[target.id];
    for (const capability of adapterCapabilities) {
      const declared = supportsCapability(target, capability);
      const registered = registeredKey(registration, capability) !== undefined;
      if (declared && !registered) {
        violations.push(`${target.id}: missing ${capability} adapter`);
      } else if (!declared && registered) {
        violations.push(`${target.id}: undeclared ${capability} adapter`);
      }
    }
  }

  return Object.freeze(violations);
}
