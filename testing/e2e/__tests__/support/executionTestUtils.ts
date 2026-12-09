import {
  createExecutionContext,
  createTargetExecutionProfile,
  type ExecutionContext,
} from '../../config/executionProfile.ts';
import type { E2ETarget } from '../../harness/core/runtime/target.ts';
import type { AutomationProfile } from '../../harness/core/runtime/automationProfile.ts';
import {
  ANDROID_APPIUM_PROFILE,
  IOS_APPIUM_PROFILE,
  MACOS_MAC2_PROFILE,
  WEB_CHROMIUM_PROFILE,
} from '../../harness/core/runtime/automationProfile.ts';

export function testAutomationProfile(
  target: Readonly<E2ETarget>,
): Readonly<AutomationProfile> {
  switch (target.id) {
    case 'web-chromium-wasm':
      return WEB_CHROMIUM_PROFILE;
    case 'macos-metal':
      return MACOS_MAC2_PROFILE;
    case 'ios-simulator':
      return IOS_APPIUM_PROFILE;
    case 'android-emulator':
      return ANDROID_APPIUM_PROFILE;
  }
}

export function testExecution(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile> = testAutomationProfile(
    target,
  ),
  runId: string = 'unit-run',
): ExecutionContext {
  return createExecutionContext(
    createTargetExecutionProfile(target, automationProfile, {
      deviceName: `Unit ${target.id}`,
      osVersion: 'test',
      execution: 'local',
    }),
    { CRYSTAL_E2E_RUN_ID: runId },
  );
}
