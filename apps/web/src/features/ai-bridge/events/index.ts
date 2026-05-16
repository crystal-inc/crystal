import type { BridgeEvents } from '@repo/ai/bridge';
import type { WorkspaceDoc } from '@repo/workspace';
import { createSceneEvents } from './scene';
import { createVariableEvents } from './variables';
import { createSelectionEvents } from './selection';
import { createViewportEvents } from './viewport';
import { createToolEvents } from './tool';
import { createPageEvents } from './page';
import { createAwarenessEvents } from './awareness';
import { createCommandEvents, emitCommand } from './commands';

export { emitCommand };

export function createBridgeEvents(doc: WorkspaceDoc): BridgeEvents {
  return {
    ...createSceneEvents(doc),
    ...createVariableEvents(doc),
    ...createSelectionEvents(),
    ...createViewportEvents(),
    ...createToolEvents(),
    ...createPageEvents(),
    ...createAwarenessEvents(),
    ...createCommandEvents(),
  };
}
