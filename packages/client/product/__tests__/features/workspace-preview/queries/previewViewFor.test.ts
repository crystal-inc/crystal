import { describe, expect, it } from 'vitest';
import type { WorkspacePreviewManifest } from '@repo/workspace';
import { previewViewFor } from '@/features/workspace-preview/queries/previewViewFor';

const manifest = {
  rendererVersion: '2',
  status: 'fresh',
} as WorkspacePreviewManifest;

describe('previewViewFor', () => {
  it('hides a previously baked light canvas and schedules its replacement', () => {
    expect(
      previewViewFor({ ...manifest, rendererVersion: '1' }, 'blob:old'),
    ).toMatchObject({ src: null, hasPreview: false, needsRepair: true });
  });

  it('shows the current preview without requesting another render', () => {
    expect(previewViewFor(manifest, 'blob:current')).toMatchObject({
      src: 'blob:current',
      hasPreview: true,
      needsRepair: false,
    });
  });

  it('retains a stale current-version image while requesting a new render', () => {
    expect(
      previewViewFor({ ...manifest, status: 'stale' }, 'blob:current'),
    ).toMatchObject({
      src: 'blob:current',
      hasPreview: true,
      needsRepair: true,
    });
  });
});
