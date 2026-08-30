import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorkspacePreviewRenderer } from '@/features/workspace-preview/generation/previewRenderer';

const createBrowserWorkspacePreviewRenderer = vi.hoisted(() => vi.fn());

vi.mock(
  '@/features/workspace-preview/generation/WebWorkspacePreviewRenderer',
  () => ({ createBrowserWorkspacePreviewRenderer }),
);

afterEach(() => {
  vi.clearAllMocks();
});

describe('createWorkspacePreviewRenderer', () => {
  it('returns no renderer when a drawing context cannot be created', () => {
    const canvas = {
      getContext: vi.fn(() => null),
    } as unknown as HTMLCanvasElement;

    expect(
      createWorkspacePreviewRenderer({ createCanvas: () => canvas }),
    ).toBeNull();
    expect(createBrowserWorkspacePreviewRenderer).not.toHaveBeenCalled();
  });

  it('probes a disposable canvas and gives the renderer a fresh-canvas factory', () => {
    const loseContext = vi.fn();
    const getContext = vi.fn(() => ({
      getExtension: vi.fn(() => ({ loseContext })),
    }));
    const probeCanvas = { getContext } as unknown as HTMLCanvasElement;
    const createCanvas = vi.fn(() => probeCanvas);
    const renderer = { render: vi.fn(), destroy: vi.fn() };
    createBrowserWorkspacePreviewRenderer.mockReturnValue(renderer);

    expect(createWorkspacePreviewRenderer({ createCanvas })).toBe(renderer);

    expect(getContext).toHaveBeenCalledWith(
      'webgl2',
      expect.objectContaining({ stencil: true }),
    );
    expect(loseContext).toHaveBeenCalledOnce();
    expect(createBrowserWorkspacePreviewRenderer).toHaveBeenCalledWith(
      createCanvas,
    );
  });
});
