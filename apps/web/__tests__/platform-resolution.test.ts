import { describe, expect, it } from 'vitest';
import { resolvedPlatformProbe } from '@/platform/probe';

describe('web platform resolution', () => {
  it('selects the web probe from an extensionless platform import', () => {
    expect(resolvedPlatformProbe).toBe('web');
  });
});
