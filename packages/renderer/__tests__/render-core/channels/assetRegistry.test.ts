import { afterEach, describe, expect, it, vi } from 'vitest';
import { AssetRegistry } from '../../../src/render-core/channels/assetRegistry';

const PNG_1x1 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC';

afterEach(() => vi.unstubAllGlobals());

describe('AssetRegistry', () => {
  it('replaces bytes only in the owning registry and notifies only its live listener', () => {
    const first = new AssetRegistry();
    const second = new AssetRegistry();
    const seen: Array<{ src: string; bytes: number[] }> = [];
    const off = first.subscribe(({ src, bytes }) =>
      seen.push({ src, bytes: [...bytes] }),
    );

    first.register('image', Uint8Array.of(1));
    second.register('image', Uint8Array.of(2));
    first.register('image', Uint8Array.of(1, 2, 3));
    expect(first.all()).toEqual([
      { src: 'image', bytes: Uint8Array.of(1, 2, 3) },
    ]);
    expect(second.all()).toEqual([{ src: 'image', bytes: Uint8Array.of(2) }]);
    expect(seen).toEqual([
      { src: 'image', bytes: [1] },
      { src: 'image', bytes: [1, 2, 3] },
    ]);

    off();
    first.register('three', Uint8Array.of(3));
    expect(first.get('three')).toEqual(Uint8Array.of(3));
    expect(seen).toHaveLength(2);
    first.dispose();
    second.dispose();
  });

  it('decodes inline and document images locally, then coalesces and caches a URL load', async () => {
    const url = 'https://example.com/a.png';
    const documentUrl = 'https://example.com/document.png';
    const bytes = Uint8Array.of(9, 8, 7);
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      arrayBuffer: async () => bytes.buffer.slice(0),
    });
    vi.stubGlobal('fetch', fetchSpy);
    const registry = new AssetRegistry((key) =>
      key === 'stored-image' || key === documentUrl
        ? Uint8Array.of(7, 8, 9)
        : null,
    );
    await registry.ensureLoaded(PNG_1x1);
    expect(registry.all()).toHaveLength(1);
    expect(registry.get(PNG_1x1)?.slice(0, 2)).toEqual(
      Uint8Array.of(0x89, 0x50),
    );
    await registry.ensureLoaded('stored-image');
    await registry.ensureLoaded(documentUrl);
    expect(registry.get('stored-image')).toEqual(Uint8Array.of(7, 8, 9));
    expect(registry.get(documentUrl)).toEqual(Uint8Array.of(7, 8, 9));
    expect(fetchSpy).not.toHaveBeenCalled();

    await Promise.all([registry.ensureLoaded(url), registry.ensureLoaded(url)]);
    await registry.ensureLoaded(url);
    expect(fetchSpy).toHaveBeenCalledExactlyOnceWith(url);
    expect(registry.get(url)).toEqual(Uint8Array.of(9, 8, 7));
    expect(registry.all()).toHaveLength(4);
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

  it('skips empty keys and unknown document hashes, and leaves failed URLs unregistered', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({ ok: false });
    vi.stubGlobal('fetch', fetchSpy);
    const resolveBytes = vi.fn(() => null);
    const registry = new AssetRegistry(resolveBytes);
    const missingKey = 'f'.repeat(64);
    const missingUrl = 'https://example.com/missing.png';
    await registry.ensureLoaded('');
    expect(resolveBytes).not.toHaveBeenCalled();
    await registry.ensureLoaded(missingKey);
    expect(resolveBytes).toHaveBeenCalledExactlyOnceWith(missingKey);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(registry.has(missingKey)).toBe(false);

    await registry.ensureLoaded(missingUrl);
    expect(fetchSpy).toHaveBeenCalledExactlyOnceWith(missingUrl);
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
});
