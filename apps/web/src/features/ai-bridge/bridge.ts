import type { WorkspaceDoc } from '@repo/workspace';
import type { BridgeImplementation } from '@repo/ai/bridge';
import type { PresenceProvider } from '@repo/renderer';
import { createWorkspaceEvents } from '@/features/workspace-surface/events';
import { createWorkspaceReads } from '@/features/workspace-surface/reads';
import { createWorkspaceAwareness } from '@/features/workspace-surface/awareness';
import { createTransact } from './transact';
import { createSession } from './session';
import { createPreview } from './preview';

export function createBridge(
  doc: WorkspaceDoc,
  presence: PresenceProvider,
  workspaceSignal: AbortSignal,
): BridgeImplementation {
  return {
    events: createWorkspaceEvents(doc, presence),
    read: createWorkspaceReads(doc),
    transact: createTransact(doc),
    session: createSession(doc),
    awareness: createWorkspaceAwareness(presence),
    preview: createPreview(presence),
    workspaceSignal,
  };
}
