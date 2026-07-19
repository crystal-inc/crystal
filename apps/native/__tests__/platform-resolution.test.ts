import { describe, expect, it } from 'vitest';
import { resolvedPlatformProbe } from '@/platform/probe';
import { nativePlatformTarget } from '../vite.config';

declare const __NATIVE_PLATFORM_PROBE__: 'tauri';

describe('native platform resolution', () => {
  it('uses one Tauri target for every native operating system', () => {
    expect(nativePlatformTarget).toEqual({ host: 'tauri' });
  });

  it('selects the target-specific probe from an extensionless platform import', () => {
    expect(resolvedPlatformProbe).toBe(__NATIVE_PLATFORM_PROBE__);
  });
});
