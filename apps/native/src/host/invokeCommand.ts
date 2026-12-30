import type { InvokeArgs, InvokeOptions } from '@tauri-apps/api/core';

type TauriInternals = {
  invoke<T>(
    command: string,
    args: InvokeArgs,
    options?: InvokeOptions,
  ): Promise<T>;
};

/** Rejections kept for `rejectedCommand`: enough for the few in flight at once. */
const RECENT_REJECTIONS = 16;
/** The latest command rejections, newest first. Never leaves this module. */
const recent: { command: string; reason: unknown }[] = [];

function remember(command: string, reason: unknown): void {
  // An empty reason matches every other empty error, so it names nothing.
  if (reason === null || reason === undefined) return;
  recent.unshift({ command, reason });
  if (recent.length > RECENT_REJECTIONS) recent.pop();
}

/**
 * The one way the app calls a command of its shell: Tauri's own `invoke`, which
 * also remembers what each command rejected with. Tauri's is the same async
 * function around the same inner promise. Only that inner promise is observed,
 * so the one returned here settles exactly as before, and a rejection its
 * caller leaves unhandled is still reported as unhandled.
 */
export async function invoke<T>(
  command: string,
  args: InvokeArgs = {},
  options?: InvokeOptions,
): Promise<T> {
  const answer = (
    window as unknown as { __TAURI_INTERNALS__: TauriInternals }
  ).__TAURI_INTERNALS__.invoke<T>(command, args, options);
  answer.then(undefined, (reason: unknown) => remember(command, reason));
  return answer;
}

/**
 * The command that rejected with `reason`. Most commands reject with plain text,
 * so two can share a reason: an unhandled rejection is reported right after it
 * happens, which makes the latest one its source.
 */
export function rejectedCommand(reason: unknown): string | undefined {
  return recent.find((rejection) => rejection.reason === reason)?.command;
}
