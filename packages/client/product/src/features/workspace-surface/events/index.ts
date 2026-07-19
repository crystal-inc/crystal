import type { WorkspaceEvents } from '@repo/workspace/surface';
import type { WorkspaceDoc } from '@repo/workspace';
import type { PresenceProvider } from '@repo/renderer';
import { createSceneEvents } from './scene';
import { createVariableEvents } from './variables';
import { createSelectionEvents } from './selection';
import { createViewportEvents } from './viewport';
import { createToolEvents } from './tool';
import { createPageEvents } from './page';
import { createAwarenessEvents } from './awareness';

export function createWorkspaceEvents(doc: WorkspaceDoc, presence: PresenceProvider): WorkspaceEvents {
  return {
    ...createSceneEvents(doc),
    ...createVariableEvents(doc),
    ...createSelectionEvents(),
    ...createViewportEvents(),
    ...createToolEvents(),
    ...createPageEvents(),
    ...createAwarenessEvents(presence),
  };
}
