import type { ImportFailureCode, ImportSource } from '@repo/api-contracts';
import { observeProduct } from '@/features/product-analytics/core/observe';

/** What a failure means at the step an attempt has reached. */
export type FailureAt = (error: unknown) => ImportFailureCode;

/**
 * Runs one attempt and reports why it failed to analytics, once, as a closed
 * code: never the address, the file or the error's text. Giving up is not a
 * failure.
 */
export async function reportImportFailure<T>(
  signal: AbortSignal,
  report: {
    readonly source: ImportSource;
    /** Who captured a web page: Crystal's service, or this device. */
    readonly engine?: 'crystal' | 'device';
  },
  attempt: (reached: (failure: FailureAt) => void) => Promise<T>,
): Promise<T> {
  let failure: FailureAt = () => 'unknown';
  try {
    return await attempt((next) => {
      failure = next;
    });
  } catch (error) {
    if (!signal.aborted)
      observeProduct({
        type: 'import.failed',
        source: report.source,
        code: failure(error),
        ...(report.engine ? { engine: report.engine } : {}),
      });
    throw error;
  }
}
