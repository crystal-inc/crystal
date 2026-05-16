import type { BridgeRead } from '@repo/ai/bridge';
import type { WorkspaceDoc } from '@repo/workspace';
import { createSceneReads } from './scene';
import { createVariableReads } from './variables';
import { createSelectionReads } from './selection';
import { createViewportReads } from './viewport';
import { createToolReads } from './tool';
import { createPageReads } from './page';
import { createThemeReads } from './theme';
import { createWorkspaceReads } from './workspace';

export function createBridgeRead(doc: WorkspaceDoc): BridgeRead {
  return {
    ...createSceneReads(doc),
    ...createVariableReads(doc),
    ...createSelectionReads(),
    ...createViewportReads(),
    ...createToolReads(),
    ...createPageReads(doc),
    ...createThemeReads(),
    ...createWorkspaceReads(doc),
  };
}
