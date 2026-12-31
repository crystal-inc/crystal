import type { DocumentCreationOrigin } from '@repo/api-contracts';
import { bindProductTracker } from './productAnalytics';

/**
 * Capture the initiating account before asynchronous creation. Report once
 * only when a file exists, without sending its identity or contents.
 * Analytics must never affect creation.
 */
export function bindDocumentCreation(
  origin?: DocumentCreationOrigin,
): () => void {
  if (!origin) return () => {};
  try {
    const track = bindProductTracker();
    let recorded = false;
    return () => {
      if (recorded) return;
      recorded = true;
      try {
        track({ type: 'document.created', origin });
      } catch {
        // Telemetry must not interrupt creation.
      }
    };
  } catch {
    return () => {};
  }
}
