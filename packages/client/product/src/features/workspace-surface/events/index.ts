import type { WorkspaceEvents } from '@repo/workspace/surface';
import type { WorkspaceDoc } from '@repo/workspace';
import type { PresenceProvider } from '@repo/renderer';
import { createSceneEvents } from './scene';
import { createTokenEvents } from './tokens';
import { createSelectionEvents } from './selection';
import { createViewportEvents } from './viewport';
import { createToolEvents } from './tool';
import { createPageEvents } from './page';
import { createAwarenessEvents } from './awareness';

export function createWorkspaceEvents(
  doc: WorkspaceDoc,
  presence: PresenceProvider,
): WorkspaceEvents {
  return {
    ...createSceneEvents(doc),
    ...createTokenEvents(doc),
    ...createSelectionEvents(),
    ...createViewportEvents(),
    ...createToolEvents(),
    ...createPageEvents(),
    ...createAwarenessEvents(presence),
  };
}
