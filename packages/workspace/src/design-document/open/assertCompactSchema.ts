import type { DocumentView } from '@repo/document-ops';
import { assertCurrentWorkspaceSchemaVersion } from '../workspaceSchema';
import { META_STORE_VERSION } from '../workspaceRoots';

/** A persisted model must be readable before any pending work joins a transport. */
export function assertCompactSchema(document: DocumentView): void {
  // A genuinely fresh document is seeded by the existing initialization path.
  if (!document.exists('meta', 'meta')) return;
  assertCurrentWorkspaceSchemaVersion(
    document.get('meta', 'meta', META_STORE_VERSION),
  );
}
