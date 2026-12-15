import type {
  WorkspaceSurface,
  WorkspaceActions,
  WorkspaceTransactionReads,
} from '@repo/workspace/surface';
import {
  AtomicError,
  WorkspaceActionRunner,
  type WorkspaceDoc,
} from '@repo/workspace';
import type { PresenceProvider } from '@repo/renderer';
import { createWorkspaceOperationContext } from '@/features/editor/core/workspace/workspaceOperationContext';
import * as actions from '@/features/editor/core/operations';
import { createWorkspaceEvents } from './events';
import { createWorkspaceReads } from './reads';
import { createWorkspaceAwareness } from './awareness';
import { workspaceControls } from './controls';

/**
 * Build the WorkspaceSurface for plugins. The surface exposes:
 *   - events / reads / awareness: wired to product stores, document, and presence
 *   - actions: direct re-exports of canonical core/operations (SSOT)
 *   - controls: session-state mutators (viewport focus, etc.)
 *   - transact: acquires a page for both reads and writes in a workspace action
 *   - signal: a long-lived AbortSignal that fires when the workspace exits
 */
export function createWorkspaceSurface(
  doc: WorkspaceDoc,
  presence: PresenceProvider,
  workspaceSignal: AbortSignal,
): WorkspaceSurface {
  const events = createWorkspaceEvents(doc, presence);
  const reads = createWorkspaceReads(doc);
  const awareness = createWorkspaceAwareness(presence);
  const actionRunner = new WorkspaceActionRunner(doc, {
    ownerId: 'workspace-surface',
  });

  async function transact<T>(
    label: string,
    fn: (
      actions: WorkspaceActions,
      reads: WorkspaceTransactionReads,
    ) => Promise<T>,
  ): Promise<T> {
    const result = await actionRunner.run(
      label,
      async (mutation, actionScope) => {
        const binding = createWorkspaceOperationContext({
          document: doc,
          mutation,
          origin: actionScope.origin,
          signal: workspaceSignal,
        });
        const { graph, page } = binding.context;
        try {
          binding.assertSucceeded();
          const value = await fn(
            actions.createBoundWorkspaceActions(binding.context),
            {
              ownsDocument(document) {
                binding.assertSucceeded();
                return document === doc;
              },
              getNode(id) {
                binding.assertSucceeded();
                return graph.getNode(id) ?? null;
              },
              resolveComponentSet(id) {
                binding.assertSucceeded();
                return (
                  doc.componentRegistry.resolveComponentSet({
                    pageId: page.id,
                    nodeId: id,
                  })?.node ?? null
                );
              },
            },
          );
          binding.assertSucceeded();
          return value;
        } finally {
          binding.close();
        }
      },
    );
    if (result.ok) return result.value;
    throw new AtomicError(label, result.error.cause, result.error.rolledBack);
  }

  async function ephemeral<T>(
    fn: (a: WorkspaceActions) => Promise<T>,
  ): Promise<T> {
    return doc.ephemeral(() => fn(actions));
  }

  return {
    events,
    reads,
    awareness,
    actions,
    controls: workspaceControls,
    transact,
    ephemeral,
    signal: workspaceSignal,
  };
}
