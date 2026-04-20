import type { WorkspaceSnapshot } from './types';

export interface HistoryBridge {
  capture: () => WorkspaceSnapshot;
  restore: (snap: WorkspaceSnapshot) => void;
}

export interface CaptureOptions {
  coalesceKey?: string;
}

const COALESCE_WINDOW_MS = 500;
const MAX_STACK = 100;

export class HistoryManager {
  private readonly bridge: HistoryBridge;
  private undoStack: WorkspaceSnapshot[] = [];
  private redoStack: WorkspaceSnapshot[] = [];
  private lastCoalesceKey: string | undefined;
  private lastCaptureAt = 0;

  constructor(bridge: HistoryBridge) {
    this.bridge = bridge;
  }

  capture(label: string, opts: CaptureOptions = {}): void {
    const now = Date.now();
    const snap = { ...this.bridge.capture(), label };

    const shouldCoalesce =
      opts.coalesceKey !== undefined &&
      opts.coalesceKey === this.lastCoalesceKey &&
      now - this.lastCaptureAt < COALESCE_WINDOW_MS &&
      this.undoStack.length > 0;

    if (shouldCoalesce) {
      this.lastCaptureAt = now;
      return;
    }

    this.undoStack.push(snap);
    if (this.undoStack.length > MAX_STACK) this.undoStack.shift();
    this.redoStack = [];
    this.lastCoalesceKey = opts.coalesceKey;
    this.lastCaptureAt = now;
  }

  undo(): void {
    const prev = this.undoStack.pop();
    if (!prev) return;
    const current = { ...this.bridge.capture(), label: prev.label };
    this.redoStack.push(current);
    this.bridge.restore(prev);
    this.lastCoalesceKey = undefined;
  }

  redo(): void {
    const next = this.redoStack.pop();
    if (!next) return;
    const current = { ...this.bridge.capture(), label: next.label };
    this.undoStack.push(current);
    this.bridge.restore(next);
    this.lastCoalesceKey = undefined;
  }

  canUndo(): boolean { return this.undoStack.length > 0; }
  canRedo(): boolean { return this.redoStack.length > 0; }
  stackSize(): number { return this.undoStack.length; }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
    this.lastCoalesceKey = undefined;
    this.lastCaptureAt = 0;
  }
}
