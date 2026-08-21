import { describe, expect, it, vi } from 'vitest';
import { createNativeProfileRecordingHost } from '../../src/host/profileRecording';

describe('createNativeProfileRecordingHost', () => {
  it('maps recording operations to the plugin commands and camel-case payloads', async () => {
    // This catches a host adapter that targets the wrong plugin command or
    // serializes the cross-process profile payload under the wrong key.
    const invoke = vi.fn(async (command: string) => {
      if (command === 'plugin:crystal-dev-profile|begin') {
        return { sessionId: 'session-1', path: '/tmp/crystal-profile.ndjson' };
      }
      if (command === 'plugin:crystal-dev-profile|finish') {
        return '/tmp/crystal-profile.ndjson';
      }
    });

    const host = createNativeProfileRecordingHost(invoke);

    await expect(
      host.begin({ startedAtUnixMs: 1_700_000_000_000, platform: 'macos', build: 'dev' }),
    ).resolves.toEqual({ sessionId: 'session-1', path: '/tmp/crystal-profile.ndjson' });
    await host.append('session-1', '{"kind":"react-commit"}\n');
    await expect(
      host.finish('session-1', {
        finishedAtUnixMs: 1_700_000_000_500,
        seq: 3,
        reactCommitCount: 1,
        renderFrameCount: 1,
        droppedCount: 0,
      }),
    ).resolves.toBe('/tmp/crystal-profile.ndjson');

    expect(invoke).toHaveBeenNthCalledWith(1, 'plugin:crystal-dev-profile|begin', {
      start: { startedAtUnixMs: 1_700_000_000_000, platform: 'macos', build: 'dev' },
    });
    expect(invoke).toHaveBeenNthCalledWith(2, 'plugin:crystal-dev-profile|append', {
      sessionId: 'session-1',
      ndjson: '{"kind":"react-commit"}\n',
    });
    expect(invoke).toHaveBeenNthCalledWith(3, 'plugin:crystal-dev-profile|finish', {
      sessionId: 'session-1',
      stop: {
        finishedAtUnixMs: 1_700_000_000_500,
        seq: 3,
        reactCommitCount: 1,
        renderFrameCount: 1,
        droppedCount: 0,
      },
    });
  });
});
