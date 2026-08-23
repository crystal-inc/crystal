import { describe, expect, it, vi } from 'vitest';
import {
  NativeInvokeQueue,
  type NativeInvokeCoalescedEvent,
} from '../../src/host/render-core/NativeInvokeQueue';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

const ref = (producerSeq: number) => ({ producerId: 1, producerSeq });

describe('NativeInvokeQueue causal coalescing', () => {
  it('reports every superseded identity once when the survivor dispatches', async () => {
    const gate = deferred<unknown>();
    const calls: Array<[string, unknown]> = [];
    const events: NativeInvokeCoalescedEvent[] = [];
    const queue = new NativeInvokeQueue(
      (command, args) => {
        calls.push([command, args]);
        return command === 'barrier' ? gate.promise : Promise.resolve(0);
      },
      (command) => (command === 'frame_commit' ? command : null),
      (event) => events.push(event),
    );

    void queue.invoke('barrier');
    const first = queue.invoke('frame_commit', 1, undefined, ref(1));
    const second = queue.invoke('frame_commit', 2, undefined, ref(2));
    const survivor = queue.invoke('frame_commit', 3, undefined, ref(3));

    expect(first).toBe(second);
    expect(second).toBe(survivor);
    expect(events).toEqual([]);
    gate.resolve(0);
    await survivor;

    expect(calls).toEqual([
      ['barrier', undefined],
      ['frame_commit', 3],
    ]);
    expect(events).toEqual([
      {
        key: 'frame_commit',
        surviving: ref(3),
        superseded: [ref(1), ref(2)],
        supersededTotal: 2,
        supersededDigest: 4_747_104_081_506_176,
      },
    ]);
  });

  it('keeps the first eight refs plus exact total and digest for larger bursts', async () => {
    const gate = deferred<unknown>();
    const events = vi.fn<(event: NativeInvokeCoalescedEvent) => void>();
    const queue = new NativeInvokeQueue(
      (command) => (command === 'barrier' ? gate.promise : Promise.resolve(0)),
      (command) => (command === 'frame_commit' ? command : null),
      events,
    );

    void queue.invoke('barrier');
    let survivor!: Promise<unknown>;
    for (let producerSeq = 1; producerSeq <= 12; producerSeq += 1) {
      survivor = queue.invoke(
        'frame_commit',
        producerSeq,
        undefined,
        ref(producerSeq),
      );
    }
    gate.resolve(0);
    await survivor;

    expect(events).toHaveBeenCalledOnce();
    expect(events.mock.calls[0]![0]).toMatchObject({
      surviving: ref(12),
      superseded: Array.from({ length: 8 }, (_, index) => ref(index + 1)),
      supersededTotal: 11,
    });
    expect(events.mock.calls[0]![0].supersededDigest).toBe(
      4_555_521_106_228_552,
    );
  });
});
