import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { useRef } from 'react';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { CanvasStateProvider } from '@repo/renderer';
import { useBootstrapWorkspace } from '@/features/editor/core/workspace/useBootstrapWorkspace';
import { useCanvasEngine } from '@/features/editor/core/workspace/useCanvasEngine';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useCanvasAccessibilityStore } from '@/features/editor/core/accessibility/canvasAccessibilityStore';

vi.mock('@/features/editor/core/fonts/bootstrapBundledFonts', () => ({
  bootstrapBundledFonts: async () => {},
}));
vi.mock('@/features/editor/core/fonts/bootstrapWebFonts', () => ({
  startDocumentFontLoad: () => ({
    local: Promise.resolve(),
    done: Promise.resolve({ scanned: [], failed: [] }),
  }),
  createDocObserverHandle: () => ({ dispose() {}, rewireForScene() {} }),
}));

const nativeHost = vi.hoisted(() => ({
  setCanvasActive: vi.fn(),
  teardown: vi.fn(),
}));
vi.mock('@/platform', () => ({
  getClientHost: () => ({
    renderer: { kind: 'native', createHost: () => nativeHost },
  }),
}));
vi.mock('@/features/editor/core/engine/setupEngine', () => ({
  createRenderCoreEngine: () => {
    let unsubscribe = () => {};
    return {
      init(_container: HTMLElement, state: CanvasStateProvider) {
        unsubscribe = state.subscribe(() => state.getGraph());
      },
      destroy() {
        unsubscribe();
      },
      getLocalScene: () => null,
      getExportChannel: () => null,
      subscribeFirstFrame: () => () => {},
      paintNow() {},
      setFrameMetricsSink() {},
      setDebugTiles() {},
      setPhantomCheck() {},
    };
  },
}));

function Canvas({ signal }: { signal: AbortSignal }) {
  const ref = useRef<HTMLDivElement>(null);
  useCanvasEngine(ref, signal);
  return <div ref={ref} aria-label='Canvas' />;
}

function Editor({ doc }: { doc: WorkspaceDoc }) {
  const boot = useBootstrapWorkspace(doc.id, doc);
  return boot.state === 'ready' ? (
    <Canvas signal={boot.surface.signal} />
  ) : null;
}

afterEach(() => {
  cleanup();
  useCanvasAccessibilityStore.getState().setEnabled(false);
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('canvas workspace exit', () => {
  it.each([false, true])(
    'returns to dashboard with accessibility enabled=%s',
    async (enabled) => {
      vi.stubGlobal(
        'ResizeObserver',
        class {
          observe() {}
          disconnect() {}
        },
      );
      useCanvasAccessibilityStore.getState().setEnabled(enabled);
      const doc = await WorkspaceTesting.open({
        workspaceId: `canvas-exit-${enabled}`,
      });
      const view = render(<Editor doc={doc} />);
      await waitFor(() =>
        expect(nativeHost.setCanvasActive).toHaveBeenCalledWith(true),
      );

      view.rerender(<div aria-label='Dashboard'>Your workspaces</div>);

      expect(screen.getByLabelText('Dashboard').textContent).toBe(
        'Your workspaces',
      );
      expect(useSceneStore.getState().graph).toBeNull();
      expect(nativeHost.setCanvasActive).toHaveBeenLastCalledWith(false);
      expect(nativeHost.teardown).toHaveBeenCalledOnce();
      view.unmount();
      await doc.destroy();
    },
  );
});
