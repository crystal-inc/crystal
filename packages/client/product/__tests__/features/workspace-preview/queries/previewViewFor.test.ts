import { describe, expect, it } from 'vitest';
import type { WorkspacePreviewManifest } from '@repo/workspace';
import { previewViewFor } from '@/features/workspace-preview/queries/previewViewFor';

const manifest = {
  rendererVersion: '8:dark',
  status: 'fresh',
} as WorkspacePreviewManifest;

describe('previewViewFor', () => {
  it('hides a previously baked light canvas and schedules its replacement', () => {
    expect(
      previewViewFor({ ...manifest, rendererVersion: '2' }, 'blob:old', 'dark'),
    ).toMatchObject({ src: null, hasPreview: false, needsRepair: true });
  });

  it('shows the current preview without requesting another render', () => {
    expect(previewViewFor(manifest, 'blob:current', 'dark')).toMatchObject({
      src: 'blob:current',
      hasPreview: true,
      needsRepair: false,
    });
  });

  it('hides a preview baked for the other theme', () => {
    expect(previewViewFor(manifest, 'blob:dark', 'light')).toMatchObject({
      src: null,
      hasPreview: false,
      needsRepair: true,
    });
  });

  it('retains a stale current-version image while requesting a new render', () => {
    expect(
      previewViewFor({ ...manifest, status: 'stale' }, 'blob:current', 'dark'),
    ).toMatchObject({
      src: 'blob:current',
      hasPreview: true,
      needsRepair: true,
    });
  });
});
