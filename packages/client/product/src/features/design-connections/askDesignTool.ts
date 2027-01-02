import { ORPCError } from '@orpc/client';
import { orpcErrorCode } from '@/shared/api/orpcError';
import { createTaskLimit } from '@/shared/createTaskLimit';

/** How long to wait before asking again, each time the tool or the server could not answer. */
const RETRY_MS = [1_000, 3_000, 10_000];

/** A tool that asks for a longer pause is at an account's limit, not merely busy. */
const MAX_WAIT_S = 60;

export type AskDesignTool = <T>(
  ask: () => Promise<T>,
  signal: AbortSignal,
) => Promise<T>;

/** What a failure of the server's is to an importer, by the server's code; unset for any other. */
export function designToolError<Code extends string>(
  errors: Readonly<Record<string, Code>>,
  error: unknown,
): Code | undefined {
  const known = orpcErrorCode(error);
  return known !== undefined && Object.hasOwn(errors, known)
    ? errors[known]
    : undefined;
}

/** Whether the tool no longer lets Crystal in, so the user has to connect again. */
export const connectionEnded = (error: unknown): boolean =>
  orpcErrorCode(error) === 'DESIGN_TOOL_NOT_CONNECTED';

/**
 * Reads of a connected design tool: at most `atOnce` of them, each asked again while the tool is
 * only out of reach or asks for a short pause. A failure becomes the importer's own error, by its
 * server code.
 */
export function createDesignToolAsk<Code extends string>({
  atOnce,
  errors,
  unavailable,
  counted = false,
  isImportError,
  importError,
}: {
  readonly atOnce: number;
  readonly errors: Readonly<Record<string, Code>>;
  /** Out of reach, also what a lost connection is, which carries no code of the server's. */
  readonly unavailable: Code;
  /**
   * The tool counts every answer, also one lost on its way here: only an ask refused before it
   * was answered is asked again.
   */
  readonly counted?: boolean;
  isImportError(error: unknown): boolean;
  importError(code: Code, cause: unknown): Error;
}): AskDesignTool {
  const limit = createTaskLimit(atOnce);
  return async (ask, signal) => {
    for (let tries = 0; ; tries += 1) {
      try {
        return await limit(ask, signal);
      } catch (error) {
        signal.throwIfAborted();
        if (isImportError(error)) throw error;
        const code = designToolError(errors, error) ?? unavailable;
        const soon = retryAfterMs(error);
        const askAgain =
          soon !== null ||
          (code === unavailable &&
            (!counted || orpcErrorCode(error) === 'DESIGN_IMPORT_BUSY'));
        if (!askAgain || tries >= RETRY_MS.length)
          throw importError(code, error);
        await pause(soon ?? RETRY_MS[tries]!, signal);
      }
    }
  };
}

/** The wait the tool asked for, when it is short enough to sit out here. */
function retryAfterMs(error: unknown): number | null {
  if (!(error instanceof ORPCError)) return null;
  const { retryAfterSeconds } = (error.data ?? {}) as {
    retryAfterSeconds?: unknown;
  };
  return typeof retryAfterSeconds === 'number' &&
    retryAfterSeconds <= MAX_WAIT_S
    ? Math.max(1, retryAfterSeconds) * 1000
    : null;
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(signal.reason as Error);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop);
      resolve();
    }, ms);
    signal.addEventListener('abort', stop, { once: true });
  });
}
