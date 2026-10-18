import { afterEach, describe, expect, it, vi } from 'vitest';
import { AssetRegistry } from '../../../src/render-core/channels/assetRegistry';

const PNG_1x1 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC';

afterEach(() => vi.unstubAllGlobals());

describe('AssetRegistry', () => {
  it('keeps entries and listeners isolated by owner', () => {
    const first = new AssetRegistry();
    const second = new AssetRegistry();
    const seen: string[] = [];
    const off = first.subscribe((entry) => seen.push(entry.src));

    first.register('one', new Uint8Array([1]));
    second.register('two', new Uint8Array([2]));
    expect(first.all().map((entry) => entry.src)).toEqual(['one']);
    expect(second.all().map((entry) => entry.src)).toEqual(['two']);
    expect(seen).toEqual(['one']);

    off();
    first.register('three', new Uint8Array([3]));
    expect(seen).toEqual(['one']);
    first.dispose();
    second.dispose();
  });

  it('replaces a source and notifies with its newest bytes', () => {
    const registry = new AssetRegistry();
    const lengths: number[] = [];
    registry.subscribe((entry) => lengths.push(entry.bytes.length));
    registry.register('image', new Uint8Array([1]));
    registry.register('image', new Uint8Array([1, 2, 3]));
    expect(registry.all()).toEqual([
      { src: 'image', bytes: new Uint8Array([1, 2, 3]) },
    ]);
    expect(lengths).toEqual([1, 3]);
    registry.dispose();
  });

  it('decodes a data URL without fetching', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const registry = new AssetRegistry();
    await registry.ensureLoaded(PNG_1x1);
    const [entry] = registry.all();
    expect(entry?.src).toBe(PNG_1x1);
    expect(entry?.bytes[0]).toBe(0x89);
    expect(entry?.bytes[1]).toBe(0x50);
    expect(fetchSpy).not.toHaveBeenCalled();
    registry.dispose();
  });

  it('resolves document bytes before trying a URL', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const registry = new AssetRegistry((key) =>
      key === 'stored-image' ? new Uint8Array([7, 8, 9]) : null,
    );
    await registry.ensureLoaded('stored-image');
    expect(registry.all()).toEqual([
      { src: 'stored-image', bytes: new Uint8Array([7, 8, 9]) },
    ]);
    expect(fetchSpy).not.toHaveBeenCalled();
    registry.dispose();
  });

  it('coalesces concurrent loads and caches the result', async () => {
    const bytes = new Uint8Array([9, 8, 7]);
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      arrayBuffer: async () => bytes.buffer.slice(0),
    });
    vi.stubGlobal('fetch', fetchSpy);
    const registry = new AssetRegistry();
    await Promise.all([
      registry.ensureLoaded('https://example.com/a.png'),
      registry.ensureLoaded('https://example.com/a.png'),
    ]);
    await registry.ensureLoaded('https://example.com/a.png');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(registry.all()).toHaveLength(1);
    registry.dispose();
  });

  it('does not let a load finishing after dispose repopulate bytes', async () => {
    let finish!: (response: Response) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            finish = resolve;
          }),
      ),
    );
    const registry = new AssetRegistry();
    const loading = registry.ensureLoaded('https://example.com/late.png');
    registry.dispose();
    finish({
      ok: true,
      arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
    } as Response);
    await loading;
    expect(registry.all()).toEqual([]);
  });

  it('leaves failed and empty sources unregistered', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }));
    const registry = new AssetRegistry();
    await registry.ensureLoaded('');
    await registry.ensureLoaded('https://example.com/missing.png');
    expect(registry.all()).toEqual([]);
    registry.dispose();
  });
});

describe('AssetRegistry document images', () => {
  it('waits for a resolver that has to fetch the bytes', async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    let answer!: (value: Uint8Array) => void;
    const registry = new AssetRegistry(
      () => new Promise<Uint8Array>((resolve) => (answer = resolve)),
    );
    const seen: string[] = [];
    registry.subscribe((entry) => seen.push(entry.src));
    const loading = registry.ensureLoaded('f'.repeat(64));
    answer(bytes);
    await loading;
    expect(seen).toEqual(['f'.repeat(64)]);
    registry.dispose();
  });

  it('never fetches a bare content key as a relative URL', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const registry = new AssetRegistry(() => null);
    await registry.ensureLoaded('f'.repeat(64));
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(registry.has('f'.repeat(64))).toBe(false);
    registry.dispose();
  });
});
