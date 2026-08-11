import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DevTraceChannel, DevTraceEntry, DevTraceListener, DevTraceStore } from '@repo/shared';
import {
  TRACE_COMPLETED_CAPACITY,
  TRACE_RECORDING_CAPACITY,
  createTraceRecorder,
  filterBackgroundSnapshot,
} from '@/features/editor/devtools/tabs/logs/traceRecorder';

class FakeTraceSource implements DevTraceStore {
  readonly capacity = 100;
  readonly installationId = 'test-store';
  readonly startedAt = 0;
  private readonly listeners = new Set<DevTraceListener>();
  private readonly values: DevTraceEntry[] = [];
  private nextSequence = 0;
  droppedEntries = 0;
  subscribeCalls = 0;
  unsubscribeCalls = 0;

  get entries(): readonly DevTraceEntry[] {
    return this.values;
  }

  clear(): void {
    this.values.length = 0;
    this.droppedEntries = 0;
  }

  dispose(): void {
    this.listeners.clear();
  }

  dump(): string {
    return JSON.stringify(this.values);
  }

  subscribe(listener: DevTraceListener): () => void {
    this.subscribeCalls += 1;
    this.listeners.add(listener);
    let subscribed = true;
    return () => {
      if (!subscribed) return;
      subscribed = false;
      this.unsubscribeCalls += 1;
      this.listeners.delete(listener);
    };
  }

  emit(channel: DevTraceChannel, event = `${channel}.event`): void {
    this.emitWithDetails(channel, Object.freeze({ sequence: this.nextSequence + 1 }), event);
  }

  emitWithDetails(
    channel: DevTraceChannel,
    details: Readonly<Record<string, unknown>>,
    event = `${channel}.event`,
  ): void {
    const entry = Object.freeze({
      sequence: ++this.nextSequence,
      elapsedMs: this.nextSequence * 10,
      channel,
      event: event as `${DevTraceChannel}.${string}`,
      details: Object.freeze(details),
    });
    this.values.push(entry);
    for (const listener of this.listeners) listener(entry);
  }
}

function makeRecorder(options: { recordingCapacity?: number; completedCapacity?: number } = {}) {
  const source = new FakeTraceSource();
  let now = 100;
  let nextId = 0;
  const recorder = createTraceRecorder(source, {
    ...options,
    now: () => now,
    createId: () => `recording-${++nextId}`,
  });
  return {
    source,
    recorder,
    advance(milliseconds: number) {
      now += milliseconds;
    },
  };
}

