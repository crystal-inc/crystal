import {
  FRAME_METRICS_BYTES,
  parseFrameMetrics,
  type FrameMetricsSnapshot,
} from '@repo/renderer';
import { decodeNativeBytes } from './nativeFrameCodec';
import {
  NATIVE_GPU_METRICS_BYTES,
  parseNativeGpuMetrics,
  type NativeGpuMetrics,
} from './nativeGpuMetrics';
import {
  parseNativePresentMetrics,
  type NativePresentMetrics,
} from './nativePresentMetrics';

type ReadInvoke = (command: string, args?: unknown) => Promise<unknown>;

/**
 * The shared frame-metrics snapshot plus THIS host's own frame timing.
 *
 * The shared block describes the last frame render-core completed; `nativePresent`
 * describes the render thread's cycle that put it on the screen — the number the
 * shell cannot measure here, because its `render()` posts a commit and returns.
 * `null` means the reply did not carry the block (no cycle yet, or a render-core
 * build that predates it), which is a different statement from a zero frame time
 * and must stay distinguishable from one.
 */
export interface NativeFrameMetricsSnapshot extends FrameMetricsSnapshot {
  readonly nativePresent: NativePresentMetrics | null;
  /**
   * What the GPU spent on the frame, from the presenting command buffer.
   * `null` means the reply carried no block; the block's own `state` is what
   * separates "this target cannot be timed" from "no bracket has completed
   * yet". Neither is a zero.
   */
  readonly nativeGpu: NativeGpuMetrics | null;
}

const ZERO_FRAME_METRICS: NativeFrameMetricsSnapshot = {
  ...parseFrameMetrics(new ArrayBuffer(FRAME_METRICS_BYTES)),
  nativePresent: null,
  nativeGpu: null,
};

function toPair(result: unknown): { width: number; height: number } | null {
  if (!Array.isArray(result) || result.length < 2) return null;
  const [width, height] = result;
  return typeof width === 'number' && typeof height === 'number'
    ? { width, height }
    : null;
}

export class NativeReadCache {
  private readonly invoke: ReadInvoke;
  private readonly isHostAlive: () => boolean;
  private readonly onLayoutSnapshotAvailable: () => void;
  private readonly extents = new Map<number, { width: number; height: number } | null>();
  private readonly snapshots = new Map<number, Uint8Array | null>();
  private readonly inflight = new Set<string>();
  private metrics: NativeFrameMetricsSnapshot | null = null;
  private textEpoch = 0;
  private lifecycleGeneration = 0;

  constructor(
    invoke: ReadInvoke,
    isHostAlive: () => boolean,
    onLayoutSnapshotAvailable: () => void,
  ) {
    this.invoke = invoke;
    this.isHostAlive = isHostAlive;
    this.onLayoutSnapshotAvailable = onLayoutSnapshotAvailable;
  }

  invalidateText(): void {
    this.textEpoch += 1;
    this.extents.clear();
    this.snapshots.clear();
  }

  textExtents(nodeId: number): { width: number; height: number } | null {
    if (this.extents.has(nodeId)) return this.extents.get(nodeId) ?? null;
    const epoch = this.textEpoch;
    this.refresh(`extents:${nodeId}`, () => this.textEpoch === epoch, async (isCurrent) => {
      const result = await this.invoke('text_extents', { id: nodeId });
      if (isCurrent()) this.extents.set(nodeId, toPair(result));
    });
    return null;
  }

  layoutSnapshot(nodeId: number): Uint8Array | null {
    if (this.snapshots.has(nodeId)) {
      const snapshot = this.snapshots.get(nodeId) ?? null;
      if (snapshot !== null) return snapshot;
    }
    const epoch = this.textEpoch;
    this.refresh(`snapshot:${nodeId}`, () => this.textEpoch === epoch, async (isCurrent) => {
      const result = await this.invoke('text_layout_snapshot', { id: nodeId });
      if (!isCurrent()) return;
      const decoded = decodeNativeBytes(result);
      // Native returns an empty byte vector when the requested revision has no
      // snapshot yet. Keep that as a miss so the next poll retries it.
      const snapshot = decoded !== null && decoded.byteLength > 0 ? decoded : null;
      this.snapshots.set(nodeId, snapshot);
      if (snapshot !== null) this.onLayoutSnapshotAvailable();
    });
    return null;
  }

  readFrameMetrics(): NativeFrameMetricsSnapshot {
    const generation = this.lifecycleGeneration;
    this.refresh('frame_metrics', () => this.lifecycleGeneration === generation, async (isCurrent) => {
      const result = await this.invoke('read_frame_metrics');
      const bytes = decodeNativeBytes(result);
      if (bytes && isCurrent()) {
        const buffer = bytes.slice().buffer;
        this.metrics = {
          ...parseFrameMetrics(buffer),
          // The native block is APPENDED after the shared layout, so the shared
          // decoder above reads the same buffer and simply ignores it.
          // Two appended blocks, in the order the render thread writes them:
          // GPU first, present LAST (its decoder recovers a shared-layout skew
          // by looking at the tail).
          nativeGpu: parseNativeGpuMetrics(buffer, FRAME_METRICS_BYTES),
          nativePresent: parseNativePresentMetrics(
            buffer,
            FRAME_METRICS_BYTES + NATIVE_GPU_METRICS_BYTES,
          ),
        };
      }
    });
    return this.metrics ?? ZERO_FRAME_METRICS;
  }

  dispose(): void {
    this.lifecycleGeneration += 1;
    this.textEpoch += 1;
    this.extents.clear();
    this.snapshots.clear();
    this.metrics = null;
    this.inflight.clear();
  }

  private refresh(
    key: string,
    belongsToCurrentLifecycle: () => boolean,
    run: (isCurrent: () => boolean) => Promise<void>,
  ): void {
    if (!this.isHostAlive() || this.inflight.has(key)) return;
    this.inflight.add(key);
    const isCurrent = (): boolean => this.isHostAlive() && belongsToCurrentLifecycle();
    void run(isCurrent)
      .catch(() => {
        // Read failures are non-fatal; a later poll retries them.
      })
      .finally(() => this.inflight.delete(key));
  }
}
