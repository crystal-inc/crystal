import type { InputCapability } from '../input/program.ts';
import {
  AUTOMATION_PROFILES,
  assertAutomationProfileTargets,
  type AutomationProfile,
  type AutomationProfileId,
} from './automationProfile.ts';
import {
  CapabilityUnavailableError,
  E2E_TARGETS,
  supportsCapability,
  type E2ETarget,
  type HarnessCapability,
} from './target.ts';

export type AdapterSlot =
  | 'accessibility'
  | 'input'
  | 'file'
  | 'visual'
  | 'native'
  | 'session'
  | 'evidence';

type CapabilityDefinition =
  | Readonly<{ kind: 'eligibility' }>
  | Readonly<{ kind: 'adapter'; slot: AdapterSlot }>;

export const CAPABILITY_DEFINITIONS = {
  accessibility: { kind: 'adapter', slot: 'accessibility' },
  pointer: { kind: 'adapter', slot: 'input' },
  touch: { kind: 'eligibility' },
  keyboard: { kind: 'adapter', slot: 'input' },
  multiTouch: { kind: 'adapter', slot: 'input' },
  scrollWheel: { kind: 'adapter', slot: 'input' },
  canvasPan: { kind: 'eligibility' },
  fileImport: { kind: 'adapter', slot: 'file' },
  visualComparison: { kind: 'adapter', slot: 'visual' },
  webPageExecution: { kind: 'eligibility' },
  sessionLifecycle: { kind: 'adapter', slot: 'session' },
  failureEvidence: { kind: 'adapter', slot: 'evidence' },
  macosShell: { kind: 'adapter', slot: 'native' },
  nativeWindow: { kind: 'adapter', slot: 'native' },
  nativeMenu: { kind: 'adapter', slot: 'native' },
  nativeClipboard: { kind: 'adapter', slot: 'native' },
  nativeDialog: { kind: 'adapter', slot: 'native' },
  deepLink: { kind: 'adapter', slot: 'native' },
  permissionPrompt: { kind: 'adapter', slot: 'native' },
} satisfies Record<HarnessCapability, CapabilityDefinition>;

export type InputAdapterCapability = Extract<
  HarnessCapability,
  'pointer' | 'keyboard' | 'multiTouch' | 'scrollWheel'
>;
export type NativeAdapterCapability = Extract<
  HarnessCapability,
  | 'macosShell'
  | 'nativeWindow'
  | 'nativeMenu'
  | 'nativeClipboard'
  | 'nativeDialog'
  | 'deepLink'
  | 'permissionPrompt'
>;

export const INPUT_PROGRAM_ADAPTER_CAPABILITIES = {
  pointer: 'pointer',
  keyboard: 'keyboard',
  scrollWheel: 'scrollWheel',
} satisfies Record<InputCapability, InputAdapterCapability>;

export type AccessibilityAdapterKey =
  | 'web-aria'
  | 'macos-xctest'
  | 'ios-xctest'
  | 'android-uiautomator';
export type InputAdapterKey =
  | 'web-bidi'
  | 'macos-native-pointer'
  | 'macos-w3c'
  | 'appium-touch';
export type FileAdapterKey = 'web-upload' | 'macos-open-panel';
export type VisualAdapterKey = 'web-wdio-visual' | 'macos-png';
export type NativeAdapterKey = 'macos-xctest-shell';
export type SessionAdapterKey =
  | 'web-navigation'
  | 'embedded-reset'
  | 'appium-relaunch';
export type EvidenceAdapterKey =
  | 'web-webdriver'
  | 'embedded-webdriver'
  | 'macos-appium'
  | 'ios-appium'
  | 'android-appium';

export interface AutomationProfileAdapterRegistration {
  readonly accessibility: AccessibilityAdapterKey;
  readonly input: Partial<
    Readonly<Record<InputAdapterCapability, InputAdapterKey>>
  >;
  readonly file?: FileAdapterKey;
  readonly visual?: VisualAdapterKey;
  readonly native?: NativeAdapterKey;
  readonly session: SessionAdapterKey;
  readonly evidence: EvidenceAdapterKey;
}

export const AUTOMATION_PROFILE_ADAPTERS = {
  'web-chromium': {
    accessibility: 'web-aria',
    input: {
      pointer: 'web-bidi',
      keyboard: 'web-bidi',
      scrollWheel: 'web-bidi',
    },
    file: 'web-upload',
    visual: 'web-wdio-visual',
    session: 'web-navigation',
    evidence: 'web-webdriver',
  },
  'macos-embedded': {
    accessibility: 'web-aria',
    input: {
      pointer: 'macos-native-pointer',
      keyboard: 'macos-w3c',
      scrollWheel: 'macos-native-pointer',
    },
    session: 'embedded-reset',
    evidence: 'embedded-webdriver',
  },
  'macos-mac2': {
    accessibility: 'macos-xctest',
    input: {
      pointer: 'macos-w3c',
      keyboard: 'macos-w3c',
      scrollWheel: 'macos-w3c',
    },
    file: 'macos-open-panel',
    visual: 'macos-png',
    native: 'macos-xctest-shell',
    session: 'appium-relaunch',
    evidence: 'macos-appium',
  },
  'ios-appium': {
    accessibility: 'ios-xctest',
    input: {
      pointer: 'appium-touch',
      multiTouch: 'appium-touch',
    },
    session: 'appium-relaunch',
    evidence: 'ios-appium',
  },
  'android-appium': {
    accessibility: 'android-uiautomator',
    input: {
      pointer: 'appium-touch',
      multiTouch: 'appium-touch',
    },
    session: 'appium-relaunch',
    evidence: 'android-appium',
  },
} satisfies Record<AutomationProfileId, AutomationProfileAdapterRegistration>;

