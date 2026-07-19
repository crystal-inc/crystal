import { describe, expect, it } from 'vitest';
import { resolvedPlatformProbe } from '@/platform/probe';

describe('native platform resolution', () => {
  it('selects the target-specific probe from an extensionless platform import', () => {
    expect(resolvedPlatformProbe).toBe(process.env.NATIVE_PLATFORM_PROBE);
  });
});
