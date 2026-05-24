/**
 * Module-level backdoor to the renderer's measured-content-size accessor.
 *
 * The workspace surface read `getRenderedBounds(id)` needs the renderer's
 * laid-out text measurement to detect `autoResize: 'fixed'` text whose content
 * overflows its fixed box (the transform stays pinned to the box, so a pure
 * graph read can't see the overflow). The surface is constructed (in
 * `useBootstrapWorkspace`) before — and independently of — the PixiJS engine,
 * so we mirror the `currentDoc.ts` pattern: the canvas-engine mount publishes a
 * provider here, the surface read consumes it at call time.
 *
 * Returns `undefined` when no engine is mounted (e.g. headless tests with no
 * renderer) or when the node's shape reports no measured size — every non-text
 * shape, or a node not currently rendered on the active page. Callers fall back
 * to the node's transform size in that case. Read-only: nothing is written back
 * to the scene graph.
 */

/** A node's measured CONTENT size (physical px), or `undefined` if unavailable. */
export type MeasuredSizeProvider = (id: string) => { width: number; height: number } | undefined;

let provider: MeasuredSizeProvider | null = null;

/** Canvas-engine mount publishes the renderer's measured-size accessor here. */
export function setMeasuredSizeProvider(next: MeasuredSizeProvider | null): void {
  provider = next;
}

/** Surface read calls this; `undefined` when no renderer is mounted. */
export function getMeasuredSize(id: string): { width: number; height: number } | undefined {
  return provider?.(id);
}
