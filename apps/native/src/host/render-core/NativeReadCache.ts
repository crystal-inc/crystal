import {
  FRAME_METRICS_BYTES,
  parseFrameMetrics,
  type FrameMetricsSnapshot,
} from '@repo/renderer';
import { createCacheScope } from '@repo/shared';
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
  // No backend observation has arrived. Preserve legacy counter defaults while
  // distinguishing an unavailable retained estimate from a measured zero.
  vramRetainedEst: null,
  nativePresent: null,
  nativeGpu: null,
};

export class NativeReadCache {
  private readonly cacheScope = createCacheScope();
  private readonly orderedInvoke: ReadInvoke;
  private readonly metricsInvoke: ReadInvoke;
  private readonly isHostAlive: () => boolean;
  private readonly canReadText: () => boolean;
  private readonly onLayoutSnapshotAvailable: () => void;
  private readonly snapshots = this.cacheScope.map<number, Uint8Array | null>();
  private readonly inflight = this.cacheScope.set<string>();
  private readonly metrics =
    this.cacheScope.slot<NativeFrameMetricsSnapshot | null>(null);
  private textEpoch = 0;

  constructor(
    orderedInvoke: ReadInvoke,
    metricsInvoke: ReadInvoke,
    isHostAlive: () => boolean,
    canReadText: () => boolean,
    onLayoutSnapshotAvailable: () => void,
  ) {
    this.orderedInvoke = orderedInvoke;
    this.metricsInvoke = metricsInvoke;
    this.isHostAlive = isHostAlive;
    this.canReadText = canReadText;
    this.onLayoutSnapshotAvailable = onLayoutSnapshotAvailable;
  }

  invalidateText(): void {
    this.textEpoch += 1;
    this.snapshots.clear();
  }

  layoutSnapshot(nodeId: number): Uint8Array | null {
    if (!this.canReadText()) return null;
    const snapshot = this.snapshots.get(nodeId);
    if (snapshot != null) return snapshot;
    const epoch = this.textEpoch;
    this.refresh(
      `snapshot:${nodeId}`,
      () => this.textEpoch === epoch,
      async (isCurrent) => {
        const result = await this.orderedInvoke('text_layout_snapshot', {
          id: nodeId,
        });
        if (!isCurrent()) return;
        const decoded = decodeNativeBytes(result);
        // Native returns an empty byte vector when the requested revision has no
        // snapshot yet. Keep that as a miss so the next poll retries it.
        const snapshot =
          decoded !== null && decoded.byteLength > 0 ? decoded : null;
        this.snapshots.set(nodeId, snapshot);
        if (snapshot !== null) this.onLayoutSnapshotAvailable();
      },
    );
    return null;
  }

  readFrameMetrics(): NativeFrameMetricsSnapshot {
    const generation = this.cacheScope.capture();
    this.refresh(
      'frame_metrics',
      () => this.cacheScope.isCurrent(generation),
      async (isCurrent) => {
        // Frame metrics are observational and describe an earlier completed
        // native frame. They do not establish ordering for scene mutations, so
        // sending them through the mutation FIFO would turn every profiler poll
        // into a barrier and prevent stale state frames from coalescing.
        const result = await this.metricsInvoke('read_frame_metrics');
        const bytes = decodeNativeBytes(result);
        if (bytes && isCurrent()) {
          const buffer = bytes.slice().buffer;
          this.metrics.current = {
            ...parseFrameMetrics(buffer),
            // The native block is APPENDED after the shared layout, so the shared
            // decoder above reads the same buffer and simply ignores it.
            // Native blocks, in the order the render thread writes them:
            // GPU first, optional display confirmations, present LAST (its decoder recovers a shared-layout skew
            // by looking at the tail).
            nativeGpu: parseNativeGpuMetrics(buffer, FRAME_METRICS_BYTES),
            nativePresent: parseNativePresentMetrics(
              buffer,
              FRAME_METRICS_BYTES + NATIVE_GPU_METRICS_BYTES,
            ),
          };
        }
      },
    );
    return this.metrics.current ?? ZERO_FRAME_METRICS;
  }

  dispose(): void {
    this.textEpoch += 1;
    this.cacheScope.dispose();
  }

  private refresh(
    key: string,
    belongsToCurrentLifecycle: () => boolean,
    run: (isCurrent: () => boolean) => Promise<void>,
  ): void {
    if (!this.isHostAlive() || this.inflight.has(key)) return;
    this.inflight.add(key);
    const isCurrent = (): boolean =>
      this.isHostAlive() && belongsToCurrentLifecycle();
    void run(isCurrent)
      .catch(() => {
        // Read failures are non-fatal; a later poll retries them.
      })
      .finally(() => this.inflight.delete(key));
  }
}
