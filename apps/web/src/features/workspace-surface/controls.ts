import type { Bounds } from '@repo/engine/geometry';
import { fitBoundsToViewport } from '@repo/engine/geometry';
import type { FocusBoundsOptions, SnapshotOptions, WorkspaceControls } from '@repo/workspace/surface';
import { scanDocFonts } from '@repo/engine/nodes';
import { hasMsdfFont } from '@repo/renderer';
import { useAiAgentStore } from '@/features/editor/core/stores/aiAgent';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { getSharedFontLoader } from '@/features/editor/core/fonts/bootstrapWebFonts';
import { captureNodeSnapshot } from '@/features/editor/core/engine/snapshot';

const FONTS_READY_POLL_MS = 80;
const FONTS_READY_DEFAULT_TIMEOUT_MS = 5000;

/**
 * Session-state mutators surfaced to plugins. Today `focusBounds` + `snapshot`;
 * future additions (setSelection, setActivePage, …) live here.
 */
export const workspaceControls: WorkspaceControls = {
  focusBounds(bounds: Bounds, options?: FocusBoundsOptions): void {
    const { width, height } = useCanvasViewportSizeStore.getState();
    if (width === 0 || height === 0) return;
    const target = fitBoundsToViewport(bounds, { width, height }, options);
    useViewportStore.getState().animateTo(target, options?.durationMs);
  },
  snapshot(nodeId: string, options?: SnapshotOptions): Promise<string | null> {
    return captureNodeSnapshot(nodeId, options);
  },
  setGenerating(on: boolean): void {
    useAiAgentStore.getState().setReplaying(on);
  },
  async awaitFontsReady(options): Promise<void> {
    const graph = useSceneStore.getState().graph;
    if (!graph) return;
    const fonts = scanDocFonts(graph);
    if (fonts.length === 0) return;

    // Force a load for every used (family, weight, italic). ensureFontLoaded
    // coalesces in-flight fetches and re-loads slots whose MSDF was LRU-evicted
    // (the common case after deleting the original then replaying a clone), so
    // this both kicks cold fonts and recovers evicted ones.
    const loader = getSharedFontLoader();
    for (const f of fonts) {
      void loader.ensureFontLoaded(f.family, f.weight, f.italic).catch(() => {});
    }

    // Poll until every used font is baked into the MSDF atlas, or we hit the
    // timeout (a font absent from the manifest / failing to fetch must not hang
    // the flow — the caller proceeds and the renderer's nearest/Inter fallback
    // covers it).
    const timeoutMs = options?.timeoutMs ?? FONTS_READY_DEFAULT_TIMEOUT_MS;
    const signal = options?.signal;
    const start = performance.now();
    const allBaked = (): boolean =>
      fonts.every((f) => hasMsdfFont(f.family, f.weight, f.italic));
    while (!allBaked()) {
      if (signal?.aborted) return;
      if (performance.now() - start >= timeoutMs) return;
      await new Promise<void>((resolve) => setTimeout(resolve, FONTS_READY_POLL_MS));
    }
  },
};
