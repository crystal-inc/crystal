import type { WorkspaceSurface, WorkspaceActions } from '@repo/workspace/surface';
import type { WorkspaceDoc } from '@repo/workspace';
import type { PresenceProvider } from '@repo/renderer';
import * as actions from '@/features/editor/core/operations';
import { createWorkspaceEvents } from './events';
import { createWorkspaceReads } from './reads';
import { createWorkspaceAwareness } from './awareness';

/**
 * Build the WorkspaceSurface for plugins. The surface exposes:
 *   - events / reads / awareness — wired to apps/web stores + doc + presence
 *   - actions — direct re-exports of canonical core/operations (SSOT)
 *   - transact — wraps doc.labeledTransact so plugins can batch mutations as one undo
 *   - signal — a long-lived AbortSignal that fires when the workspace exits
 */
export function createWorkspaceSurface(
  doc: WorkspaceDoc,
  presence: PresenceProvider,
  workspaceSignal: AbortSignal,
): WorkspaceSurface {
  const events = createWorkspaceEvents(doc, presence);
  const reads = createWorkspaceReads(doc);
  const awareness = createWorkspaceAwareness(presence);

  async function transact<T>(label: string, fn: (a: WorkspaceActions) => Promise<T>): Promise<T> {
    let result!: T;
    let captured = false;
    let error: unknown;
    doc.labeledTransact(label, () => {
      fn(actions).then(
        (r) => { result = r; captured = true; },
        (e) => { error = e; captured = true; },
      );
    });
    await Promise.resolve();
    if (!captured) {
      console.warn('[workspace-surface] transact() fn was async; writes after first await fall outside the labeled txn');
    }
    if (error) throw error;
    return result;
  }

  return { events, reads, awareness, actions, transact, signal: workspaceSignal };
}
