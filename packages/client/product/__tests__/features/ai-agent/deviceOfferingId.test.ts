import { describe, expect, it } from 'vitest';
import {
  deviceAdapterOf,
  parseDeviceOfferingId,
} from '@/features/ai-agent/domain/deviceOfferingId';

describe('parseDeviceOfferingId', () => {
  it.each([
    [
      'device:claude-code-cli:claude-opus-5',
      'claude-code-cli',
      'claude-opus-5',
    ],
    ['device:acp:cline:claude-sonnet-4', 'acp:cline', 'claude-sonnet-4'],
    [
      'device:acp:opencode:anthropic/claude-sonnet-4-5',
      'acp:opencode',
      'anthropic/claude-sonnet-4-5',
    ],
    ['device:acp:gemini:a:b', 'acp:gemini', 'a:b'],
  ])('reads %s', (id, adapterId, runtimeModelId) => {
    expect(parseDeviceOfferingId(id)).toEqual({ adapterId, runtimeModelId });
  });

  it.each(['crystal:google-vertex:gemini-flash', 'claude-opus-5', 'device:x'])(
    'rejects %s',
    (id) => {
      expect(parseDeviceOfferingId(id)).toBeNull();
    },
  );
});

describe('deviceAdapterOf', () => {
  it('reads the adapter of an offering id', () => {
    expect(deviceAdapterOf({ id: 'device:acp:gemini:pro' })).toBe('acp:gemini');
  });
  it('prefers the deviceModel adapter', () => {
    expect(
      deviceAdapterOf({
        id: 'x',
        deviceModel: { adapterId: 'codex-cli', runtimeModelId: 'm' },
      } as never),
    ).toBe('codex-cli');
  });
  it('is null for a hosted model', () => {
    expect(deviceAdapterOf({ id: 'crystal:x' })).toBeNull();
  });
});
