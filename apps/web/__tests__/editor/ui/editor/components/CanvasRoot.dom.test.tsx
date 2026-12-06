import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement, type ReactNode } from 'react';

// Reader preferences use the same localStorage-backed stores as Product.
import '../../../../../../../packages/client/product/__tests__/_setup/localStorage';

const rendererKind = vi.hoisted(() => ({ value: 'wasm' as 'wasm' | 'native' }));

vi.mock('@/platform', () => ({
  getClientHost: () => ({ renderer: { kind: rendererKind.value }, files: {} }),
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

async function renderCanvas(children: ReactNode) {
  const [
    { WorkspaceDoc },
    { createMainCanvasSession },
    { CanvasSessionProvider },
    { WorkspaceDocProvider },
  ] = await Promise.all([
    import('@repo/workspace'),
    import('@/features/editor/core/workspace/canvasSession'),
    import('@/features/editor/core/workspace/CanvasSessionContext'),
    import('@/features/editor/core/workspace/WorkspaceDocContext'),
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
    createElement(WorkspaceDocProvider, {
      value: doc,
      children: createElement(CanvasSessionProvider, {
        value: session,
        children,
      }),
    }),
  );
}

// Resolve the real module graph while collecting this test file. The diagnostic
// assertion still enters both lazy boundaries through CanvasRoot.
vi.stubEnv('VITE_E2E', 'true');
try {
  await Promise.all([
    import('@/features/e2e-fixtures/E2EBridge'),
    import('@/features/e2e-fixtures/candidate-render/CandidateRenderE2EBridge'),
  ]);
} finally {
  vi.unstubAllEnvs();
}

describe('EditorCanvasRoot', () => {
  afterEach(() => {
    cleanup();
    for (const release of releases.splice(0).reverse()) release();
    localStorage.clear();
    vi.unstubAllEnvs();
    vi.resetModules();
    rendererKind.value = 'wasm';
  });

  it('mounts the E2E renderer diagnostic beside the canvas accessibility root', async () => {
    vi.stubEnv('VITE_E2E', 'true');
    const { EditorCanvasRoot } =
      await import('@/features/editor/ui/editor/components/CanvasRoot');

    await renderCanvas(
      createElement(EditorCanvasRoot, {
        children: createElement('div', {
          'data-canvas-accessibility-root': '',
        }),
      }),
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
      createElement(EditorCanvasRoot, {
        children: createElement('div', { 'data-canvas-probe': '' }),
      }),
    );

    const root = container.querySelector('[data-canvas-probe]')?.parentElement;
    expect(root?.style.backgroundColor).toBe('rgb(17, 34, 51)');
  });

  it('uses the native reveal value over its opening canvas cover', async () => {
    vi.stubEnv('VITE_E2E', 'false');
    rendererKind.value = 'native';
    const { useAppThemeStore } = await import('@/shared/stores/theme');
    useAppThemeStore.getState().setTheme('light');
    const { EditorCanvasRoot } =
      await import('@/features/editor/ui/editor/components/CanvasRoot');

    const { container } = await renderCanvas(
      createElement(EditorCanvasRoot, {
        children: createElement('div', { 'data-canvas-probe': '' }),
      }),
    );

    const root = container.querySelector('[data-canvas-probe]')?.parentElement;
    expect(root?.style.backgroundColor).toBe(
      'var(--native-canvas-reveal, #fafafa)',
    );
  });
});
