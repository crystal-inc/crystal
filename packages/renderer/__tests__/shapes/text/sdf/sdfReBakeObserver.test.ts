import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Cache } from 'pixi.js';

// Mocks for the registry + scan modules so we can simulate registered fonts +
// doc codepoints without standing up a real Skia typeface.
const { registeredMock, scanMock, hasMsdfMock } = vi.hoisted(() => ({
  registeredMock: vi.fn(() => [] as any[]),
  scanMock: vi.fn(() => new Map<string, Set<number>>()),
  hasMsdfMock: vi.fn((_family: string, _weight: number, _italic: boolean) => false),
}));

vi.mock('../../../../src/shapes/text/harfbuzzjs/fontRegistry', () => ({
  getAllRegistered: registeredMock,
}));

vi.mock('../../../../src/shapes/text/msdf', () => ({
  hasMsdfFont: hasMsdfMock,
}));

vi.mock('../../../../src/shapes/text/fonts/scanDocCodepoints', async () => {
  const actual = await vi.importActual<
    typeof import('../../../../src/shapes/text/fonts/scanDocCodepoints')
  >('../../../../src/shapes/text/fonts/scanDocCodepoints');
  return {
    ...actual,
    scanDocCodepoints: scanMock,
  };
});

import { attachSdfReBakeObserver } from '../../../../src/shapes/text/sdf/sdfReBakeObserver';
import { fontTupleKey } from '../../../../src/shapes/text/fonts/scanDocCodepoints';

function makeScene(opts: {
  textNodeIds: readonly string[];
  nonTextNodeIds?: readonly string[];
}) {
  const nodes = new Map<string, any>();
  for (const id of opts.textNodeIds) {
    nodes.set(id, {
      id,
      type: 'text',
      components: { text: { doc: {} as any }, transform: {} as any, appearance: {} as any },
    });
  }
  for (const id of opts.nonTextNodeIds ?? []) {
    nodes.set(id, {
      id,
      type: 'rect',
      components: { transform: {} as any, appearance: {} as any },
    });
  }
  let cb: ((dirtyIds: ReadonlySet<string>) => void) | null = null;
  return {
    getAllNodes: () => nodes,
    subscribeAll: (fn: (dirtyIds: ReadonlySet<string>) => void) => {
      cb = fn;
      return () => {
        cb = null;
      };
    },
    fire: (ids: ReadonlySet<string>) => cb?.(ids),
  };
}

function fakeFontEntry(family: string, weight: number, italic: boolean): any {
  return {
    family,
    weight,
    italic,
    hash: 'h',
    face: {},
    font: {},
    fontFace: {},
    buffer: new ArrayBuffer(0),
  };
}

beforeEach(() => {
  registeredMock.mockReset();
  scanMock.mockReset();
  hasMsdfMock.mockReset();
  // Clear PixiJS cache between tests so a prior installed BitmapFont
  // doesn't leak into the next case's coverage check.
  Cache.reset();
  registeredMock.mockReturnValue([]);
  scanMock.mockReturnValue(new Map());
  hasMsdfMock.mockImplementation(() => false);
});

