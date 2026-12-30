import { afterEach, describe, expect, it, vi } from 'vitest';
import { CaptureLimitError } from '@repo/web-capture';
import {
  createWorkerFontNormalizer,
  type FontWorkerLike,
  type FontWorkerReply,
  type FontWorkerRequest,
} from '../../src/host/fontNormalizerClient';

const REQUEST = { family: 'Inter', variations: { opsz: 14 }, maxBytes: 1000 };

type Normalize = Extract<FontWorkerRequest, { type: 'normalize' }>;

/** A worker double: records what it was sent and replies when told to. */
function fakeWorker() {
  const sent: { message: FontWorkerRequest; transfer: Transferable[] }[] = [];
  const worker: FontWorkerLike & { terminated: boolean } = {
    terminated: false,
    onmessage: null,
    onerror: null,
    postMessage(message, options) {
      sent.push({ message, transfer: options.transfer });
    },
    terminate() {
      this.terminated = true;
    },
  };
  const reply = (data: FontWorkerReply) =>
    worker.onmessage?.({ data } as MessageEvent<FontWorkerReply>);
  /** The fonts sent so far, waiting for the wasm hand-off they follow. */
  const fonts = async () => {
    await vi.waitFor(() =>
      expect(sent.some(({ message }) => message.type === 'normalize')).toBe(
        true,
      ),
    );
    return sent
      .filter(({ message }) => message.type === 'normalize')
      .map(({ message }) => message as Normalize);
  };
  /** The fonts sent so far, read now: under fake timers `vi.waitFor` would advance the clock. */
  const posted = () =>
    sent
      .filter(({ message }) => message.type === 'normalize')
      .map(({ message }) => message as Normalize);
  return { worker, sent, reply, fonts, posted };
}

const wasm = () => vi.fn(async () => new Uint8Array([0, 97, 115, 109]).buffer);

afterEach(() => {
  vi.useRealTimers();
});

