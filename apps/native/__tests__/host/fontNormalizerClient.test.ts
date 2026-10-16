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
      expect(sent.some(({ message }) => message.type === 'normalize')).toBe(true),
    );
    return sent
      .filter(({ message }) => message.type === 'normalize')
      .map(({ message }) => message as Normalize);
  };
  return { worker, sent, reply, fonts };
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
    const failed = normalize(new Uint8Array([2]), REQUEST);
    await vi.waitFor(() => expect(fake.sent).toHaveLength(3));
    const [first, second] = await fake.fonts();
    fake.reply({ id: first!.id, ok: false, limit: true });
    fake.reply({ id: second!.id, ok: false, limit: false });
    await expect(limited).rejects.toBeInstanceOf(CaptureLimitError);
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

  it('terminates a worker that misses the deadline and answers null for everything it held', async () => {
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
    const [held] = await first.fonts();
    await vi.advanceTimersByTimeAsync(100);
    await expect(a).resolves.toBeNull();
    await expect(b).resolves.toBeNull();
    expect(first.worker.terminated).toBe(true);
    // A late reply from the terminated worker changes nothing.
    first.reply({ id: held!.id, ok: true, font: null });
    // The next request gets a fresh worker.
    const c = normalize(new Uint8Array([3]), REQUEST);
    expect(create).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(0);
    const [next] = await second.fonts();
    second.reply({ id: next!.id, ok: true, font: null });
    await expect(c).resolves.toBeNull();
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
    await expect(normalize(new Uint8Array([1]), REQUEST)).resolves.toBeNull();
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
    const normalize = createWorkerFontNormalizer(create, wasm(), { workers: 2 });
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
    const queued = (
      await Promise.all(fakes.map((fake) => fake.fonts()))
    ).flat().find((message) => message.bytes[0] === 3)!;
    const owner = fakes.find((fake) =>
      fake.sent.some(({ message }) => message === queued),
    )!;
    owner.reply({ id: queued.id, ok: true, font: font(30) });
    await expect(third).resolves.toEqual(font(30));
    // An idle worker takes the next request.
    void normalize(new Uint8Array([4]), REQUEST);
    expect(create).toHaveBeenCalledTimes(2);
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
