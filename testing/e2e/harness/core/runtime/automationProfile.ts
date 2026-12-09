import type { E2ETarget } from './target.ts';

export type AutomationProfileId =
  | 'web-chromium'
  | 'macos-embedded'
  | 'macos-mac2'
  | 'ios-appium'
  | 'android-appium';

export interface AutomationProfile {
  readonly id: AutomationProfileId;
  readonly targetId: E2ETarget['id'];
}

function defineAutomationProfile<
  const Id extends AutomationProfileId,
  const TargetId extends E2ETarget['id'],
>(
  id: Id,
  targetId: TargetId,
): AutomationProfile & {
  readonly id: Id;
  readonly targetId: TargetId;
} {
  return { id, targetId };
}

export const WEB_CHROMIUM_PROFILE = defineAutomationProfile(
  'web-chromium',
  'web-chromium-wasm',
);
export const MACOS_EMBEDDED_PROFILE = defineAutomationProfile(
  'macos-embedded',
  'macos-metal',
);
export const MACOS_MAC2_PROFILE = defineAutomationProfile(
  'macos-mac2',
  'macos-metal',
);
export const IOS_APPIUM_PROFILE = defineAutomationProfile(
  'ios-appium',
  'ios-simulator',
);
export const ANDROID_APPIUM_PROFILE = defineAutomationProfile(
  'android-appium',
  'android-emulator',
);

export const TARGET_AUTOMATION_PROFILE_ORDER = {
  'web-chromium-wasm': [WEB_CHROMIUM_PROFILE],
  'macos-metal': [MACOS_EMBEDDED_PROFILE, MACOS_MAC2_PROFILE],
  'ios-simulator': [IOS_APPIUM_PROFILE],
  'android-emulator': [ANDROID_APPIUM_PROFILE],
} as const satisfies Record<E2ETarget['id'], readonly AutomationProfile[]>;

export const AUTOMATION_PROFILES = {
  [WEB_CHROMIUM_PROFILE.id]: WEB_CHROMIUM_PROFILE,
  [MACOS_EMBEDDED_PROFILE.id]: MACOS_EMBEDDED_PROFILE,
  [MACOS_MAC2_PROFILE.id]: MACOS_MAC2_PROFILE,
  [IOS_APPIUM_PROFILE.id]: IOS_APPIUM_PROFILE,
  [ANDROID_APPIUM_PROFILE.id]: ANDROID_APPIUM_PROFILE,
} satisfies Record<AutomationProfileId, AutomationProfile>;

export function automationProfileTargets(
  profile: Readonly<AutomationProfile>,
  target: Readonly<E2ETarget>,
): boolean {
  return profile.targetId === target.id;
}

export function assertAutomationProfileTargets(
  profile: Readonly<AutomationProfile>,
  target: Readonly<E2ETarget>,
): void {
  if (!automationProfileTargets(profile, target)) {
    throw new Error(
      `Automation profile ${JSON.stringify(profile.id)} targets ${JSON.stringify(profile.targetId)}, not product target ${JSON.stringify(target.id)}`,
    );
  }
}

let activeAutomationProfile: Readonly<AutomationProfile> | undefined;

export function configureAutomationProfile(
  target: Readonly<E2ETarget>,
  profile: Readonly<AutomationProfile>,
): Readonly<AutomationProfile> {
  assertAutomationProfileTargets(profile, target);
  activeAutomationProfile = profile;
  return profile;
}

export function currentAutomationProfile(): Readonly<AutomationProfile> {
  if (activeAutomationProfile === undefined) {
    throw new Error(
      'No active E2E automation profile. The target WDIO config must configure it before creating the harness.',
    );
  }
  return activeAutomationProfile;
}
