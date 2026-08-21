import type {
  ProfileRecordingHost,
  ProfileRecordingSession,
} from '@repo/product/platform';

export type NativeProfileRecordingInvoke = (
  command: string,
  args?: unknown,
) => Promise<unknown>;

export function createNativeProfileRecordingHost(
  invokeFn: NativeProfileRecordingInvoke,
): ProfileRecordingHost {
  return {
    begin(start) {
      return invokeFn('plugin:crystal-dev-profile|begin', { start }) as Promise<ProfileRecordingSession>;
    },
    async append(sessionId, ndjson) {
      await invokeFn('plugin:crystal-dev-profile|append', { sessionId, ndjson });
    },
    finish(sessionId, stop) {
      return invokeFn('plugin:crystal-dev-profile|finish', { sessionId, stop }) as Promise<string>;
    },
  };
}
