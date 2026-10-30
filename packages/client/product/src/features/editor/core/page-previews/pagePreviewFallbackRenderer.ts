import { WorkspaceDoc } from '@repo/workspace';
import { loadEditorRenderCoreForPreview } from '@/features/editor/core/render-core/previewRenderCoreAdapter';
import { editorPreviewFontSource } from '@/features/workspace-preview/generation/previewFontSource';
import { WebWorkspacePreviewRenderer } from '@/features/workspace-preview/generation/WebWorkspacePreviewRenderer';
import type { PagePreviewFallbackRenderer } from './localPagePreviewBaker';
import {
  PAGE_PREVIEW_FRAMING,
  pagePreviewRenderDependencies,
} from './pagePreviewRendering';

/**
 * Page previews rendered on the editor's thread, for a host whose workers have
 * no WebGL2 `OffscreenCanvas`: the file-card renderer's queue and host, with a
 * page preview's framing, size and resources.
 */
export function createPagePreviewFallbackRenderer(): PagePreviewFallbackRenderer {
  return new WebWorkspacePreviewRenderer(
    {
      createCanvas: () => document.createElement('canvas'),
      loadRenderCore: loadEditorRenderCoreForPreview,
      createEphemeralFromSnapshot: WorkspaceDoc.createEphemeralFromSnapshot,
      ...pagePreviewRenderDependencies(editorPreviewFontSource),
    },
    PAGE_PREVIEW_FRAMING,
  );
}
