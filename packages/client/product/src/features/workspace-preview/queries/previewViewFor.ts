import type { WorkspacePreviewManifest } from '@repo/workspace';
import type { WorkspacePreviewView } from '../context/WorkspacePreviewRuntimeContext';
import { WORKSPACE_PREVIEW_RENDERER_VERSION } from '../config';

export function previewViewFor(
  manifest: WorkspacePreviewManifest,
  src: string | null,
): WorkspacePreviewView {
  const currentVersion =
    manifest.rendererVersion === WORKSPACE_PREVIEW_RENDERER_VERSION;
  const visibleSrc = currentVersion ? src : null;
  return {
    src: visibleSrc,
    hasPreview: visibleSrc !== null,
    needsRepair: visibleSrc === null || manifest.status !== 'fresh',
    status: manifest.status,
  };
}
