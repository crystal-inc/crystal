import { describe, expect, it } from 'vitest';
import { resolvedPlatformProbe } from '@/platform/probe';
import { tauriOsForMode, tauriTargetForMode } from '../vite.config';

declare const __NATIVE_PLATFORM_PROBE__: 'tauri';

describe('native platform resolution', () => {
  it.each([
    ['tauri-macos', 'macos'],
    ['tauri-ios', 'ios'],
  ] as const)('maps %s to a Tauri host and explicit %s target', (mode, os) => {
    expect(tauriTargetForMode(mode)).toEqual({ host: 'tauri' });
    expect(tauriOsForMode(mode)).toBe(os);
  });

  it('rejects an unrecognized native mode', () => {
    expect(() => tauriTargetForMode('tauri-electron')).toThrow(
      'Unknown native Vite mode: tauri-electron',
    );
  });

  it('selects the target-specific probe from an extensionless platform import', () => {
    expect(resolvedPlatformProbe).toBe(__NATIVE_PLATFORM_PROBE__);
  });
});