describe('worker font normalizer', () => {
  it('creates the worker lazily, hands it the wasm first, and round-trips a copy of the bytes', async () => {
    const fake = fakeWorker();
    const create = vi.fn(() => fake.worker);
    const loadWasm = wasm();
    const normalize = createWorkerFontNormalizer(create, loadWasm);
    expect(create).not.toHaveBeenCalled();
    expect(loadWasm).not.toHaveBeenCalled();
    const source = new Uint8Array([1, 2, 3]);
    const pending = normalize(source, REQUEST);
    expect(create).toHaveBeenCalledOnce();
    const [message] = await fake.fonts();
    const [init, font] = fake.sent;
    expect(init!.message).toMatchObject({ type: 'init' });
    const handed = (init!.message as { wasm: ArrayBuffer }).wasm;
    expect(init!.transfer).toEqual([handed]);
    expect(font!.message).toBe(message);
    expect(message!.request).toEqual(REQUEST);
    expect([...message!.bytes]).toEqual([1, 2, 3]);
    expect(font!.transfer).toEqual([message!.bytes.buffer]);
    // The caller keeps its own bytes: capture memoizes a source across faces.
    expect(source.byteLength).toBe(3);
    fake.reply({
      id: message!.id,
      ok: true,
      font: { bytes: new Uint8Array([7]), format: 'ttf', family: 'Inter' },
    });
    await expect(pending).resolves.toEqual({
      bytes: new Uint8Array([7]),
      format: 'ttf',
      family: 'Inter',
    });
    // One wasm hand-off per worker, however many fonts it normalizes.
    void normalize(new Uint8Array([4]), REQUEST);
    await vi.waitFor(() => expect(fake.sent).toHaveLength(3));
    expect(loadWasm).toHaveBeenCalledOnce();
  });

  it('rethrows an over-budget font as CaptureLimitError and turns other failures into null', async () => {
    const fake = fakeWorker();
    const normalize = createWorkerFontNormalizer(() => fake.worker, wasm());
    const limited = normalize(new Uint8Array([1]), REQUEST);
    // Own the expected rejection before the worker can deliver it. Waiting for
    // the next queued font first would briefly leave this rejection unhandled.
    const limitedResult =
      expect(limited).rejects.toBeInstanceOf(CaptureLimitError);
    const failed = normalize(new Uint8Array([2]), REQUEST);
    const [first] = await fake.fonts();
    fake.reply({ id: first!.id, ok: false, limit: true });
    await vi.waitFor(() => expect(fake.posted()).toHaveLength(2));
    const second = fake.posted()[1]!;
    fake.reply({ id: second.id, ok: false, limit: false });
    await limitedResult;
    await expect(failed).resolves.toBeNull();
  });

  it('answers null when the wasm cannot be loaded, and loads it again for the next font', async () => {
    const fakes = [fakeWorker(), fakeWorker()];
    let created = 0;
    const loadWasm = vi
      .fn<() => Promise<ArrayBuffer>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(new ArrayBuffer(4));
    const normalize = createWorkerFontNormalizer(
      () => fakes[created++]!.worker,
      loadWasm,
    );
    await expect(normalize(new Uint8Array([1]), REQUEST)).resolves.toBeNull();
    expect(fakes[0]!.worker.terminated).toBe(true);
    expect(fakes[0]!.sent).toEqual([]);
    const retried = normalize(new Uint8Array([2]), REQUEST);
    const [message] = await fakes[1]!.fonts();
    fakes[1]!.reply({ id: message!.id, ok: true, font: null });
    await expect(retried).resolves.toBeNull();
    expect(loadWasm).toHaveBeenCalledTimes(2);
  });

  it('goes on with the fonts queued behind a failed load, on a fresh worker', async () => {
    const fakes = [fakeWorker(), fakeWorker()];
    let created = 0;
    const loadWasm = vi
      .fn<() => Promise<ArrayBuffer>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(new ArrayBuffer(4));
    const normalize = createWorkerFontNormalizer(
      () => fakes[created++]!.worker,
      loadWasm,
    );
    const onLost = vi.fn();
    const first = normalize(new Uint8Array([1]), REQUEST, { onLost });
    const queued = normalize(new Uint8Array([2]), REQUEST);
    await expect(first).resolves.toBeNull();
    expect(onLost.mock.calls).toEqual([
      ['the font wasm did not load: Error: offline'],
    ]);
    const [message] = await fakes[1]!.fonts();
    expect([...message!.bytes]).toEqual([2]);
    const font = {
      bytes: new Uint8Array([9]),
      format: 'ttf' as const,
      family: 'Inter',
    };
    fakes[1]!.reply({ id: message!.id, ok: true, font });
    await expect(queued).resolves.toEqual(font);
  });

  it('says why a font is lost, whichever end lost it, and nothing when its own signal ended it', async () => {
    const fakes = [fakeWorker(), fakeWorker()];
    let created = 0;
    const normalize = createWorkerFontNormalizer(
      () => fakes[created++]!.worker,
      wasm(),
    );
    const reasons: string[] = [];
    const onLost = (reason: string) => void reasons.push(reason);
    const ask = (signal?: AbortSignal) =>
      normalize(new Uint8Array([1]), REQUEST, { onLost, signal });

    const unusable = ask();
    const [first] = await fakes[0]!.fonts();
    fakes[0]!.reply({
      id: first!.id,
      ok: true,
      font: null,
      lost: 'reading the font: Error: no head table',
    });
    await expect(unusable).resolves.toBeNull();

    const ended = new AbortController();
    const cancelled = ask(ended.signal);
    ended.abort();
    await expect(cancelled).resolves.toBeNull();

    const crashed = ask();
    await vi.waitFor(() => expect(fakes[0]!.posted()).toHaveLength(2));
    fakes[0]!.worker.onerror?.({ message: 'out of memory' } as ErrorEvent);
    await expect(crashed).resolves.toBeNull();
    expect(fakes[0]!.worker.terminated).toBe(true);

    expect(reasons).toEqual([
      'reading the font: Error: no head table',
      'the font worker failed: out of memory',
    ]);
  });

  it('terminates a worker that misses the deadline, answers that font null, and moves on to a fresh worker', async () => {
    vi.useFakeTimers();
    const first = fakeWorker();
    const second = fakeWorker();
    const create = vi
      .fn<() => FontWorkerLike>()
      .mockReturnValueOnce(first.worker)
      .mockReturnValueOnce(second.worker);
    const normalize = createWorkerFontNormalizer(create, wasm(), {
      timeoutMs: 100,
    });
    const a = normalize(new Uint8Array([1]), REQUEST);
    const b = normalize(new Uint8Array([2]), REQUEST);
    await vi.advanceTimersByTimeAsync(0);
    const [held] = first.posted();
    // One font at a time: the second waits for the first rather than being posted with it.
    expect(first.posted().map((font) => font.bytes[0])).toEqual([1]);
    await vi.advanceTimersByTimeAsync(100);
    await expect(a).resolves.toBeNull();
    expect(first.worker.terminated).toBe(true);
    // A late reply from the terminated worker changes nothing.
    first.reply({ id: held!.id, ok: true, font: null });
    // The font queued behind it goes on, on a fresh worker.
    expect(create).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(0);
    const [next] = second.posted();
    expect([...next!.bytes]).toEqual([2]);
    const font = {
      bytes: new Uint8Array([9]),
      format: 'ttf' as const,
      family: 'Inter',
    };
    second.reply({ id: next!.id, ok: true, font });
    await expect(b).resolves.toEqual(font);
  });

  it("starts a font's deadline when it is posted, not when it was asked for", async () => {
    vi.useFakeTimers();
    const fake = fakeWorker();
    const normalize = createWorkerFontNormalizer(() => fake.worker, wasm(), {
      timeoutMs: 100,
    });
    const font = {
      bytes: new Uint8Array([9]),
      format: 'ttf' as const,
      family: 'Inter',
    };
    const a = normalize(new Uint8Array([1]), REQUEST);
    const b = normalize(new Uint8Array([2]), REQUEST);
    await vi.advanceTimersByTimeAsync(0);
    const [first] = fake.posted();
    await vi.advanceTimersByTimeAsync(80);
    fake.reply({ id: first!.id, ok: true, font });
    await expect(a).resolves.toEqual(font);
    await vi.advanceTimersByTimeAsync(0);
    const second = fake.posted().find((message) => message.bytes[0] === 2)!;
    // 100 ms after it was asked for, 20 after it was posted: still within its own deadline.
    await vi.advanceTimersByTimeAsync(20);
    expect(fake.worker.terminated).toBe(false);
    fake.reply({ id: second.id, ok: true, font });
    await expect(b).resolves.toEqual(font);
  });

  it('never posts a font whose signal ends while it waits, and ignores the reply for one that ends while it runs', async () => {
    const fake = fakeWorker();
    const normalize = createWorkerFontNormalizer(() => fake.worker, wasm());
    const running = new AbortController();
    const waiting = new AbortController();
    const a = normalize(new Uint8Array([1]), REQUEST, {
      signal: running.signal,
    });
    const b = normalize(new Uint8Array([2]), REQUEST, {
      signal: waiting.signal,
    });
    const c = normalize(new Uint8Array([3]), REQUEST);
    const [first] = await fake.fonts();
    waiting.abort();
    running.abort();
    await expect(a).resolves.toBeNull();
    await expect(b).resolves.toBeNull();
    // The worker's answer for the cancelled font arrives; it is not the next font's.
    fake.reply({
      id: first!.id,
      ok: true,
      font: { bytes: new Uint8Array([7]), format: 'ttf', family: 'Inter' },
    });
    await vi.waitFor(() =>
      expect(
        fake.sent.filter(({ message }) => message.type === 'normalize'),
      ).toHaveLength(2),
    );
    const posted = (await fake.fonts()).map((message) => message.bytes[0]);
    expect(posted).toEqual([1, 3]);
    const third = (await fake.fonts())[1]!;
    fake.reply({ id: third.id, ok: true, font: null });
    await expect(c).resolves.toBeNull();
    // Already cancelled before asking: nothing is created or posted for it.
    const done = new AbortController();
    done.abort();
    await expect(
      normalize(new Uint8Array([4]), REQUEST, { signal: done.signal }),
    ).resolves.toBeNull();
    expect(
      fake.sent.filter(({ message }) => message.type === 'normalize'),
    ).toHaveLength(2);
  });

  it('terminates an idle worker after a minute and recreates it on demand', async () => {
    vi.useFakeTimers();
    const fakes = [fakeWorker(), fakeWorker()];
    let created = 0;
    const normalize = createWorkerFontNormalizer(
      () => fakes[created++]!.worker,
      wasm(),
    );
    const first = normalize(new Uint8Array([1]), REQUEST);
    await vi.advanceTimersByTimeAsync(0);
    const [message] = await fakes[0]!.fonts();
    fakes[0]!.reply({ id: message!.id, ok: true, font: null });
    await first;
    await vi.advanceTimersByTimeAsync(59_999);
    expect(fakes[0]!.worker.terminated).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(fakes[0]!.worker.terminated).toBe(true);
    void normalize(new Uint8Array([2]), REQUEST);
    expect(created).toBe(2);
  });

  it('answers null when the worker cannot be created', async () => {
    const normalize = createWorkerFontNormalizer(() => {
      throw new Error('no workers here');
    }, wasm());
    const onLost = vi.fn();
    await expect(
      normalize(new Uint8Array([1]), REQUEST, { onLost }),
    ).resolves.toBeNull();
    expect(onLost.mock.calls).toEqual([
      ['the font worker did not start: Error: no workers here'],
    ]);
  });
});

