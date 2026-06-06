/**
 * Initializes the PixiJS canvas engine inside the given container ref and
 * wires:
 *  - the preview consumer (subscribes to bridge preview payloads, applies
 *    them as LocalScene ghosts, re-installs on page switch)
 *  - canvas viewport-size tracking (ResizeObserver → useCanvasViewportSizeStore)
 *
 * Returns nothing — the engine takes over the DOM container on mount and
 * cleans up (engine, observer, subscriptions) on unmount.
 *
 * Mount ONCE at the editor's canvas root.
 */

import type { RefObject } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { onMsdfRegistered } from '@repo/renderer';
import { computeCombinedBounds } from '@repo/engine/geometry';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { createEngine } from '@/features/editor/core/engine/setupEngine';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { presenceProvider } from '@/features/editor/core/engine/presenceProvider';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { useAiPreviewStore } from '@/features/editor/core/stores/aiPreview';
import { installPreviewConsumer } from '@/features/editor/core/preview/installPreviewConsumer';

export function useCanvasEngine(containerRef: RefObject<HTMLDivElement | null>): void {
  useMountEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let cancelled = false;
    const engine = createEngine();
    const provider = createStateProvider();

    // Track CSS size of the canvas mount for viewport-focus math.
    useCanvasViewportSizeStore.getState().setSize(container.clientWidth, container.clientHeight);
    const resizeObserver = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      useCanvasViewportSizeStore.getState().setSize(width, height);
    });
    resizeObserver.observe(container);

    // Holds teardown for the preview consumer subscription; set after init resolves.
    let previewTeardown: (() => void) | null = null;
    // Teardown for the webfont-ready re-render listener (see below).
    let fontTeardown: (() => void) | null = null;

    engine.init(container, provider, presenceProvider).then(() => {
      if (cancelled) {
        engine.destroy();
        return;
      }

      // Google fonts (e.g. from a .fig import) load asynchronously; PixiJS text
      // measured before the face arrives renders in a fallback. Re-sync the
      // whole scene whenever any font finishes loading so glyphs reflow into the
      // real typeface.
      const onFontsLoaded = (): void => engine.markDirty();
      document.fonts?.addEventListener?.('loadingdone', onFontsLoaded);

      // MSDF BitmapFonts (baked by the dynamic SDF worker; see sdfPrewarm)
      // register OUTSIDE `document.fonts` — they live in PixiJS's Cache, not
      // the CSS FontFaceSet. Without this kick the engine never knows to
      // retry a text node whose first recompute happened before its MSDF
      // landed, and the run renders blank until something else dirties it.
      const offMsdf = onMsdfRegistered(() => {
        engine.markDirty();
      });

      fontTeardown = () => {
        document.fonts?.removeEventListener?.('loadingdone', onFontsLoaded);
        offMsdf();
      };

      // Dev-only debug hooks (window.__fitContent/__focusRect/__focusNode/__setPage)
      // for driving the canvas from the console or a headless screenshot harness.
      // Stripped from production builds by the DEV guard.
      if (import.meta.env.DEV) {
        const win = window as unknown as Record<string, unknown>;
        const fitTo = (b: { x: number; y: number; width: number; height: number }) => {
          const { width: cw, height: ch } = useCanvasViewportSizeStore.getState();
          const scale = Math.min(cw / b.width, ch / b.height) * 0.85;
          provider.setViewport({ x: cw / 2 - (b.x + b.width / 2) * scale, y: ch / 2 - (b.y + b.height / 2) * scale, scale });
          engine.markDirty();
          return { b, scale };
        };
        win.__fitContent = () => {
          const g = provider.getGraph();
          const ids = new Set(g.getRootIds());
          return ids.size ? fitTo(computeCombinedBounds(g, ids)) : 'no roots';
        };
        win.__focusRect = (x: number, y: number, w: number, h: number) => fitTo({ x, y, width: w, height: h });
        win.__focusNode = (name: string) => {
          const g = provider.getGraph();
          const q = name.toLowerCase();
          for (const [id, n] of g.getAllNodes()) if (n.name.toLowerCase().includes(q)) return fitTo(computeCombinedBounds(g, new Set([id])));
          return 'not found';
        };
        win.__setPage = (idOrName: string) => {
          const doc = getCurrentDoc();
          const p = doc?.getPages().find((pg) => pg.id === idOrName || pg.name.toLowerCase().includes(String(idOrName).toLowerCase()));
          if (!p) return 'no page';
          useActivePageStore.getState().setActivePageId(p.id);
          return p.name;
        };
      }

      // Wire the preview consumer for the active page; re-install on page switch.
      let previewCtrl: AbortController | null = null;
      let installedGraph: unknown = null;

      function reconcile(): void {
        // Fast-return when the graph identity hasn't changed — the scene
        // store fires for any field change (selection version, page id, …),
        // not just graph swaps. Without this guard we'd tear down + reinstall
        // the consumer on every unrelated store update.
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
          // Bridge-specific key pattern lives in the caller, not the generic
          // consumer. Currently the only producer is @repo/ai/bridge, which
          // writes payloads under 'ai/preview/<runId>'.
          keyPattern: 'ai/preview/*',
          // Mirror preview-active state into a session-local store so the
          // host UI (e.g. AutocompleteExperiment's key-hint chip) can show /
          // hide in lockstep with the overlay.
          onPreviewActiveChange: useAiPreviewStore.getState().setGhostVisible,
        });

        // LocalScene mutations are visible to the renderer only via dirty pull.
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
      resizeObserver.disconnect();
      previewTeardown?.();
      previewTeardown = null;
      fontTeardown?.();
      fontTeardown = null;
      engine.destroy();
    };
  });
}