function registrationFor(
  target: Readonly<E2ETarget>,
  profile: Readonly<AutomationProfile>,
): AutomationProfileAdapterRegistration {
  assertAutomationProfileTargets(profile, target);
  return AUTOMATION_PROFILE_ADAPTERS[profile.id];
}

function requireProductCapability(
  target: Readonly<E2ETarget>,
  capability: HarnessCapability,
): void {
  if (!supportsCapability(target, capability)) {
    throw new CapabilityUnavailableError(capability, target.id);
  }
}

function missingAdapter(
  slot: string,
  target: Readonly<E2ETarget>,
  profile: Readonly<AutomationProfile>,
): Error {
  return new Error(
    `No ${slot} adapter registered for automation profile ${JSON.stringify(profile.id)} on target ${JSON.stringify(target.id)}`,
  );
}

export function accessibilityAdapterKey(
  target: Readonly<E2ETarget>,
  profile: Readonly<AutomationProfile>,
): AccessibilityAdapterKey {
  requireProductCapability(target, 'accessibility');
  return registrationFor(target, profile).accessibility;
}

export function inputAdapterKey(
  target: Readonly<E2ETarget>,
  profile: Readonly<AutomationProfile>,
  capability: InputAdapterCapability,
): InputAdapterKey {
  requireProductCapability(target, capability);
  const key = registrationFor(target, profile).input[capability];
  if (key === undefined) {
    throw missingAdapter(`${capability} input`, target, profile);
  }
  return key;
}

export function fileAdapterKey(
  target: Readonly<E2ETarget>,
  profile: Readonly<AutomationProfile>,
): FileAdapterKey {
  requireProductCapability(target, 'fileImport');
  const key = registrationFor(target, profile).file;
  if (key === undefined) throw missingAdapter('file', target, profile);
  return key;
}

export function visualAdapterKey(
  target: Readonly<E2ETarget>,
  profile: Readonly<AutomationProfile>,
): VisualAdapterKey {
  requireProductCapability(target, 'visualComparison');
  const key = registrationFor(target, profile).visual;
  if (key === undefined) throw missingAdapter('visual', target, profile);
  return key;
}

export function nativeAdapterKey(
  target: Readonly<E2ETarget>,
  profile: Readonly<AutomationProfile>,
  capability: NativeAdapterCapability,
): NativeAdapterKey {
  requireProductCapability(target, capability);
  const key = registrationFor(target, profile).native;
  if (key === undefined) throw missingAdapter('native', target, profile);
  return key;
}

export function sessionAdapterKey(
  target: Readonly<E2ETarget>,
  profile: Readonly<AutomationProfile>,
): SessionAdapterKey {
  requireProductCapability(target, 'sessionLifecycle');
  return registrationFor(target, profile).session;
}

export function evidenceAdapterKey(
  target: Readonly<E2ETarget>,
  profile: Readonly<AutomationProfile>,
): EvidenceAdapterKey {
  requireProductCapability(target, 'failureEvidence');
  return registrationFor(target, profile).evidence;
}

function registeredKey(
  registration: AutomationProfileAdapterRegistration,
  capability: HarnessCapability,
): string | undefined {
  const definition = CAPABILITY_DEFINITIONS[capability];
  if (definition.kind === 'eligibility') return undefined;
  switch (definition.slot) {
    case 'accessibility':
      return registration.accessibility;
    case 'input':
      return registration.input[capability as InputAdapterCapability];
    case 'file':
      return registration.file;
    case 'visual':
      return registration.visual;
    case 'native':
      return registration.native;
    case 'session':
      return registration.session;
    case 'evidence':
      return registration.evidence;
  }
}

export function supportsAutomationCapability(
  target: Readonly<E2ETarget>,
  profile: Readonly<AutomationProfile>,
  capability: HarnessCapability,
): boolean {
  if (
    profile.targetId !== target.id ||
    !supportsCapability(target, capability)
  ) {
    return false;
  }
  const definition = CAPABILITY_DEFINITIONS[capability];
  return (
    definition.kind === 'eligibility' ||
    registeredKey(AUTOMATION_PROFILE_ADAPTERS[profile.id], capability) !==
      undefined
  );
}

/** Runtime registry contract; an empty list is valid. */
export function adapterContractViolations(): readonly string[] {
  const violations: string[] = [];
  for (const profile of Object.values(AUTOMATION_PROFILES)) {
    const target = E2E_TARGETS[profile.targetId];
    const registration = AUTOMATION_PROFILE_ADAPTERS[profile.id];
    for (const capability of Object.keys(
      CAPABILITY_DEFINITIONS,
    ) as HarnessCapability[]) {
      const registered = registeredKey(registration, capability) !== undefined;
      if (registered && !supportsCapability(target, capability)) {
        violations.push(
          `${profile.id}: adapter for unsupported ${capability} capability`,
        );
      }
    }
  }
  return violations;
}
