import type { WorkspacePreviewManifest } from '@repo/workspace';
import type { WorkspacePreviewView } from '../context/WorkspacePreviewRuntimeContext';
import { workspacePreviewRendererVersion } from '../config';
import type { Theme } from '@/shared/types/theme';

export function previewViewFor(
  manifest: WorkspacePreviewManifest,
  src: string | null,
  theme: Theme,
  policy?: 'hosted-passive',
): WorkspacePreviewView {
  const hosted = policy === 'hosted-passive';
  const currentVersion = hosted
    ? manifest.rendererVersion === '4:light' && manifest.status === 'fresh'
    : manifest.rendererVersion === workspacePreviewRendererVersion(theme);
  const visibleSrc = currentVersion ? src : null;
  return {
    src: visibleSrc,
    hasPreview: visibleSrc !== null,
    needsRepair:
      !hosted && (visibleSrc === null || manifest.status !== 'fresh'),
    status: manifest.status,
  };
}