describe('worker font normalizer pool', () => {
  it('spreads requests over idle workers up to its size, then onto the least busy one', async () => {
    const fakes: ReturnType<typeof fakeWorker>[] = [];
    const create = vi.fn(() => {
      const fake = fakeWorker();
      fakes.push(fake);
      return fake.worker;
    });
    const normalize = createWorkerFontNormalizer(create, wasm(), {
      workers: 2,
    });
    const first = normalize(new Uint8Array([1]), REQUEST);
    const second = normalize(new Uint8Array([2]), REQUEST);
    expect(create).toHaveBeenCalledTimes(2);
    const [a] = await fakes[0]!.fonts();
    const [b] = await fakes[1]!.fonts();
    expect([...a!.bytes]).toEqual([1]);
    expect([...b!.bytes]).toEqual([2]);
    // Both are busy and the pool is full: the third queues on one of them, no third worker.
    const third = normalize(new Uint8Array([3]), REQUEST);
    expect(create).toHaveBeenCalledTimes(2);
    const font = (byte: number) => ({
      bytes: new Uint8Array([byte]),
      format: 'ttf' as const,
      family: 'Inter',
    });
    fakes[0]!.reply({ id: a!.id, ok: true, font: font(10) });
    fakes[1]!.reply({ id: b!.id, ok: true, font: font(20) });
    await expect(first).resolves.toEqual(font(10));
    await expect(second).resolves.toEqual(font(20));
    const queued = (await Promise.all(fakes.map((fake) => fake.fonts())))
      .flat()
      .find((message) => message.bytes[0] === 3)!;
    const owner = fakes.find((fake) =>
      fake.sent.some(({ message }) => message === queued),
    )!;
    owner.reply({ id: queued.id, ok: true, font: font(30) });
    await expect(third).resolves.toEqual(font(30));
    // An idle worker takes the next request.
    void normalize(new Uint8Array([4]), REQUEST);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('gives a request to the least busy worker, not merely the first', async () => {
    const fakes: ReturnType<typeof fakeWorker>[] = [];
    const normalize = createWorkerFontNormalizer(
      () => {
        const fake = fakeWorker();
        fakes.push(fake);
        return fake.worker;
      },
      wasm(),
      { workers: 2 },
    );
    void normalize(new Uint8Array([1]), REQUEST); // the first worker
    const second = normalize(new Uint8Array([2]), REQUEST); // the second
    void normalize(new Uint8Array([3]), REQUEST); // a tie: the first, now two in flight
    void normalize(new Uint8Array([4]), REQUEST); // the second has fewer: one
    const [b] = await fakes[1]!.fonts();
    fakes[1]!.reply({ id: b!.id, ok: true, font: null });
    await second;
    await vi.waitFor(async () =>
      expect(
        (await fakes[1]!.fonts()).map((message) => message.bytes[0]),
      ).toEqual([2, 4]),
    );
    expect(
      (await fakes[0]!.fonts()).map((message) => message.bytes[0]),
    ).toEqual([1]);
  });

  it('is one worker by default', async () => {
    const fake = fakeWorker();
    const create = vi.fn(() => fake.worker);
    const normalize = createWorkerFontNormalizer(create, wasm());
    void normalize(new Uint8Array([1]), REQUEST);
    void normalize(new Uint8Array([2]), REQUEST);
    expect(create).toHaveBeenCalledOnce();
  });
});
