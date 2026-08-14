import {
  FRAME_METRICS_BYTES,
  parseFrameMetrics,
  type FrameMetricsSnapshot,
} from '@repo/renderer';
import { decodeNativeBytes } from './nativeFrameCodec';

type ReadInvoke = (command: string, args?: unknown) => Promise<unknown>;

const ZERO_FRAME_METRICS = parseFrameMetrics(new ArrayBuffer(FRAME_METRICS_BYTES));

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
  private readonly extents = new Map<number, { width: number; height: number } | null>();
  private readonly snapshots = new Map<number, Uint8Array | null>();
  private readonly inflight = new Set<string>();
  private metrics: FrameMetricsSnapshot | null = null;
  private textEpoch = 0;
  private lifecycleGeneration = 0;

  constructor(invoke: ReadInvoke, isHostAlive: () => boolean) {
    this.invoke = invoke;
    this.isHostAlive = isHostAlive;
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
    if (this.snapshots.has(nodeId)) return this.snapshots.get(nodeId) ?? null;
    const epoch = this.textEpoch;
    this.refresh(`snapshot:${nodeId}`, () => this.textEpoch === epoch, async (isCurrent) => {
      const result = await this.invoke('text_layout_snapshot', { id: nodeId });
      if (isCurrent()) this.snapshots.set(nodeId, decodeNativeBytes(result));
    });
    return null;
  }

  readFrameMetrics(): FrameMetricsSnapshot {
    const generation = this.lifecycleGeneration;
    this.refresh('frame_metrics', () => this.lifecycleGeneration === generation, async (isCurrent) => {
      const result = await this.invoke('read_frame_metrics');
      const bytes = decodeNativeBytes(result);
      if (bytes && isCurrent()) {
        this.metrics = parseFrameMetrics(bytes.slice().buffer);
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
