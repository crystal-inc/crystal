import { useRef, useState, useMemo, type ReactNode } from 'react';
import { isImageMime, isSvgFile } from '@repo/shared';
import { useMountEffect } from '@repo/shared/react';
import { createEngine } from '@/features/editor/core/engine/setupEngine';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { presenceProvider } from '@/features/editor/core/engine/presenceProvider';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { CanvasContext, type CanvasContextValue } from '../canvas/CanvasContext';
import { loadGoogleFont } from '@/features/editor/core/fonts/loadFont';
import { NodeSyncRenderer, SelectionHandler } from '@repo/renderer';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { installPreviewConsumer } from '@/features/ai-preview/installPreviewConsumer';

/** PixiJS canvas container — engine lifecycle, drag detection, provides CanvasContext. */
export function EditorCanvasRoot({ children }: { children?: ReactNode }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const dragDepth = useRef(0);
  const [isDraggingImage, setIsDraggingImage] = useState(false);

  useMountEffect(() => {
    loadGoogleFont('Inter', [100, 200, 300, 400, 500, 600, 700, 800, 900]);
  });

  useMountEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let cancelled = false;
    const engine = createEngine();
    const provider = createStateProvider();

    // Holds teardown for the preview consumer subscription; set after init resolves.
    let previewTeardown: (() => void) | null = null;

    engine.init(container, provider, presenceProvider).then(() => {
      if (cancelled) {
        engine.destroy();
        return;
      }

      const renderer = engine.rendering.getPlugins().find(
        (p): p is NodeSyncRenderer => p instanceof NodeSyncRenderer,
      );
      const selectionHandler = engine.interactions.getPlugins().find(
        (p): p is SelectionHandler => p instanceof SelectionHandler,
      );

      if (!renderer || !selectionHandler) {
        console.warn('[ai-preview] required engine plugins not found — preview disabled');
        return;
      }

      const safeRenderer = renderer;
      const safeSelectionHandler = selectionHandler;

      // Wire the preview consumer for the active page; re-install on page switch.
      let previewCtrl: AbortController | null = null;

      // The scene graph attachment is the canonical signal that "a page is
      // ready to render" — it's swapped per page by useBootstrapWorkspace's
      // attachActivePageScene. We tear down + reinstall whenever it flips,
      // and use the renderer's OWN view of the active page container so we
      // never have to reconcile our pageId notion with the renderer's
      // internal map key (which may be `'__default__'` until engine context
      // propagates a real page id).
      let installedGraph: unknown = null;

      function reconcile(): void {
        const sceneGraph = useSceneStore.getState().graph;
        if (sceneGraph === installedGraph && previewCtrl && sceneGraph !== null) return;
        previewCtrl?.abort();
        previewCtrl = null;
        installedGraph = null;
        if (!sceneGraph) return;
        // The renderer's active page container is the source of truth for
        // where ghosts attach. If it isn't ready yet, bail — we'll retry
        // on the next scene/page change.
        const pageContainer =
          safeRenderer.getActivePageContainer?.() ??
          safeRenderer.getPageContainer(useActivePageStore.getState().activePageId ?? '__default__');
        if (!pageContainer) return;
        previewCtrl = new AbortController();
        installedGraph = sceneGraph;
        installPreviewConsumer({
          presence: presenceProvider,
          renderer: safeRenderer,
          selectionHandler: safeSelectionHandler,
          sceneGraph,
          pageId: useActivePageStore.getState().activePageId ?? '__default__',
          signal: previewCtrl.signal,
          resolveVariable: (path, _expectedType) => {
            const store = getCurrentDoc()?.variableStore;
            return store ? (store.resolve(path) ?? null) : null;
          },
        });
      }

      reconcile();
      const unsubPage = useActivePageStore.subscribe(reconcile);
      const unsubScene = useSceneStore.subscribe(reconcile);

      previewTeardown = () => {
        unsubPage();
        unsubScene();
        previewCtrl?.abort();
        previewCtrl = null;
        installedGraph = null;
      };
    }).catch((err) => {
      if (!cancelled) console.error('CanvasEngine init failed:', err);
    });

    return () => {
      cancelled = true;
      previewTeardown?.();
      previewTeardown = null;
      engine.destroy();
    };
  });

  function hasImageFile(e: React.DragEvent) {
    return Array.from(e.dataTransfer.items).some((i) => {
      if (i.kind !== 'file') return false;
      if (isImageMime(i.type)) return true;
      // Finder drags of `.svg` (and sometimes other images) commonly omit
      // the MIME — fall back to filename via `getAsFile()`, which during
      // dragenter / dragover exposes name + size but not readable contents.
      const file = i.getAsFile();
      return file ? isSvgFile(file) : false;
    });
  }

  function onDragEnter(e: React.DragEvent) {
    if (!hasImageFile(e)) return;
    dragDepth.current += 1;
    setIsDraggingImage(true);
  }

  function onDragLeave() {
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setIsDraggingImage(false);
  }

  function onDrop() {
    dragDepth.current = 0;
    setIsDraggingImage(false);
  }

  const value: CanvasContextValue = useMemo(() => ({
    state: { isDraggingImage },
    actions: {},
    meta: {},
  }), [isDraggingImage]);

  return (
    <CanvasContext value={value}>
      <div
        ref={containerRef}
        className="absolute inset-0"
        onDragEnter={onDragEnter}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        {children}
      </div>
    </CanvasContext>
  );
}