describe('attachSdfReBakeObserver', () => {
  it('returns an unsubscribe fn that detaches from subscribeAll', () => {
    const scene = makeScene({ textNodeIds: ['n1'] });
    const prewarm = { onFontRegistered: vi.fn(async () => {}) };
    const off = attachSdfReBakeObserver({ scene: scene as any, prewarm });
    off();
    // After unsubscribe, firing dirty ids must NOT invoke prewarm.
    scene.fire(new Set(['n1']));
    expect(prewarm.onFontRegistered).not.toHaveBeenCalled();
  });

  it('skips when no dirty id corresponds to a text node', () => {
    const scene = makeScene({ textNodeIds: [], nonTextNodeIds: ['r1'] });
    registeredMock.mockReturnValue([fakeFontEntry('Roboto', 400, false)]);
    const prewarm = { onFontRegistered: vi.fn(async () => {}) };
    attachSdfReBakeObserver({ scene: scene as any, prewarm });
    scene.fire(new Set(['r1']));
    expect(prewarm.onFontRegistered).not.toHaveBeenCalled();
    // No scan needed when there's no text node touched.
    expect(scanMock).not.toHaveBeenCalled();
  });

  it('skips re-bake for tuples whose static MSDF already covers them (e.g. bundled Inter)', () => {
    const scene = makeScene({ textNodeIds: ['n1'] });
    registeredMock.mockReturnValue([fakeFontEntry('Inter', 400, false)]);
    hasMsdfMock.mockImplementation((family) => family === 'Inter');
    const prewarm = { onFontRegistered: vi.fn(async () => {}) };
    attachSdfReBakeObserver({ scene: scene as any, prewarm });
    scene.fire(new Set(['n1']));
    expect(prewarm.onFontRegistered).not.toHaveBeenCalled();
  });

  it('skips re-bake when the BitmapFont already covers all doc codepoints for the tuple', () => {
    const scene = makeScene({ textNodeIds: ['n1'] });
    registeredMock.mockReturnValue([fakeFontEntry('Roboto', 400, false)]);
    const tuple = fontTupleKey('Roboto', 400, false);
    scanMock.mockReturnValue(new Map([[tuple, new Set([0x48, 0x69])]])); // 'H', 'i'
    // Pre-install a BitmapFont whose chars dict already has H + i.
    Cache.set('Roboto-400-normal-MSDF-bitmap', {
      chars: { H: {}, i: {} },
    } as any);
    const prewarm = { onFontRegistered: vi.fn(async () => {}) };
    attachSdfReBakeObserver({ scene: scene as any, prewarm });
    scene.fire(new Set(['n1']));
    expect(prewarm.onFontRegistered).not.toHaveBeenCalled();
  });

  it('triggers re-bake for the missing tuple when a new codepoint appears in the doc', async () => {
    const scene = makeScene({ textNodeIds: ['n1'] });
    const entry = fakeFontEntry('Roboto', 400, false);
    registeredMock.mockReturnValue([entry]);
    const tuple = fontTupleKey('Roboto', 400, false);
    // Doc now uses H, i, W (W is new) — chars dict only has H + i.
    scanMock.mockReturnValue(new Map([[tuple, new Set([0x48, 0x69, 0x57])]]));
    Cache.set('Roboto-400-normal-MSDF-bitmap', {
      chars: { H: {}, i: {} },
    } as any);
    const prewarm = { onFontRegistered: vi.fn(async () => {}) };
    attachSdfReBakeObserver({ scene: scene as any, prewarm });
    scene.fire(new Set(['n1']));
    expect(prewarm.onFontRegistered).toHaveBeenCalledTimes(1);
    expect(prewarm.onFontRegistered).toHaveBeenCalledWith(entry);
  });

  it('triggers re-bake when no BitmapFont yet exists for a registered tuple (first paint after registration)', async () => {
    const scene = makeScene({ textNodeIds: ['n1'] });
    const entry = fakeFontEntry('Roboto', 400, false);
    registeredMock.mockReturnValue([entry]);
    scanMock.mockReturnValue(
      new Map([[fontTupleKey('Roboto', 400, false), new Set([0x48])]]),
    );
    // No Cache entry for this tuple yet — coversAll() returns false.
    const prewarm = { onFontRegistered: vi.fn(async () => {}) };
    attachSdfReBakeObserver({ scene: scene as any, prewarm });
    scene.fire(new Set(['n1']));
    expect(prewarm.onFontRegistered).toHaveBeenCalledTimes(1);
  });

  it('coalesces parallel firings for the same tuple via inFlight tracking', async () => {
    const scene = makeScene({ textNodeIds: ['n1'] });
    const entry = fakeFontEntry('Roboto', 400, false);
    registeredMock.mockReturnValue([entry]);
    scanMock.mockReturnValue(
      new Map([[fontTupleKey('Roboto', 400, false), new Set([0x48])]]),
    );
    let resolveWork: () => void = () => {};
    const work = new Promise<void>((r) => {
      resolveWork = r;
    });
    const prewarm = { onFontRegistered: vi.fn(async () => work) };
    attachSdfReBakeObserver({ scene: scene as any, prewarm });
    // Fire twice without awaiting — second call must NOT trigger a parallel
    // prewarm invocation.
    scene.fire(new Set(['n1']));
    scene.fire(new Set(['n1']));
    expect(prewarm.onFontRegistered).toHaveBeenCalledTimes(1);
    resolveWork();
    await work;
    // After resolution the inFlight slot clears; the NEXT firing fires again.
    scene.fire(new Set(['n1']));
    // Microtask boundary so the .finally that clears inFlight has run.
    await new Promise((r) => setTimeout(r, 0));
    scene.fire(new Set(['n1']));
    expect(prewarm.onFontRegistered).toHaveBeenCalledTimes(2);
  });

  it('skips per-tuple when the codepoint scan returns no codepoints for that tuple', () => {
    const scene = makeScene({ textNodeIds: ['n1'] });
    registeredMock.mockReturnValue([fakeFontEntry('Roboto', 400, false)]);
    // Scan returned a map but the tuple is absent (no text uses Roboto).
    scanMock.mockReturnValue(
      new Map([[fontTupleKey('Inter', 400, false), new Set([0x41])]]),
    );
    const prewarm = { onFontRegistered: vi.fn(async () => {}) };
    attachSdfReBakeObserver({ scene: scene as any, prewarm });
    scene.fire(new Set(['n1']));
    expect(prewarm.onFontRegistered).not.toHaveBeenCalled();
  });

  it('swallows prewarm rejections so a single failing tuple does not break sibling re-bakes', async () => {
    const scene = makeScene({ textNodeIds: ['n1'] });
    const a = fakeFontEntry('A', 400, false);
    const b = fakeFontEntry('B', 400, false);
    registeredMock.mockReturnValue([a, b]);
    scanMock.mockReturnValue(
      new Map([
        [fontTupleKey('A', 400, false), new Set([0x41])],
        [fontTupleKey('B', 400, false), new Set([0x42])],
      ]),
    );
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const prewarm = {
      onFontRegistered: vi.fn(async (entry: any) => {
        if (entry.family === 'A') throw new Error('boom');
      }),
    };
    attachSdfReBakeObserver({ scene: scene as any, prewarm });
    scene.fire(new Set(['n1']));
    // Both tuples fired despite A throwing.
    expect(prewarm.onFontRegistered).toHaveBeenCalledTimes(2);
    // Wait one microtask for the async rejection to be handled.
    await new Promise((r) => setTimeout(r, 0));
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
