import { describe, expect, it } from 'vitest';
import { defaultAccessMode } from '@/features/agent/domain/agentAccessModes';

describe('automatic conversation access modes', () => {
  it('prefers Approve for me to Full access and the catalog default', () => {
    expect(
      defaultAccessMode({
        accessModes: ['ask', 'approve-for-me', 'full-access'],
        defaultAccessMode: 'full-access',
      }),
    ).toBe('approve-for-me');
  });

  it('uses Full access when Approve for me is unavailable', () => {
    expect(
      defaultAccessMode({
        accessModes: ['ask', 'full-access'],
        defaultAccessMode: 'ask',
      }),
    ).toBe('full-access');
  });

  it('keeps an offered mode when neither preferred mode is supported', () => {
    expect(
      defaultAccessMode({
        accessModes: ['ask', 'accept-edits'],
        defaultAccessMode: 'accept-edits',
      }),
    ).toBe('accept-edits');
    expect(defaultAccessMode({ accessModes: ['ask'] })).toBe('ask');
    expect(defaultAccessMode({})).toBeNull();
  });
});
