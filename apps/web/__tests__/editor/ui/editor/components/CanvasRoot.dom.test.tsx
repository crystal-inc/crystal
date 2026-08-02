import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import React from 'react';

const rendererKind = vi.hoisted(() => ({ value: 'wasm' as 'wasm' | 'native' }));

vi.mock('@/platform', () => ({
  getClientHost: () => ({ renderer: { kind: rendererKind.value } }),
}));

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
    // `vi.resetModules()` re-evaluates the preference store, so there is no
    // persisted state to clear between cases. (This environment has no
    // `localStorage` global at all: Node's experimental one stays undefined
    // without `--localstorage-file`, and jsdom leaves the existing global.)
    vi.unstubAllEnvs();
    vi.resetModules();
    rendererKind.value = 'wasm';
  });

  it('mounts the E2E renderer diagnostic beside the canvas accessibility root', async () => {
    vi.stubEnv('VITE_E2E', 'true');
    const { EditorCanvasRoot } = await import('@/features/editor/ui/editor/components/CanvasRoot');

    render(
      <EditorCanvasRoot>
        <div data-canvas-accessibility-root="" />
      </EditorCanvasRoot>,
    );

    // The bridge sits behind `lazy()`, and its first evaluation pulls the whole
    // editor store graph through the transform pipeline — comfortably past the
    // 1s default. Wait on the boundary explicitly rather than on module timing.
    const diagnostic = await screen.findByLabelText(
      'Canvas renderer: Loading',
      {},
      { timeout: 5_000 },
    );
    expect(document.querySelector('[data-canvas-accessibility-root]')).not.toBeNull();
    expect(diagnostic.closest('[data-canvas-accessibility-root]')).toBeNull();
  });

  it('paints the local canvas preference on the renderer host', async () => {
    vi.stubEnv('VITE_E2E', 'false');
    const { useCanvasPreferencesStore } = await import(
      '@/features/editor/core/stores/canvasPreferences'
    );
    useCanvasPreferencesStore
      .getState()
      .setBackground({ pattern: 'plain', color: '#112233' });
    const { EditorCanvasRoot } = await import(
      '@/features/editor/ui/editor/components/CanvasRoot'
    );

    const { container } = render(
      <EditorCanvasRoot>
        <div data-canvas-probe='' />
      </EditorCanvasRoot>,
    );

    const root = container.querySelector('[data-canvas-probe]')?.parentElement;
    expect(root?.style.backgroundColor).toBe('rgb(17, 34, 51)');
  });

  it('keeps the native renderer host transparent', async () => {
    vi.stubEnv('VITE_E2E', 'false');
    rendererKind.value = 'native';
    const { EditorCanvasRoot } = await import(
      '@/features/editor/ui/editor/components/CanvasRoot'
    );

    const { container } = render(
      <EditorCanvasRoot>
        <div data-canvas-probe='' />
      </EditorCanvasRoot>,
    );

    const root = container.querySelector('[data-canvas-probe]')?.parentElement;
    expect(root?.style.backgroundColor).toBe('');
  });
});
