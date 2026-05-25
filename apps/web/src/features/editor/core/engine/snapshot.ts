/**
 * Module-level backdoor to the renderer's node-snapshot capability.
 *
 * Mirrors `renderedSize.ts` / `currentDoc.ts`: the workspace surface is
 * constructed (in `useBootstrapWorkspace`) before — and independently of — the
 * PixiJS engine, so the canvas-engine mount publishes a provider here and the
 * surface control (`controls.snapshot`) consumes it at call time.
 *
 * Used by the AI agent's vision self-correction: it screenshots a committed
 * screen frame and sends the image to a multimodal model for a layout critique.
 * Returns `null` when no engine is mounted (headless tests) or the node has no
 * live shape (not on the active page / not yet rendered).
 */

export interface SnapshotOptions {
  /** Extract resolution multiplier (default 1). Keep ≤1 — a critique needs no DPR. */
  resolution?: number;
  format?: 'png' | 'jpg' | 'webp';
  /** 0–1 for lossy formats. */
  quality?: number;
}

export type SnapshotProvider = (nodeId: string, opts?: SnapshotOptions) => Promise<string | null>;

let provider: SnapshotProvider | null = null;

/** Canvas-engine mount publishes the renderer's snapshot accessor here. */
export function setSnapshotProvider(next: SnapshotProvider | null): void {
  provider = next;
}

/** Surface control calls this; resolves `null` when no renderer is mounted. */
export function captureNodeSnapshot(nodeId: string, opts?: SnapshotOptions): Promise<string | null> {
  return provider ? provider(nodeId, opts) : Promise.resolve(null);
}
