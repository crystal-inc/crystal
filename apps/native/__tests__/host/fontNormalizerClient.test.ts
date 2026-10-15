import { afterEach, describe, expect, it, vi } from 'vitest';
import { CaptureLimitError } from '@repo/web-capture';
import {
  createWorkerFontNormalizer,
  type FontWorkerLike,
  type FontWorkerReply,
  type FontWorkerRequest,
} from '../../src/host/fontNormalizerClient';

const REQUEST = { family: 'Inter', variations: { opsz: 14 }, maxBytes: 1000 };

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
  return { worker, sent, reply };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('worker font normalizer', () => {
  it('creates the worker lazily and round-trips one request, transferring a copy of the bytes', async () => {
    const fake = fakeWorker();
    const create = vi.fn(() => fake.worker);
    const normalize = createWorkerFontNormalizer(create);
    expect(create).not.toHaveBeenCalled();
    const source = new Uint8Array([1, 2, 3]);
    const pending = normalize(source, REQUEST);
    expect(create).toHaveBeenCalledOnce();
    const [{ message, transfer }] = fake.sent;
    expect(message.request).toEqual(REQUEST);
    expect([...message.bytes]).toEqual([1, 2, 3]);
    expect(transfer).toEqual([message.bytes.buffer]);
    // The caller keeps its own bytes: capture memoizes a source across faces.
    expect(source.byteLength).toBe(3);
    fake.reply({
      id: message.id,
      ok: true,
      font: { bytes: new Uint8Array([7]), format: 'ttf', family: 'Inter' },
    });
    await expect(pending).resolves.toEqual({
      bytes: new Uint8Array([7]),
      format: 'ttf',
      family: 'Inter',
    });
  });

  it('rethrows an over-budget font as CaptureLimitError and turns other failures into null', async () => {
    const fake = fakeWorker();
    const normalize = createWorkerFontNormalizer(() => fake.worker);
    const limited = normalize(new Uint8Array([1]), REQUEST);
    const failed = normalize(new Uint8Array([2]), REQUEST);
    fake.reply({ id: fake.sent[0]!.message.id, ok: false, limit: true });
    fake.reply({ id: fake.sent[1]!.message.id, ok: false, limit: false });
    await expect(limited).rejects.toBeInstanceOf(CaptureLimitError);
    await expect(failed).resolves.toBeNull();
  });

  it('terminates a worker that misses the deadline and answers null for everything it held', async () => {
    vi.useFakeTimers();
    const first = fakeWorker();
    const second = fakeWorker();
    const create = vi
      .fn<() => FontWorkerLike>()
      .mockReturnValueOnce(first.worker)
      .mockReturnValueOnce(second.worker);
    const normalize = createWorkerFontNormalizer(create, { timeoutMs: 100 });
    const a = normalize(new Uint8Array([1]), REQUEST);
    const b = normalize(new Uint8Array([2]), REQUEST);
    await vi.advanceTimersByTimeAsync(100);
    await expect(a).resolves.toBeNull();
    await expect(b).resolves.toBeNull();
    expect(first.worker.terminated).toBe(true);
    // A late reply from the terminated worker changes nothing.
    first.reply({
      id: first.sent[0]!.message.id,
      ok: true,
      font: null,
    });
    // The next request gets a fresh worker.
    const c = normalize(new Uint8Array([3]), REQUEST);
    expect(create).toHaveBeenCalledTimes(2);
    second.reply({ id: second.sent[0]!.message.id, ok: true, font: null });
    await expect(c).resolves.toBeNull();
  });

  it('terminates an idle worker after a minute and recreates it on demand', async () => {
    vi.useFakeTimers();
    const fakes = [fakeWorker(), fakeWorker()];
    let created = 0;
    const normalize = createWorkerFontNormalizer(() => fakes[created++]!.worker);
    const first = normalize(new Uint8Array([1]), REQUEST);
    fakes[0]!.reply({ id: fakes[0]!.sent[0]!.message.id, ok: true, font: null });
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
    });
    await expect(normalize(new Uint8Array([1]), REQUEST)).resolves.toBeNull();
  });
});
