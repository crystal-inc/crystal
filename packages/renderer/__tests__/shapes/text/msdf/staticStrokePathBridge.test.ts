import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createStaticStrokePathBridge } from '../../../../src/shapes/text/msdf/staticStrokePathBridge';
import { createSdfBitmapFontStore } from '../../../../src/shapes/text/sdf/sdfBitmapFontStore';
import type { StaticPathExtractor } from '../../../../src/shapes/text/msdf/staticPathExtractor';
import type { RegisteredFont } from '../../../../src/shapes/text/harfbuzzjs/fontRegistry';

function makeFont(overrides: Partial<RegisteredFont> = {}): RegisteredFont {
  return {
    family: 'Inter',
    weight: 400,
    italic: false,
    hash: 'inter-hash',
    buffer: new ArrayBuffer(16),
    // Test-only stubs — the bridge never touches these.
    face: {} as RegisteredFont['face'],
    font: {} as RegisteredFont['font'],
    fontFace: {} as RegisteredFont['fontFace'],
    ...overrides,
  };
}

function makeExtractor(
  paths: Record<number, string | null>,
  upem = 2048,
): StaticPathExtractor {
  return {
    async getPath(_buffer, cp) {
      // `?? null` to surface "key not in dict" as null too.
      return paths[cp] ?? null;
    },
    async getUpem(_buffer) {
      return upem;
    },
    destroy() {},
  };
}

