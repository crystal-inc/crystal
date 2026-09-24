import type { WorkspacePreviewManifest } from '@repo/workspace';
import type { WorkspacePreviewView } from '../context/WorkspacePreviewRuntimeContext';
import { workspacePreviewRendererVersion } from '../config';
import type { Theme } from '@/shared/types/theme';

export function previewViewFor(
  manifest: WorkspacePreviewManifest,
  src: string | null,
  theme: Theme,
): WorkspacePreviewView {
  const currentVersion =
    manifest.rendererVersion === workspacePreviewRendererVersion(theme);
  const visibleSrc = currentVersion ? src : null;
  return {
    src: visibleSrc,
    hasPreview: visibleSrc !== null,
    needsRepair: visibleSrc === null || manifest.status !== 'fresh',
    status: manifest.status,
  };
}
