import type { WorkspaceReads } from '@repo/workspace/surface';
import type { WorkspaceDoc } from '@repo/workspace';
import { createSceneReads } from './scene';
import { createVariableReads } from './variables';
import { createSelectionReads } from './selection';
import { createViewportReads } from './viewport';
import { createToolReads } from './tool';
import { createPageReads } from './page';
import { createThemeReads } from './theme';
import { createWorkspaceReads as createWorkspaceMetaReads } from './workspace';

export function createWorkspaceReads(doc: WorkspaceDoc): WorkspaceReads {
  return {
    ...createSceneReads(doc),
    ...createVariableReads(doc),
    ...createSelectionReads(),
    ...createViewportReads(),
    ...createToolReads(),
    ...createPageReads(doc),
    ...createThemeReads(),
    ...createWorkspaceMetaReads(doc),
  };
}
