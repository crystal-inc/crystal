import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  SceneMirrorRecorder,
  SceneMirrorRecording,
} from '@repo/renderer/render-core/mirror';
import { persistSceneMirror } from '@/features/editor/core/render-mirror/persistSceneMirror';
import type {
  StoredSceneMirror,
  StoredSceneMirrorView,
} from '@/features/editor/core/render-mirror/sceneMirrorStore';
import type { WorkspaceRef } from '@repo/workspace';

const recording = (byte: number): SceneMirrorRecording => ({
  wireVersion: 12,
  bulk: new Uint8Array([byte]),
  deltas: [],
  fonts: [],
  assets: [],
  background: null,
  viewport: null,
  byteLength: 1,
});

function fixture() {
  let current: SceneMirrorRecording | null = recording(1);
  let camera: SceneMirrorRecording['viewport'] = null;
  const listeners = new Set<() => void>();
  const viewportListeners = new Set<() => void>();
  const recorder: SceneMirrorRecorder = {
    host: {} as SceneMirrorRecorder['host'],
    snapshot: () => current,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    viewport: () => camera,
    subscribeViewport(listener) {
      viewportListeners.add(listener);
      return () => viewportListeners.delete(listener);
    },
  };
  const written: StoredSceneMirror[] = [];
  const views: StoredSceneMirrorView[] = [];
  const store = {
    read: vi.fn(),
    write: vi.fn(async (mirror: StoredSceneMirror) => {
      written.push(mirror);
    }),
    writeView: vi.fn(async (view: StoredSceneMirrorView) => {
      views.push(view);
    }),
    close: vi.fn(),
  };
  return {
    recorder,
    store,
    written,
    views,
    move(next: NonNullable<SceneMirrorRecording['viewport']>) {
      camera = next;
      for (const listener of viewportListeners) listener();
    },
    change(next: SceneMirrorRecording | null) {
      current = next;
      for (const listener of listeners) listener();
    },
  };
}

describe('persistSceneMirror', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('keeps identical document ids from separate native libraries and Full in separate cache rows', () => {
    const written: StoredSceneMirror[] = [];
    const refs: WorkspaceRef[] = [
      {
        workspaceId: 'same-id',
        origin: { kind: 'local', accountId: 'reader', libraryId: 'a' },
      },
      {
        workspaceId: 'same-id',
        origin: { kind: 'local', accountId: 'reader', libraryId: 'b' },
      },
      {
        workspaceId: 'same-id',
        origin: {
          kind: 'hosted',
          accountId: 'reader',
          endpoint: 'https://api.example.test/',
          sessionId: 'live-proof',
        },
      },
    ];
    for (const reference of refs) {
      const item = fixture();
      const stop = persistSceneMirror({
        recorder: item.recorder,
        store: {
          read: async () => null,
          write: async (row) => {
            written.push(row);
          },
          writeView: async () => {},
          close: () => {},
        },
        workspaceId: 'same-id',
        reference,
        pageId: () => 'page',
        frame: () => ({ x: 0, y: 0, width: 800, height: 600 }),
        isSettled: () => true,
      });
      item.change(recording(1));
      stop();
    }
    expect(new Set(written.map((row) => row.workspaceId)).size).toBe(3);
    expect(written.map((row) => row.workspaceId).join('')).not.toContain(
      'live-proof',
    );
  });

  it('keeps the picture once it stops changing, and never mid-gesture', () => {
    const { recorder, store, written, change } = fixture();
    let settled = false;
    const stop = persistSceneMirror({
      recorder,
      store,
      workspaceId: 'w1',
      frame: () => ({ x: 0, y: 0, width: 800, height: 600 }),
      pageId: () => 'p1',
      isSettled: () => settled,
      now: () => 42,
      delayMs: 1000,
    });
    change(recording(1));
    vi.advanceTimersByTime(600);
    change(recording(2));
    vi.advanceTimersByTime(999);
    expect(written).toEqual([]);
    vi.advanceTimersByTime(1);
    // Still dragging: the preview on the canvas is not the file.
    expect(written).toEqual([]);
    settled = true;
    vi.advanceTimersByTime(1000);
    expect(written).toEqual([
      {
        workspaceId: 'w1',
        pageId: 'p1',
        savedAt: 42,
        recording: recording(2),
        frame: { x: 0, y: 0, width: 800, height: 600 },
      },
    ]);
    stop();
  });

  it('keeps a pending picture when the canvas goes away, and nothing without one', () => {
    const { recorder, store, written, change } = fixture();
    const stop = persistSceneMirror({
      recorder,
      store,
      workspaceId: 'w1',
      frame: () => ({ x: 0, y: 0, width: 800, height: 600 }),
      pageId: () => 'p1',
      isSettled: () => true,
      delayMs: 1000,
    });
    change(null);
    stop();
    expect(written).toEqual([]);
    const again = persistSceneMirror({
      recorder,
      store,
      workspaceId: 'w1',
      frame: () => ({ x: 0, y: 0, width: 800, height: 600 }),
      pageId: () => 'p1',
      isSettled: () => true,
      now: () => 7,
      delayMs: 1000,
    });
    change(recording(3));
    again();
    expect(written.map((mirror) => mirror.recording.bulk[0])).toEqual([3]);
  });

  it('keeps nothing while the canvas is not laid out: its camera would mean no box', () => {
    const { recorder, store, written, change } = fixture();
    let frame: { x: number; y: number; width: number; height: number } | null =
      null;
    const stop = persistSceneMirror({
      recorder,
      store,
      workspaceId: 'w1',
      frame: () => frame,
      pageId: () => 'p1',
      isSettled: () => true,
      delayMs: 1000,
    });
    change(recording(4));
    vi.advanceTimersByTime(1000);
    expect(written).toEqual([]);
    frame = { x: 12, y: 48, width: 1416, height: 840 };
    change(recording(5));
    vi.advanceTimersByTime(1000);
    expect(written.map((mirror) => mirror.frame)).toEqual([frame]);
    stop();
  });
  it('keeps only the camera once it stops moving, and a moving one when the canvas goes away', () => {
    const { recorder, store, written, views, move } = fixture();
    const frame = { x: 0, y: 0, width: 800, height: 600 };
    let clock = 0;
    const stop = persistSceneMirror({
      recorder,
      store,
      workspaceId: 'w1',
      frame: () => frame,
      pageId: () => 'p1',
      isSettled: () => true,
      now: () => clock,
      delayMs: 4000,
      viewDelayMs: 1000,
    });
    // A pan: a new camera every frame for a second.
    for (let step = 1; step <= 60; step += 1) {
      clock += 16;
      vi.advanceTimersByTime(16);
      move({ x: -step, y: 0, scale: 1 });
    }
    expect(views).toEqual([]);
    clock += 1000;
    vi.advanceTimersByTime(1000);
    expect(views).toEqual([
      { workspaceId: 'w1', pageId: 'p1', viewport: { x: -60, y: 0, scale: 1 }, frame },
    ]);
    // The picture itself is not rewritten by a camera move.
    expect(written).toEqual([]);
    move({ x: -90, y: 10, scale: 0.5 });
    stop();
    expect(views.at(-1)?.viewport).toEqual({ x: -90, y: 10, scale: 0.5 });
    expect(views).toHaveLength(2);
  });
});
