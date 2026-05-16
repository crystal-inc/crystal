import type { WorkspaceDoc } from '@repo/workspace';
import type { BridgeImplementation } from '@repo/ai/bridge';
import type { PresenceProvider } from '@repo/renderer';
import { createBridgeEvents } from './events';
import { createBridgeRead } from './read';
import { createTransact } from './transact';
import { createSession } from './session';
import { createAwarenessAPI } from './awareness';
import { createPreview } from './preview';

export function createBridge(
  doc: WorkspaceDoc,
  presence: PresenceProvider,
  workspaceSignal: AbortSignal,
): BridgeImplementation {
  return {
    events: createBridgeEvents(doc),
    read: createBridgeRead(doc),
    transact: createTransact(doc),
    session: createSession(doc),
    awareness: createAwarenessAPI(presence),
    preview: createPreview(presence),
    workspaceSignal,
  };
}
