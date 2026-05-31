import type { WorkspaceSurface, WorkspaceActions } from '@repo/workspace/surface';
import type { WorkspaceDoc } from '@repo/workspace';
import type { PresenceProvider } from '@repo/renderer';
import * as actions from '@/features/editor/core/operations';
import { createWorkspaceEvents } from './events';
import { createWorkspaceReads } from './reads';
import { createWorkspaceAwareness } from './awareness';
import { workspaceControls } from './controls';
import { createSavedSamples } from './savedSamples';

/**
 * Build the WorkspaceSurface for plugins. The surface exposes:
 *   - events / reads / awareness — wired to apps/web stores + doc + presence
 *   - actions — direct re-exports of canonical core/operations (SSOT)
 *   - controls — session-state mutators (viewport focus, etc.)
 *   - transact — wraps doc.atomic so plugins can batch mutations as one undo, with full async support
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

  async function transact<T>(label: string, fn: (a: WorkspaceActions) => Promise<T>): Promise<T> {
    return doc.atomic(label, () => fn(actions));
  }

  async function ephemeral<T>(fn: (a: WorkspaceActions) => Promise<T>): Promise<T> {
    return doc.ephemeral(() => fn(actions));
  }

  return { events, reads, awareness, savedSamples, actions, controls: workspaceControls, transact, ephemeral, signal: workspaceSignal };
}
