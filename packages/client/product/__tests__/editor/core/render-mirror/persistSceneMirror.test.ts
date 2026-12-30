import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  SceneMirrorRecorder,
  SceneMirrorRecording,
} from '@repo/renderer/render-core/mirror';
import { persistSceneMirror } from '@/features/editor/core/render-mirror/persistSceneMirror';
import type { StoredSceneMirror } from '@/features/editor/core/render-mirror/sceneMirrorStore';
import type { WorkspaceRef } from '@repo/workspace';

const recording = (byte: number): SceneMirrorRecording => ({
  wireVersion: 12,
  bulk: new Uint8Array([byte]),
  deltas: [],
  fonts: [],
  assets: [],
  background: null,
  byteLength: 1,
});

function fixture() {
  let current: SceneMirrorRecording | null = recording(1);
  const listeners = new Set<() => void>();
  const recorder: SceneMirrorRecorder = {
    host: {} as SceneMirrorRecorder['host'],
    snapshot: () => current,
    background: () => null,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const written: StoredSceneMirror[] = [];
  const store = {
    read: vi.fn(),
    readStill: vi.fn(),
    writeStill: vi.fn(),
    write: vi.fn(async (mirror: StoredSceneMirror) => {
      written.push(mirror);
    }),
    close: vi.fn(),
  };
  return {
    recorder,
    store,
    written,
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
          readStill: async () => null,
          writeStill: async () => {},
          write: async (row) => {
            written.push(row);
          },
          close: () => {},
        },
        workspaceId: 'same-id',
        reference,
        pageId: () => 'page',
        openingPage: () => ({ id: 'page', first: false }),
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
      openingPage: () => ({ id: 'p1', first: true }),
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
        firstPage: true,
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
      openingPage: () => ({ id: 'p1', first: true }),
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
      openingPage: () => ({ id: 'p1', first: true }),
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
      openingPage: () => ({ id: 'p1', first: true }),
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

  it('keeps only a picture of the page the file opens on', () => {
    const { recorder, store, written, change } = fixture();
    const snapshot = vi.spyOn(recorder, 'snapshot');
    const frame = vi.fn(() => ({ x: 0, y: 0, width: 800, height: 600 }));
    let shown = 'p2';
    const stop = persistSceneMirror({
      recorder,
      store,
      workspaceId: 'w1',
      frame,
      pageId: () => shown,
      openingPage: () => ({ id: 'p1', first: true }),
      isSettled: () => true,
      delayMs: 1000,
    });
    // Another page's picture would never be shown, and would replace one that can.
    change(recording(6));
    vi.advanceTimersByTime(1000);
    expect(written).toEqual([]);
    expect(snapshot).not.toHaveBeenCalled();
    expect(frame).not.toHaveBeenCalled();
    shown = 'p1';
    change(recording(7));
    stop();
    expect(written.map((mirror) => mirror.pageId)).toEqual(['p1']);
  });
});
