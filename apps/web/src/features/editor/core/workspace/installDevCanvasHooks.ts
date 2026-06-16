/**
 * DEV-ONLY window hooks for driving the canvas from the browser console or a
 * headless screenshot harness (E2E visual checks of imports/rendering):
 *
 *   __fitContent()              — fit the viewport to all root nodes
 *   __focusRect(x, y, w, h)     — fit the viewport to a world-space rect
 *   __focusNode(name)           — fit to the first node whose name matches (substring)
 *   __setPage(idOrName)         — switch the active page
 *   __PIXI_APP__                — the live PixiJS Application (PixiJS DevTools hook)
 *
 * Callers MUST gate the call behind `import.meta.env.DEV` so the globals (and
 * this module) are stripped from production builds.
 */

import type { CanvasEngine, CanvasStateProvider } from '@repo/renderer';
import { computeCombinedBounds } from '@repo/engine/geometry';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';

interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function installDevCanvasHooks(engine: CanvasEngine, provider: CanvasStateProvider): void {
  const win = window as unknown as Record<string, unknown>;

  // PixiJS DevTools hook — exposes the live Application so the browser
  // extension can inspect the scene graph (find which display object draws a
  // given pixel, read its filters/cache state).
  win.__PIXI_APP__ = engine.getApplication();

  const fitTo = (b: Bounds): { b: Bounds; scale: number } => {
    const { width: cw, height: ch } = useCanvasViewportSizeStore.getState();
    const scale = Math.min(cw / b.width, ch / b.height) * 0.85;
    provider.setViewport({
      x: cw / 2 - (b.x + b.width / 2) * scale,
      y: ch / 2 - (b.y + b.height / 2) * scale,
      scale,
    });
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
    for (const [id, n] of g.getAllNodes()) {
      if (n.name.toLowerCase().includes(q)) return fitTo(computeCombinedBounds(g, new Set([id])));
    }
    return 'not found';
  };

  win.__setPage = (idOrName: string) => {
    const doc = getCurrentDoc();
    const p = doc
      ?.getPages()
      .find((pg) => pg.id === idOrName || pg.name.toLowerCase().includes(String(idOrName).toLowerCase()));
    if (!p) return 'no page';
    useActivePageStore.getState().setActivePageId(p.id);
    return p.name;
  };
}
