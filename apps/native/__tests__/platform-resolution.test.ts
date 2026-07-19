import { describe, expect, it } from 'vitest';
import { resolvedPlatformProbe } from '@/platform/probe';

declare const __NATIVE_PLATFORM_PROBE__: 'tauri' | 'tauri-ios';

describe('native platform resolution', () => {
  it('selects the target-specific probe from an extensionless platform import', () => {
    expect(resolvedPlatformProbe).toBe(__NATIVE_PLATFORM_PROBE__);
  });
});