const UUID_V4_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('trace recorder', () => {
  it('exposes explicit lifecycle subscription, snapshot, and poll-only count APIs', () => {
    const { recorder } = makeRecorder();

    expect(recorder).toMatchObject({
      subscribeLifecycle: expect.any(Function),
      getLifecycleSnapshot: expect.any(Function),
      getActiveCount: expect.any(Function),
    });
  });

  it('does not expose ambiguous generic reactive getters or subscription', () => {
    const { recorder } = makeRecorder();

    expect('subscribe' in recorder).toBe(false);
    expect('activeCount' in recorder).toBe(false);
    expect('isRecording' in recorder).toBe(false);
    expect('recordings' in recorder).toBe(false);
  });

  it('keeps lifecycle snapshot identity stable while poll-only active count changes', () => {
    const { recorder, source } = makeRecorder();
    const listener = vi.fn();
    recorder.attach();
    recorder.subscribeLifecycle(listener);
    recorder.start(['pointer']);
    const started = recorder.getLifecycleSnapshot();
    source.emit('pointer');
    source.emit('pointer');

    expect(recorder.getActiveCount()).toBe(2);
    expect(recorder.getLifecycleSnapshot()).toBe(started);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('changes lifecycle snapshots on start, stop, and active detach transitions', () => {
    const { recorder } = makeRecorder();
    const detach = recorder.attach();
    const initial = recorder.getLifecycleSnapshot();
    recorder.start(['pointer']);
    const started = recorder.getLifecycleSnapshot();
    recorder.stop();
    const stopped = recorder.getLifecycleSnapshot();
    recorder.start(['pointer']);
    const restarted = recorder.getLifecycleSnapshot();
    detach();
    const detached = recorder.getLifecycleSnapshot();

    expect(started).not.toBe(initial);
    expect(started.isRecording).toBe(true);
    expect(stopped).not.toBe(started);
    expect(stopped.isRecording).toBe(false);
    expect(restarted).not.toBe(stopped);
    expect(detached).not.toBe(restarted);
    expect(detached.isRecording).toBe(false);
  });

  it('changes lifecycle snapshots on completed-list delete and clear operations', () => {
    const { recorder } = makeRecorder();
    recorder.start(['pointer']);
    recorder.stop();
    recorder.start(['pointer']);
    recorder.stop();
    const completed = recorder.getLifecycleSnapshot();
    recorder.deleteRecording(completed.recordings[0]!.id);
    const deleted = recorder.getLifecycleSnapshot();
    recorder.clearRecordings();
    const cleared = recorder.getLifecycleSnapshot();

    expect(deleted).not.toBe(completed);
    expect(deleted.recordings).toHaveLength(1);
    expect(cleared).not.toBe(deleted);
    expect(cleared.recordings).toEqual([]);
  });

  it('uses getRandomValues for unique UUID v4 ids when randomUUID is unavailable', () => {
    const getRandomValues = vi.fn((bytes: Uint8Array) => {
      const seed = getRandomValues.mock.calls.length;
      bytes.forEach((_, index) => {
        bytes[index] = seed + index;
      });
      return bytes;
    });
    vi.stubGlobal('crypto', { getRandomValues });
    const source = new FakeTraceSource();
    const recorder = createTraceRecorder(source, { now: () => 100 });

    recorder.start(['pointer']);
    const first = recorder.stop();
    recorder.start(['pointer']);
    const second = recorder.stop();

    expect(first).toMatchObject({ ok: true });
    expect(second).toMatchObject({ ok: true });
    if (!first.ok || !second.ok) throw new Error('expected completed recordings');
    expect(first.recording.id).toMatch(UUID_V4_PATTERN);
    expect(second.recording.id).toMatch(UUID_V4_PATTERN);
    expect(first.recording.id).not.toBe(second.recording.id);
    expect(getRandomValues).toHaveBeenCalledTimes(2);
  });

  it('uses a non-throwing controller-local UUID fallback when crypto is unavailable', () => {
    vi.stubGlobal('crypto', undefined);
    const source = new FakeTraceSource();
    const recorder = createTraceRecorder(source, { now: () => 100 });

    recorder.start(['pointer']);
    const first = recorder.stop();
    recorder.start(['pointer']);
    const second = recorder.stop();

    expect(first).toMatchObject({ ok: true });
    expect(second).toMatchObject({ ok: true });
    if (!first.ok || !second.ok) throw new Error('expected completed recordings');
    expect(first.recording.id).toMatch(UUID_V4_PATTERN);
    expect(second.recording.id).toMatch(UUID_V4_PATTERN);
    expect(first.recording.id).not.toBe(second.recording.id);
  });

  it('does not subscribe during construction', () => {
    const { source } = makeRecorder();

    expect(source.subscribeCalls).toBe(0);
  });

  it('makes attach idempotent', () => {
    const { recorder, source } = makeRecorder();
    recorder.attach();
    recorder.attach();

    expect(source.subscribeCalls).toBe(1);
  });

  it('makes a detach cleanup idempotent', () => {
    const { recorder, source } = makeRecorder();
    const detach = recorder.attach();

    detach();
    detach();

    expect(source.unsubscribeCalls).toBe(1);
  });

  it('ignores a stale detach cleanup after reattach', () => {
    const { recorder, source } = makeRecorder();
    const staleDetach = recorder.attach();
    staleDetach();
    const currentDetach = recorder.attach();
    staleDetach();
    recorder.start(['pointer']);
    source.emit('pointer');
    const result = recorder.stop();

    expect(source.subscribeCalls).toBe(2);
    expect(source.unsubscribeCalls).toBe(1);
    expect(result).toMatchObject({ ok: true, recording: { entries: [{ sequence: 1 }] } });
    currentDetach();
    expect(source.unsubscribeCalls).toBe(2);
  });

  it('records events after an attach-detach-attach Strict Mode replay', () => {
    const { recorder, source } = makeRecorder();
    recorder.attach()();
    recorder.attach();
    recorder.start(['pointer']);
    source.emit('pointer');

    expect(recorder.stop()).toMatchObject({
      ok: true,
      recording: { entries: [expect.objectContaining({ channel: 'pointer' })] },
    });
  });

  it('freezes the selected channels at start', () => {
    const { recorder, source } = makeRecorder();
    const channels: DevTraceChannel[] = ['pointer'];
    recorder.attach();
    recorder.start(channels);
    channels.push('workspace');
    source.emit('workspace');
    const result = recorder.stop();

    expect(result).toMatchObject({ ok: true, recording: { channels: ['pointer'], entries: [] } });
    if (result.ok) expect(Object.isFrozen(result.recording.channels)).toBe(true);
  });

  it('records only future matching trace events', () => {
    const { recorder, source } = makeRecorder();
    recorder.attach();
    source.emit('pointer');
    recorder.start(['pointer']);
    source.emit('workspace');
    source.emit('pointer');
    const result = recorder.stop();

    expect(result).toMatchObject({
      ok: true,
      recording: { entries: [expect.objectContaining({ sequence: 3, channel: 'pointer' })] },
    });
  });

  it('returns an explicit duplicate-start failure without resetting the buffer', () => {
    const { recorder, source } = makeRecorder();
    recorder.attach();
    recorder.start(['pointer']);
    source.emit('pointer');
    expect(recorder.start(['workspace'])).toEqual({ ok: false, reason: 'already-recording' });
    source.emit('pointer');
    const result = recorder.stop();

    expect(result).toMatchObject({ ok: true, recording: { entries: [{ sequence: 1 }, { sequence: 2 }] } });
  });

  it('returns an explicit idle-stop failure without creating a recording', () => {
    const { recorder } = makeRecorder();

    expect(recorder.stop()).toEqual({ ok: false, reason: 'not-recording' });
    expect(recorder.getLifecycleSnapshot().recordings).toEqual([]);
  });

  it('retains an empty recording', () => {
    const { recorder } = makeRecorder();
    recorder.start(['pointer']);
    const result = recorder.stop();

    expect(result).toMatchObject({ ok: true, recording: { entries: [], droppedEvents: 0 } });
    expect(recorder.getLifecycleSnapshot().recordings).toHaveLength(1);
  });

  it('preserves trace event order', () => {
    const { recorder, source } = makeRecorder();
    recorder.attach();
    recorder.start(['pointer', 'workspace']);
    source.emit('workspace');
    source.emit('pointer');
    source.emit('workspace');
    const result = recorder.stop();

    expect(result).toMatchObject({ ok: true, recording: { entries: [{ sequence: 1 }, { sequence: 2 }, { sequence: 3 }] } });
  });

  it('keeps the newest active events and reports active overflow drops', () => {
    const { recorder, source } = makeRecorder({ recordingCapacity: 2 });
    recorder.attach();
    recorder.start(['pointer']);
    source.emit('pointer');
    source.emit('pointer');
    source.emit('pointer');
    const result = recorder.stop();

    expect(result).toMatchObject({
      ok: true,
      recording: { entries: [{ sequence: 2 }, { sequence: 3 }], droppedEvents: 1 },
    });
  });

  it('preserves order and drops across more than one full active-buffer rotation', () => {
    const { recorder, source } = makeRecorder({ recordingCapacity: 3 });
    recorder.attach();
    recorder.start(['pointer']);
    for (let index = 0; index < 10; index += 1) source.emit('pointer');
    const result = recorder.stop();

    expect(result).toMatchObject({
      ok: true,
      recording: { entries: [{ sequence: 8 }, { sequence: 9 }, { sequence: 10 }], droppedEvents: 7 },
    });
  });

  it('does not front-splice active array storage on overflow', () => {
    const originalSplice = Array.prototype.splice;
    let spliceCalls = 0;
    const { recorder, source } = makeRecorder({ recordingCapacity: 2 });
    recorder.attach();
    recorder.start(['pointer']);
    Array.prototype.splice = function (this: unknown[], ...args: unknown[]) {
      spliceCalls += 1;
      return Reflect.apply(originalSplice, this, args);
    } as typeof Array.prototype.splice;
    try {
      source.emit('pointer');
      source.emit('pointer');
      source.emit('pointer');
    } finally {
      Array.prototype.splice = originalSplice;
    }

    expect(spliceCalls).toBe(0);
  });

  it('exposes the 10k active and 10 completed production limits by default', () => {
    const { recorder } = makeRecorder();

    expect(TRACE_RECORDING_CAPACITY).toBe(10_000);
    expect(TRACE_COMPLETED_CAPACITY).toBe(10);
    expect(recorder.recordingCapacity).toBe(10_000);
    expect(recorder.completedCapacity).toBe(10);
  });

  it('retains only the newest completed recordings', () => {
    const { recorder } = makeRecorder({ completedCapacity: 2 });
    recorder.start(['pointer']);
    recorder.stop();
    recorder.start(['pointer']);
    recorder.stop();
    recorder.start(['pointer']);
    recorder.stop();

    expect(recorder.getLifecycleSnapshot().recordings.map((recording) => recording.id)).toEqual([
      'recording-2',
      'recording-3',
    ]);
  });

  it('deletes and clears recordings without changing the background source', () => {
    const { recorder, source } = makeRecorder();
    source.emit('pointer');
    const sourceEntries = source.entries;
    recorder.start(['pointer']);
    recorder.stop();
    const id = recorder.getLifecycleSnapshot().recordings[0]!.id;

    expect(recorder.deleteRecording(id)).toBe(true);
    recorder.start(['pointer']);
    recorder.stop();
    recorder.clearRecordings();

    expect(source.entries).toBe(sourceEntries);
    expect(source.entries).toHaveLength(1);
    expect(source.droppedEntries).toBe(0);
  });

  it('copies and freezes the full background snapshot with source metadata', () => {
    const { recorder, source, advance } = makeRecorder();
    source.emit('pointer');
    source.emit('workspace');
    source.droppedEntries = 4;
    advance(25);

    const snapshot = recorder.snapshotBackground();

    expect(snapshot).toMatchObject({
      capturedAt: 125,
      sourceDroppedEntries: 4,
      firstSequence: 1,
      lastSequence: 2,
      entries: [{ channel: 'pointer' }, { channel: 'workspace' }],
    });
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.entries)).toBe(true);
    expect(Object.isFrozen(snapshot.entries[0]!)).toBe(true);
    expect(snapshot.entries).not.toBe(source.entries);
  });

  it('deeply copies and freezes captured trace details', () => {
    const { recorder, source } = makeRecorder();
    const nested = { value: 'before' };
    recorder.attach();
    recorder.start(['pointer']);
    source.emitWithDetails('pointer', { nested });
    const recording = recorder.stop();
    const snapshot = recorder.snapshotBackground();
    nested.value = 'after';

    expect(recording).toMatchObject({
      ok: true,
      recording: { entries: [{ details: { nested: { value: 'before' } } }] },
    });
    expect(snapshot.entries[0]!.details).toMatchObject({ nested: { value: 'before' } });
    expect(Object.isFrozen((snapshot.entries[0]!.details as { nested: object }).nested)).toBe(true);
  });

  it('filters a fixed snapshot without reading events emitted afterwards', () => {
    const { recorder, source } = makeRecorder();
    source.emit('pointer');
    source.emit('workspace');
    const snapshot = recorder.snapshotBackground();
    source.emit('pointer');

    const pointers = filterBackgroundSnapshot(snapshot, ['pointer']);
    const workspaces = filterBackgroundSnapshot(snapshot, ['workspace']);

    expect(pointers.entries.map((entry) => entry.sequence)).toEqual([1]);
    expect(workspaces.entries.map((entry) => entry.sequence)).toEqual([2]);
    expect(Object.isFrozen(pointers)).toBe(true);
    expect(Object.isFrozen(pointers.entries)).toBe(true);
  });

  it('discards an active capture on detach and records again after reattach', () => {
    const { recorder, source } = makeRecorder();
    const detach = recorder.attach();
    recorder.start(['pointer']);
    source.emit('pointer');
    detach();
    recorder.attach();
    recorder.start(['pointer']);
    source.emit('pointer');
    const result = recorder.stop();

    expect(recorder.getLifecycleSnapshot().recordings).toHaveLength(1);
    expect(result).toMatchObject({ ok: true, recording: { entries: [{ sequence: 2 }] } });
  });

  it('does not notify state listeners for individual trace events', () => {
    const { recorder, source } = makeRecorder();
    const listener = vi.fn();
    recorder.attach();
    recorder.subscribeLifecycle(listener);
    recorder.start(['pointer']);
    source.emit('pointer');
    source.emit('pointer');

    expect(listener).toHaveBeenCalledTimes(1);
    recorder.stop();
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
