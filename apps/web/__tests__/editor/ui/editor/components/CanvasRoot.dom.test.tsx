import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import React from 'react';

vi.mock('@/features/editor/core/workspace/useCanvasEngine', () => ({
  useCanvasEngine: vi.fn(),
}));

vi.mock('@/features/editor/ui/editor/hooks/useImageDragDetection', () => ({
  useImageDragDetection: () => ({
    isDraggingImage: false,
    handlers: { onDragEnter: vi.fn(), onDragLeave: vi.fn(), onDrop: vi.fn() },
  }),
}));

describe('EditorCanvasRoot', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('mounts the E2E renderer diagnostic beside the canvas accessibility root', async () => {
    vi.stubEnv('VITE_E2E', 'true');
    const { EditorCanvasRoot } = await import('@/features/editor/ui/editor/components/CanvasRoot');

    render(
      <EditorCanvasRoot>
        <div data-canvas-accessibility-root="" />
      </EditorCanvasRoot>,
    );

    const diagnostic = await screen.findByLabelText('Canvas renderer: Loading');
    expect(document.querySelector('[data-canvas-accessibility-root]')).not.toBeNull();
    expect(diagnostic.closest('[data-canvas-accessibility-root]')).toBeNull();
  });
});
