import {
  ProfileRecordingTerminalError,
  type ProfileRecordingTerminalErrorCode,
  type ProfileRecordingHost,
  type ProfileRecordingSession,
} from '@repo/product/platform';

interface NativeProfileRecordingError {
  code?: unknown;
  message?: unknown;
}

function isTerminalErrorCode(
  code: unknown,
): code is ProfileRecordingTerminalErrorCode {
  return code === 'stale-session' || code === 'no-active-session';
}

function errorPayload(error: unknown): NativeProfileRecordingError | null {
  if (typeof error === 'object' && error !== null) {
    return error as NativeProfileRecordingError;
  }
  if (typeof error !== 'string') return null;
  try {
    const parsed: unknown = JSON.parse(error);
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as NativeProfileRecordingError)
      : null;
  } catch {
    return null;
  }
}

function mappedInvokeError(error: unknown): unknown {
  const payload = errorPayload(error);
  if (isTerminalErrorCode(payload?.code)) {
    return new ProfileRecordingTerminalError(
      payload.code,
      typeof payload.message === 'string' ? payload.message : payload.code,
    );
  }
  if (typeof payload?.message === 'string') {
    return new Error(payload.message);
  }
  return error;
}

/*
 * Keep this adapter as the only place that knows how Tauri serializes command
 * failures. Product code sees a typed terminal ownership error or the original
 * transient rejection.
 */
async function invokeProfileCommand<T>(
  invokeFn: NativeProfileRecordingInvoke,
  command: string,
  args: unknown,
): Promise<T> {
  try {
    return (await invokeFn(command, args)) as T;
  } catch (error) {
    throw mappedInvokeError(error);
  }
}

export type NativeProfileRecordingInvoke = (
  command: string,
  args?: unknown,
) => Promise<unknown>;

export function createNativeProfileRecordingHost(
  invokeFn: NativeProfileRecordingInvoke,
): ProfileRecordingHost {
  return {
    begin(start) {
      return invokeProfileCommand<ProfileRecordingSession>(
        invokeFn,
        'plugin:crystal-dev-profile|begin',
        { start },
      );
    },
    async append(sessionId, ndjson) {
      await invokeProfileCommand<void>(
        invokeFn,
        'plugin:crystal-dev-profile|append',
        { sessionId, ndjson },
      );
    },
    finish(sessionId, stop) {
      return invokeProfileCommand<string>(
        invokeFn,
        'plugin:crystal-dev-profile|finish',
        { sessionId, stop },
      );
    },
  };
}
