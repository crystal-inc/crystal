import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  NativeInvokeQueue,
  type NativeInvokeCoalescedEvent,
  type NativeInvokeTimingEvent,
} from '../../src/host/render-core/NativeInvokeQueue';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

afterEach(() => vi.unstubAllEnvs());

const recordingToken = Symbol();

const ref = (producerSeq: number) => ({ producerId: 1, producerSeq });

describe('NativeInvokeQueue causal coalescing', () => {
  it('does not coalesce state across a differently keyed ordering barrier', async () => {
    const gate = deferred<unknown>();
    const calls: Array<[string, unknown]> = [];
    const queue = new NativeInvokeQueue(
      (command, args) => {
        calls.push([command, args]);
        return command === 'barrier' ? gate.promise : Promise.resolve(0);
      },
      (command) =>
        command === 'state' || command === 'resize' ? command : null,
    );

    void queue.invoke('barrier');
    const beforeResize = queue.invoke('state', 1);
    void queue.invoke('resize', 2);
    const afterResize = queue.invoke('state', 3);

    expect(afterResize).not.toBe(beforeResize);
    gate.resolve(0);
    await Promise.all([beforeResize, afterResize]);

    expect(calls).toEqual([
      ['barrier', undefined],
      ['state', 1],
      ['resize', 2],
      ['state', 3],
    ]);
  });

  it('composes queued arguments when the command has state semantics', async () => {
    const gate = deferred<unknown>();
    const calls: Array<[string, unknown]> = [];
    const queue = new NativeInvokeQueue(
      (command, args) => {
        calls.push([command, args]);
        return command === 'barrier' ? gate.promise : Promise.resolve(0);
      },
      (command) => (command === 'state' ? command : null),
      undefined,
      undefined,
      (_key, queued, incoming) => [
        ...(queued as number[]),
        ...(incoming as number[]),
      ],
    );

    void queue.invoke('barrier');
    const first = queue.invoke('state', [1]);
    const survivor = queue.invoke('state', [2]);
    expect(first).toBe(survivor);
    gate.resolve(0);
    await survivor;

    expect(calls).toEqual([
      ['barrier', undefined],
      ['state', [1, 2]],
    ]);
  });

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

describe('NativeInvokeQueue development timing', () => {
  it('keeps live terminal timing when an active invocation crosses a recording boundary', async () => {
    let token = Symbol('first-recording');
    let now = 0;
    const gate = deferred<unknown>();
    const events: NativeInvokeTimingEvent[] = [];
    const queue = new NativeInvokeQueue(
      () => gate.promise,
      () => null,
      undefined,
      {
        recordingToken: () => token,
        now: () => now,
        onTiming: (event) => events.push(event),
      },
    );

    const active = queue.invoke('frame_commit');
    token = Symbol('second-recording');
    now = 20;
    gate.resolve('ok');
    await active;

    expect(events.map(({ phase, recordable }) => [phase, recordable])).toEqual([
      ['dispatch', true],
      ['fulfilled', false],
    ]);
  });

  it('takes no clocks when replacing work retained from a stopped recording', async () => {
    let token: symbol | null = recordingToken;
    const now = vi.fn(() => 10);
    const gate = deferred<unknown>();
    const queue = new NativeInvokeQueue(
      (command) => (command === 'barrier' ? gate.promise : Promise.resolve(0)),
      (command) => (command === 'frame_commit' ? command : null),
      undefined,
      { recordingToken: () => token, now, onTiming: () => {} },
    );
    void queue.invoke('barrier');
    const pending = queue.invoke('frame_commit', 1);
    token = null;
    now.mockClear();
    expect(queue.invoke('frame_commit', 2)).toBe(pending);
    gate.resolve(0);
    await pending;
    expect(now).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    'takes no diagnostic clocks when production=%s or recording is off',
    async (production) => {
      if (production) vi.stubEnv('DEV', false);
      vi.resetModules();
      const { NativeInvokeQueue } =
        await import('../../src/host/render-core/NativeInvokeQueue');
      const now = vi.fn(() => 10);
      const onTiming = vi.fn();
      const queue = new NativeInvokeQueue(
        () => Promise.resolve('ok'),
        () => null,
        undefined,
        {
          recordingToken: () => (production ? recordingToken : null),
          now,
          onTiming,
        },
      );
      await expect(queue.invoke('frame_commit')).resolves.toBe('ok');
      expect(now).not.toHaveBeenCalled();
      expect(onTiming).not.toHaveBeenCalled();
    },
  );

  it('retains rejections and closed pending work without reporting a late acknowledgement twice', async () => {
    let now = 0;
    const gate = deferred<unknown>();
    const events: NativeInvokeTimingEvent[] = [];
    const queue = new NativeInvokeQueue(
      () => gate.promise,
      () => null,
      undefined,
      {
        recordingToken: () => recordingToken,
        now: () => now,
        onTiming: (event) => events.push(event),
      },
    );
    const active = queue.invoke('active');
    const pending = queue.invoke('pending');
    const activeOutcome = expect(active).rejects.toBe('closed');
    const pendingOutcome = expect(pending).rejects.toBe('closed');
    now = 15;
    queue.close('closed');
    await activeOutcome;
    await pendingOutcome;
    gate.resolve(0);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(events.map((event) => [event.command, event.phase])).toEqual([
      ['active', 'dispatch'],
      ['active', 'closed'],
      ['pending', 'closed'],
    ]);
    expect(events.at(-1)).toMatchObject({ queueWaitMs: 15, totalMs: 15 });
    expect(events.at(-1)).not.toHaveProperty('serviceMs');

    const rejected = new NativeInvokeQueue(
      () => Promise.reject('native failed'),
      () => null,
      undefined,
      {
        recordingToken: () => recordingToken,
        now: () => now,
        onTiming: (event) => events.push(event),
      },
    );
    await expect(rejected.invoke('failed')).rejects.toBe('native failed');
    expect(events.at(-1)?.phase).toBe('rejected');
  });

  it('keeps instrumentation failures out of queue dispatch and settlement', async () => {
    const queue = new NativeInvokeQueue(
      () => Promise.resolve('ok'),
      () => null,
      undefined,
      {
        recordingToken: () => recordingToken,
        now: () => 0,
        onTiming: () => {
          throw new Error('observer');
        },
      },
    );
    await expect(queue.invoke('first')).resolves.toBe('ok');
    await expect(queue.invoke('second')).resolves.toBe('ok');
  });

  it('separates original queue age, surviving wait, and acknowledgement service time', async () => {
    let now = 0;
    const gate = deferred<unknown>();
    const acknowledgement = deferred<unknown>();
    const events: NativeInvokeTimingEvent[] = [];
    const queue = new NativeInvokeQueue(
      (command) =>
        command === 'barrier' ? gate.promise : acknowledgement.promise,
      (command) => (command === 'frame_commit' ? command : null),
      undefined,
      {
        recordingToken: () => recordingToken,
        now: () => now,
        onTiming: (event) => events.push(event),
      },
    );
    void queue.invoke('barrier');
    now = 10;
    const original = queue.invoke('frame_commit', 1);
    now = 30;
    expect(queue.invoke('frame_commit', 2)).toBe(original);
    now = 50;
    gate.resolve(0);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(events.filter((event) => event.command === 'frame_commit')).toEqual([
      expect.objectContaining({
        phase: 'dispatch',
        queueWaitMs: 40,
        survivorWaitMs: 20,
        backlogAtEnqueue: 1,
        pendingAtDispatch: 0,
        coalescedTotal: 1,
      }),
    ]);
    expect(events.at(-1)).not.toHaveProperty('serviceMs');
    now = 80;
    acknowledgement.resolve('ok');
    await expect(original).resolves.toBe('ok');
    expect(events.at(-1)).toMatchObject({
      phase: 'fulfilled',
      queueWaitMs: 40,
      survivorWaitMs: 20,
      serviceMs: 30,
      totalMs: 70,
    });
  });
});
