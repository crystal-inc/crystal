import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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
  it('keeps causal aggregates and their sample arrays optional', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/host/render-core/NativeInvokeQueue.ts'),
      'utf8',
    );

    expect(source).toContain('causal: PendingCausalAggregate | undefined;');
    expect(source).toContain(
      'superseded: NativeInvokeCausalMetadata[] | undefined;',
    );
    expect(source).toContain('this.onCoalesced === undefined');
  });

  it('ignores malformed causal metadata without changing replacement or dispatch', async () => {
    const gate = deferred<unknown>();
    const calls: Array<[string, unknown]> = [];
    const events = vi.fn<(event: NativeInvokeCoalescedEvent) => void>();
    const queue = new NativeInvokeQueue(
      (command, args) => {
        calls.push([command, args]);
        return command === 'barrier' ? gate.promise : Promise.resolve(0);
      },
      (command) => (command === 'frame_commit' ? command : null),
      events,
    );

    void queue.invoke('barrier');
    const invalid = [
      { producerId: 0, producerSeq: 1 },
      { producerId: 65_536, producerSeq: 2 },
      { producerId: 1, producerSeq: Number.NaN },
      { producerId: 1, producerSeq: Number.POSITIVE_INFINITY },
      { producerId: 1, producerSeq: Number.MAX_SAFE_INTEGER + 1 },
    ];
    const first = queue.invoke('frame_commit', 1, undefined, invalid[0]);
    for (const [index, metadata] of invalid.entries()) {
      expect(queue.invoke('frame_commit', index + 2, undefined, metadata)).toBe(
        first,
      );
    }
    const throwingMetadata = Object.defineProperties(
      {},
      {
        producerId: {
          get: () => {
            throw new Error('invalid metadata getter');
          },
        },
        producerSeq: {
          get: () => {
            throw new Error('invalid metadata getter');
          },
        },
      },
    ) as NativeInvokeCoalescedEvent['surviving'];
    expect(queue.invoke('frame_commit', 98, undefined, throwingMetadata)).toBe(
      first,
    );
    const survivor = queue.invoke('frame_commit', 99, undefined, ref(99));
    expect(survivor).toBe(first);

    gate.resolve(0);
    await survivor;

    expect(calls).toEqual([
      ['barrier', undefined],
      ['frame_commit', 99],
    ]);
    expect(events).not.toHaveBeenCalled();
  });

  it('does not inspect causal metadata when no observer is active', async () => {
    const gate = deferred<unknown>();
    const calls: Array<[string, unknown]> = [];
    const queue = new NativeInvokeQueue(
      (command, args) => {
        calls.push([command, args]);
        return command === 'barrier' ? gate.promise : Promise.resolve(0);
      },
      (command) => (command === 'frame_commit' ? command : null),
    );
    const throwingMetadata = Object.defineProperties(
      {},
      {
        producerId: {
          get: () => {
            throw new Error('must stay lazy');
          },
        },
        producerSeq: {
          get: () => {
            throw new Error('must stay lazy');
          },
        },
      },
    ) as NativeInvokeCoalescedEvent['surviving'];

    void queue.invoke('barrier');
    const first = queue.invoke('frame_commit', 1, undefined, throwingMetadata);
    const survivor = queue.invoke(
      'frame_commit',
      2,
      undefined,
      throwingMetadata,
    );
    expect(survivor).toBe(first);
    gate.resolve(0);
    await survivor;

    expect(calls).toEqual([
      ['barrier', undefined],
      ['frame_commit', 2],
    ]);
  });

  it('swallows observer failures and still settles the surviving invoke', async () => {
    const gate = deferred<unknown>();
    const calls: Array<[string, unknown]> = [];
    const queue = new NativeInvokeQueue(
      (command, args) => {
        calls.push([command, args]);
        return command === 'barrier' ? gate.promise : Promise.resolve('ok');
      },
      (command) => (command === 'frame_commit' ? command : null),
      () => {
        throw new Error('observer failure');
      },
    );

    void queue.invoke('barrier');
    const first = queue.invoke('frame_commit', 1, undefined, ref(1));
    const survivor = queue.invoke('frame_commit', 2, undefined, ref(2));
    expect(survivor).toBe(first);
    gate.resolve(0);

    await expect(survivor).resolves.toBe('ok');
    expect(calls).toEqual([
      ['barrier', undefined],
      ['frame_commit', 2],
    ]);
  });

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
