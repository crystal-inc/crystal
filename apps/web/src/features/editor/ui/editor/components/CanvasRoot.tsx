import { useRef, useState, useMemo, type ReactNode } from 'react';
import { isImageMime, isSvgFile } from '@repo/shared';
import { useMountEffect } from '@repo/shared/react';
import { createEngine } from '@/features/editor/core/engine/setupEngine';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { presenceProvider } from '@/features/editor/core/engine/presenceProvider';
import { CanvasContext, type CanvasContextValue } from '../canvas/CanvasContext';
import { loadGoogleFont } from '@/features/editor/core/fonts/loadFont';
import { useSceneStore } from '@/features/editor/core/stores/scene';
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

      // Wire the preview consumer for the active page; re-install on page switch.
      let previewCtrl: AbortController | null = null;
      let installedGraph: unknown = null;

      function reconcile(): void {
        const sceneGraph = useSceneStore.getState().graph;
        if (sceneGraph === installedGraph && previewCtrl && sceneGraph !== null) return;
        previewCtrl?.abort();
        previewCtrl = null;
        installedGraph = null;
        if (!sceneGraph) return;

        const localScene = engine.getLocalScene();
        if (!localScene) return;

        previewCtrl = new AbortController();
        installedGraph = sceneGraph;
        installPreviewConsumer({
          presence: presenceProvider,
          sceneGraph,
          localScene,
          signal: previewCtrl.signal,
        });

        // LocalScene mutations are visible to the renderer only via dirty pull.
        // markAll() is the simple v1 — per-id optimization can come later.
        const offLocalScene = localScene.subscribe(() => {
          engine.markDirty();
        });
        previewCtrl.signal.addEventListener('abort', offLocalScene, { once: true });
      }

      reconcile();
      const unsubScene = useSceneStore.subscribe(reconcile);

      previewTeardown = () => {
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
