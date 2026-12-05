import type { WorkspaceDoc } from '@repo/workspace';
import type { OpenedWorkspace } from './types';

/** How long a lease waits for an editor before it closes anyway. */
const HANDOFF_SAFETY_NET_MS = 60_000;

/** Leases kept open until an editor holds the same document, so it is not loaded twice. */
const handoffs = new Map<WorkspaceDoc, Set<() => void>>();

/** Keep `opened` until an editor on its document claims it (`claimDocumentHandoff`). */
export function handOffToEditor(
  opened: OpenedWorkspace,
  lifetime?: AbortSignal,
): void {
  const { doc } = opened;
  const release = () => {
    const pending = handoffs.get(doc);
    if (!pending?.delete(release)) return;
    if (pending.size === 0) handoffs.delete(doc);
    clearTimeout(timer);
    lifetime?.removeEventListener('abort', release);
    opened.close().catch((error: unknown) => {
      console.error('Closing a handed-off document failed:', error);
    });
  };
  const pending = handoffs.get(doc) ?? new Set();
  pending.add(release);
  handoffs.set(doc, pending);
  const timer = setTimeout(release, HANDOFF_SAFETY_NET_MS);
  lifetime?.addEventListener('abort', release, { once: true });
  if (lifetime?.aborted) release();
}

/** The editor holds `doc` now: close the leases handed off to it. */
export function claimDocumentHandoff(doc: WorkspaceDoc): void {
  for (const release of [...(handoffs.get(doc) ?? [])]) release();
}
