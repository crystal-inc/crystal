import type { WorkspaceSurface, WorkspaceActions } from '@repo/workspace/surface';
import { AtomicError, WorkspaceActionRunner, type WorkspaceDoc } from '@repo/workspace';
import type { PresenceProvider } from '@repo/renderer';
import * as actions from '@/features/editor/core/operations';
import { createWorkspaceEvents } from './events';
import { createWorkspaceReads } from './reads';
import { createWorkspaceAwareness } from './awareness';
import { workspaceControls } from './controls';
import { createSavedSamples } from './savedSamples';

/**
 * Build the WorkspaceSurface for plugins. The surface exposes:
 *   - events / reads / awareness — wired to product stores, document, and presence
 *   - actions — direct re-exports of canonical core/operations (SSOT)
 *   - controls — session-state mutators (viewport focus, etc.)
 *   - transact — runs plugin batches through the canonical workspace action boundary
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
  const savedSamples = createSavedSamples(doc);
  const actionRunner = new WorkspaceActionRunner(doc, { ownerId: 'workspace-surface' });

  async function transact<T>(label: string, fn: (a: WorkspaceActions) => Promise<T>): Promise<T> {
    const result = await actionRunner.run(label, () => fn(actions));
    if (result.ok) return result.value;
    throw new AtomicError(label, result.error.cause, result.error.rolledBack);
  }

  async function ephemeral<T>(fn: (a: WorkspaceActions) => Promise<T>): Promise<T> {
    return doc.ephemeral(() => fn(actions));
  }

  return { events, reads, awareness, savedSamples, actions, controls: workspaceControls, transact, ephemeral, signal: workspaceSignal };
}
