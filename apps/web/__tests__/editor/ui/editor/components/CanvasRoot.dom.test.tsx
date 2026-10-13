import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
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

const releases: Array<() => void> = [];

async function renderCanvas(children: React.ReactNode) {
  const [
    { WorkspaceDoc },
    { createMainCanvasSession },
    { CanvasSessionProvider },
  ] = await Promise.all([
    import('@repo/workspace'),
    import('@/features/editor/core/workspace/canvasSession'),
    import('@/features/editor/core/workspace/CanvasSessionContext'),
  ]);
  const doc = await WorkspaceDoc.createEphemeral({
    workspaceId: 'canvas-root-fixture',
    workspaceName: 'Canvas root fixture',
    clientId: 1,
  });
  const controller = new AbortController();
  const session = createMainCanvasSession(doc, controller.signal);
  releases.push(() => {
    controller.abort();
    session.content.release();
    doc.destroy();
  });
  return render(
    React.createElement(CanvasSessionProvider, { value: session, children }),
  );
}

describe('EditorCanvasRoot', () => {
  beforeAll(async () => {
    // Transform and initialize the real bridge dependencies as test setup.
    // Rendering below still crosses CanvasRoot's lazy/Suspense boundary, but
    // its DOM assertion does not also time the cold editor module graph.
    vi.stubEnv('VITE_E2E', 'true');
    try {
      await Promise.all([
        import('@/features/e2e-fixtures/E2EBridge'),
        import('@/features/e2e-fixtures/candidate-render/CandidateRenderE2EBridge'),
      ]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  afterEach(() => {
    cleanup();
    for (const release of releases.splice(0).reverse()) release();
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
    const { EditorCanvasRoot } =
      await import('@/features/editor/ui/editor/components/CanvasRoot');

    await renderCanvas(
      <EditorCanvasRoot>
        <div data-canvas-accessibility-root='' />
      </EditorCanvasRoot>,
    );

    const diagnostic = await screen.findByLabelText('Canvas renderer: Loading');
    expect(
      document.querySelector('[data-canvas-accessibility-root]'),
    ).not.toBeNull();
    expect(diagnostic.closest('[data-canvas-accessibility-root]')).toBeNull();
  });

  it('paints the local canvas preference on the renderer host', async () => {
    vi.stubEnv('VITE_E2E', 'false');
    const { useCanvasPreferencesStore } =
      await import('@/features/editor/core/stores/canvasPreferences');
    useCanvasPreferencesStore
      .getState()
      .setBackground({ pattern: 'plain', color: '#112233' });
    const { EditorCanvasRoot } =
      await import('@/features/editor/ui/editor/components/CanvasRoot');

    const { container } = await renderCanvas(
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
    const { EditorCanvasRoot } =
      await import('@/features/editor/ui/editor/components/CanvasRoot');

    const { container } = await renderCanvas(
      <EditorCanvasRoot>
        <div data-canvas-probe='' />
      </EditorCanvasRoot>,
    );

    const root = container.querySelector('[data-canvas-probe]')?.parentElement;
    expect(root?.style.backgroundColor).toBe('');
  });
});
