import { describe, expect, it, vi } from 'vitest';
import { createWorkspacePreviewRenderer } from '@/features/workspace-preview/generation/previewRenderer';

describe('createWorkspacePreviewRenderer', () => {
  it('returns no renderer when a drawing context cannot be created', () => {
    const canvas = {
      getContext: vi.fn(() => null),
    } as unknown as HTMLCanvasElement;

    expect(
      createWorkspacePreviewRenderer({ createCanvas: () => canvas }),
    ).toBeNull();
  });
});