describe('staticStrokePathBridge', () => {
  let store: ReturnType<typeof createSdfBitmapFontStore>;

  beforeEach(() => {
    store = createSdfBitmapFontStore();
  });

  it('writes extracted paths into the SDF font store and fires onPathsReady', async () => {
    const extractor = makeExtractor({ 65: 'M0 0L10 0', 66: 'M0 0L20 0' });
    const bridge = createStaticStrokePathBridge({ store, extractor });

    const ready = vi.fn();
    bridge.onPathsReady(ready);

    const font = makeFont();
    bridge.requestPaths(font, [65, 66]);

    // Bridge is async — let the in-flight extract resolve.
    await new Promise<void>((resolve) => queueMicrotask(resolve));
    await new Promise<void>((resolve) => queueMicrotask(resolve));

    const paths = store.getPaths({
      family: font.family,
      fontHash: font.hash,
      weight: font.weight,
      italic: font.italic,
      axesKey: '',
    });
    expect(paths?.get(65)).toBe('M0 0L10 0');
    expect(paths?.get(66)).toBe('M0 0L20 0');
    expect(ready).toHaveBeenCalledWith(font);
  });

  it('skips codepoints already present in the store (idempotent)', async () => {
    const extractor = makeExtractor({ 65: 'M-fresh' });
    const getPath = vi.spyOn(extractor, 'getPath');
    const bridge = createStaticStrokePathBridge({ store, extractor });

    // Pre-populate the store with cp 65.
    store.setPaths(
      { family: 'roboto', fontHash: 'inter-hash', weight: 400, italic: false, axesKey: '' },
      new Map([[65, 'M-existing']]),
    );

    bridge.requestPaths(makeFont(), [65]);
    await new Promise<void>((resolve) => queueMicrotask(resolve));

    expect(getPath).not.toHaveBeenCalled();
    const paths = store.getPaths({
      family: 'Inter',
      fontHash: 'inter-hash',
      weight: 400,
      italic: false,
      axesKey: '',
    });
    expect(paths?.get(65)).toBe('M-existing');
  });

  it('preserves previously-extracted paths when adding new codepoints (union semantics)', async () => {
    const extractor = makeExtractor({ 65: 'pA', 66: 'pB', 67: 'pC' });
    const bridge = createStaticStrokePathBridge({ store, extractor });

    bridge.requestPaths(makeFont(), [65, 66]);
    await new Promise<void>((resolve) => queueMicrotask(resolve));
    await new Promise<void>((resolve) => queueMicrotask(resolve));

    // Second batch adds cp 67 — first two must still be in the store.
    bridge.requestPaths(makeFont(), [67]);
    await new Promise<void>((resolve) => queueMicrotask(resolve));
    await new Promise<void>((resolve) => queueMicrotask(resolve));

    const paths = store.getPaths({
      family: 'Inter',
      fontHash: 'inter-hash',
      weight: 400,
      italic: false,
      axesKey: '',
    });
    expect(paths?.get(65)).toBe('pA');
    expect(paths?.get(66)).toBe('pB');
    expect(paths?.get(67)).toBe('pC');
  });

  it('coalesces concurrent requests for the same fontHash', async () => {
    // Block the extractor until we let it through, so two concurrent
    // requestPaths calls overlap.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let extractCount = 0;
    const extractor: StaticPathExtractor = {
      async getPath(_buffer, _cp) {
        extractCount++;
        await gate;
        return 'P';
      },
      async getUpem(_buffer) {
        return 2048;
      },
      destroy() {},
    };

    const bridge = createStaticStrokePathBridge({ store, extractor });
    const font = makeFont();

    bridge.requestPaths(font, [65]);
    bridge.requestPaths(font, [66]); // dropped — first request is in-flight
    expect(extractCount).toBe(1); // only the first ran getPath synchronously up to the await

    release();
    await new Promise<void>((resolve) => queueMicrotask(resolve));
    await new Promise<void>((resolve) => queueMicrotask(resolve));

    // Only the first batch's codepoint (65) made it into the store.
    const paths = store.getPaths({
      family: 'Inter',
      fontHash: 'inter-hash',
      weight: 400,
      italic: false,
      axesKey: '',
    });
    expect(paths?.get(65)).toBe('P');
    expect(paths?.get(66)).toBeUndefined();
  });

  it('treats null extractor results as missing paths (no entry written, no throw)', async () => {
    const extractor = makeExtractor({ 65: null, 66: 'pB' });
    const bridge = createStaticStrokePathBridge({ store, extractor });

    bridge.requestPaths(makeFont(), [65, 66]);
    await new Promise<void>((resolve) => queueMicrotask(resolve));
    await new Promise<void>((resolve) => queueMicrotask(resolve));

    const paths = store.getPaths({
      family: 'Inter',
      fontHash: 'inter-hash',
      weight: 400,
      italic: false,
      axesKey: '',
    });
    expect(paths?.has(65)).toBe(false);
    expect(paths?.get(66)).toBe('pB');
  });

  it('keys requests by fontHash — distinct fonts get separate store entries', async () => {
    const extractor = makeExtractor({ 65: 'P' });
    const bridge = createStaticStrokePathBridge({ store, extractor });

    const interRegular = makeFont({ hash: 'inter-regular' });
    const interBold = makeFont({ hash: 'inter-bold', weight: 700 });

    bridge.requestPaths(interRegular, [65]);
    bridge.requestPaths(interBold, [65]);
    await new Promise<void>((resolve) => queueMicrotask(resolve));
    await new Promise<void>((resolve) => queueMicrotask(resolve));

    expect(
      store.getPaths({ family: 'roboto', fontHash: 'inter-regular', weight: 400, italic: false, axesKey: '' })?.get(65),
    ).toBe('P');
    expect(
      store.getPaths({ family: 'roboto', fontHash: 'inter-bold', weight: 700, italic: false, axesKey: '' })?.get(65),
    ).toBe('P');
  });

  it('does no work for an empty codepoint list', () => {
    const extractor = makeExtractor({});
    const getPath = vi.spyOn(extractor, 'getPath');
    const bridge = createStaticStrokePathBridge({ store, extractor });
    bridge.requestPaths(makeFont(), []);
    expect(getPath).not.toHaveBeenCalled();
  });

  it('writes the font upem alongside paths so stroke renderer can scale outlines', async () => {
    // Pacifico is upem 1000 — non-default value the bridge must propagate
    // so the stroke renderer doesn't fall back to its hardcoded 2048 and
    // render outlines at the wrong physical size.
    const extractor = makeExtractor({ 65: 'pA' }, 1000);
    const bridge = createStaticStrokePathBridge({ store, extractor });
    const font = makeFont({ family: 'Pacifico', hash: 'pacifico-hash' });

    bridge.requestPaths(font, [65]);
    await new Promise<void>((resolve) => queueMicrotask(resolve));
    await new Promise<void>((resolve) => queueMicrotask(resolve));

    const key = { family: 'roboto', fontHash: 'pacifico-hash', weight: 400, italic: false, axesKey: '' };
    expect(store.getUpem(key)).toBe(1000);
  });

  it('does NOT clobber a previously-cached upem when extractor returns null (HB init failure)', async () => {
    // Pre-populate the store with a known upem.
    const key = { family: 'roboto', fontHash: 'inter-hash', weight: 400, italic: false, axesKey: '' };
    store.setPaths(key, new Map([[65, 'old']]), 2048);
    expect(store.getUpem(key)).toBe(2048);

    // Bridge with an extractor whose getUpem returns null — mirrors the
    // sticky failure mode after HB init throws.
    const extractor: StaticPathExtractor = {
      async getPath(_buffer, _cp) {
        return 'new';
      },
      async getUpem(_buffer) {
        return null;
      },
      destroy() {},
    };
    const bridge = createStaticStrokePathBridge({ store, extractor });
    bridge.requestPaths(makeFont(), [66]);
    await new Promise<void>((resolve) => queueMicrotask(resolve));
    await new Promise<void>((resolve) => queueMicrotask(resolve));

    // upem must still be 2048 — the bridge passed `upem ?? undefined` so
    // sdfBitmapFontStore.setPaths skipped the overwrite.
    expect(store.getUpem(key)).toBe(2048);
  });

  it('unions paths with concurrent writes that landed during the extract window', async () => {
    // Block the extractor's getPath until we release. During the block,
    // simulate a concurrent writer adding a different codepoint to the same
    // store slot (could happen if the same fontHash were ever fed through
    // both static and dynamic paths). The bridge must NOT clobber the
    // concurrent write when it finally commits.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const extractor: StaticPathExtractor = {
      async getPath(_buffer, cp) {
        await gate;
        return cp === 65 ? 'pA' : 'pB';
      },
      async getUpem(_buffer) {
        return 2048;
      },
      destroy() {},
    };

    const bridge = createStaticStrokePathBridge({ store, extractor });
    const font = makeFont();
    bridge.requestPaths(font, [65]);

    // While the bridge's getPath await is blocked, a concurrent writer
    // adds codepoint 67 to the same slot.
    const key = { family: 'roboto', fontHash: 'inter-hash', weight: 400, italic: false, axesKey: '' };
    store.setPaths(key, new Map([[67, 'pC-concurrent']]), 2048);

    release();
    await new Promise<void>((resolve) => queueMicrotask(resolve));
    await new Promise<void>((resolve) => queueMicrotask(resolve));

    const paths = store.getPaths(key);
    expect(paths?.get(65)).toBe('pA');             // bridge's extracted entry
    expect(paths?.get(67)).toBe('pC-concurrent');  // concurrent write preserved
  });
});
