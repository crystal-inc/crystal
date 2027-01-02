import { browser } from '@wdio/globals';

import {
  NATIVE_PAGE_RUNTIME_SCRIPT,
  parseNativePageRuntimeResult,
  type NativePageRuntimeOperation,
  type NativePageRuntimeResult,
} from '../../../services/nativeRuntime/pageRuntime.ts';
import { requireNativeRuntimeCommand } from '../../../services/nativeRuntime/runtimeCommands.ts';
import type { NativeSessionStorageFaultRequest } from '../../../services/nativeRuntime/runtimeProtocol.ts';
import { sessionAdapterKey } from '../runtime/adapters.ts';
import type { AutomationProfile } from '../runtime/automationProfile.ts';
import type { E2ETarget } from '../runtime/target.ts';

export interface SessionStorageHarness {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
  withFaults<Result>(
    faults: NativeSessionStorageFaultRequest,
    action: () => Promise<Result>,
  ): Promise<Result>;
}

function requireKey(key: string): string {
  if (key.trim().length === 0) {
    throw new Error('Session storage key must be a non-whitespace string');
  }
  return key;
}

async function executeWebPageOperation(
  operation: NativePageRuntimeOperation,
  payload: unknown = {},
): Promise<NativePageRuntimeResult> {
  return parseNativePageRuntimeResult(
    operation,
    await browser.execute(NATIVE_PAGE_RUNTIME_SCRIPT, operation, payload),
  );
}

export function createSessionStorage(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): SessionStorageHarness {
  const usesWebExecution =
    sessionAdapterKey(target, automationProfile) === 'web-navigation';

  return {
    async get(rawKey: string): Promise<string | null> {
      const key = requireKey(rawKey);
      if (usesWebExecution) {
        const result = await executeWebPageOperation(
          'get-session-storage-item',
          { key },
        );
        if (result.kind !== 'session-storage-value' || result.key !== key) {
          throw new Error(
            `Session storage read lost key correlation for ${JSON.stringify(key)}`,
          );
        }
        return result.value;
      }
      requireNativeRuntimeCommand(browser, 'crystalGetSessionStorageItem');
      const result = await browser.crystalGetSessionStorageItem(key);
      if (result.key !== key) {
        throw new Error(
          `Session storage read lost key correlation for ${JSON.stringify(key)}`,
        );
      }
      return result.value;
    },

    async set(rawKey: string, value: string): Promise<void> {
      const key = requireKey(rawKey);
      if (usesWebExecution) {
        const result = await executeWebPageOperation(
          'set-session-storage-item',
          { key, value },
        );
        if (result.kind !== 'session-storage-mutated') {
          throw new Error('Session storage write lost its mutation result');
        }
        return;
      }
      requireNativeRuntimeCommand(browser, 'crystalSetSessionStorageItem');
      await browser.crystalSetSessionStorageItem(key, value);
    },

    async remove(rawKey: string): Promise<void> {
      const key = requireKey(rawKey);
      if (usesWebExecution) {
        const result = await executeWebPageOperation(
          'remove-session-storage-item',
          { key },
        );
        if (result.kind !== 'session-storage-mutated') {
          throw new Error('Session storage remove lost its mutation result');
        }
        return;
      }
      requireNativeRuntimeCommand(browser, 'crystalRemoveSessionStorageItem');
      await browser.crystalRemoveSessionStorageItem(key);
    },

    async withFaults<Result>(
      faults: NativeSessionStorageFaultRequest,
      action: () => Promise<Result>,
    ): Promise<Result> {
      if (usesWebExecution) {
        const enabled = await executeWebPageOperation(
          'enable-session-storage-faults',
          faults,
        );
        if (
          enabled.kind !== 'session-storage-faults' ||
          enabled.read !== faults.read ||
          enabled.write !== faults.write
        ) {
          throw new Error('Session storage faults were not enabled exactly');
        }
        try {
          return await action();
        } finally {
          const restored = await executeWebPageOperation(
            'restore-session-storage-faults',
          );
          if (
            restored.kind !== 'session-storage-faults' ||
            restored.read ||
            restored.write
          ) {
            // eslint-disable-next-line no-unsafe-finally -- A fault left on spoils the specs after it.
            throw new Error('Session storage faults were not restored');
          }
        }
      }

      requireNativeRuntimeCommand(browser, 'crystalEnableSessionStorageFaults');
      const enabled = await browser.crystalEnableSessionStorageFaults(faults);
      if (enabled.read !== faults.read || enabled.write !== faults.write) {
        throw new Error('Session storage faults were not enabled exactly');
      }
      try {
        return await action();
      } finally {
        requireNativeRuntimeCommand(
          browser,
          'crystalRestoreSessionStorageFaults',
        );
        const restored = await browser.crystalRestoreSessionStorageFaults();
        if (restored.read || restored.write) {
          // eslint-disable-next-line no-unsafe-finally -- A fault left on spoils the specs after it.
          throw new Error('Session storage faults were not restored');
        }
      }
    },
  };
}
