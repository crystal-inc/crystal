import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Cache } from 'pixi.js';

// Mocks for the registry + scan modules so we can simulate registered fonts +
// doc codepoints without standing up a real SDF font.
const { registeredMock, scanMock } = vi.hoisted(() => ({
  registeredMock: vi.fn(() => [] as any[]),
  scanMock: vi.fn(() => new Map<string, Set<number>>()),
}));

vi.mock('../../../../src/shapes/text/harfbuzzjs/fontRegistry', () => ({
  getAllRegistered: registeredMock,
  // `resolveRenderFonts` (wired into the observer) re-attributes uncovered
  // codepoints to a fallback font. These tests exercise reBake GATING, not
  // fallback redistribution — reporting every codepoint as covered makes the
  // redistribution a no-op, so each codepoint stays under its marked tuple and
  // the gating assertions are unchanged. (Fallback redistribution itself is
  // covered by resolveRenderFonts.test.ts.) `isCodepointCoveredByCmap` is the
  // cmap-truth predicate resolveRenderFonts now defaults to; stub it to the
  // same always-covered behaviour.
  isCodepointCovered: () => true,
  isCodepointCoveredByCmap: () => true,
  getRegistered: () => undefined,
}));

vi.mock('@repo/engine/nodes', async () => {
  const actual = await vi.importActual<typeof import('@repo/engine/nodes')>('@repo/engine/nodes');
  return {
    ...actual,
    scanDocCodepoints: scanMock,
  };
});

import { attachSdfReBakeObserver } from '../../../../src/shapes/text/sdf/sdfReBakeObserver';
import { fontTupleKey } from '@repo/engine/nodes';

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
  // Clear PixiJS cache between tests so a prior installed BitmapFont
  // doesn't leak into the next case's coverage check.
  Cache.reset();
  registeredMock.mockReturnValue([]);
  scanMock.mockReturnValue(new Map());
});

// Helper: build a prewarm stub with BOTH paths mocked. Tests opt in to one
// or the other via mockReturnValue / mockImplementation per case.
function makePrewarmStub() {
  return {
    onFontRegistered: vi.fn(async (_entry: any) => {}),
    // Default: append SUCCEEDS — tests that want the fallback case opt in
    // by mocking this to return false. Signature now takes (entry, font,
    // newCodepoints) — the observer computes the new-cp set and passes it
    // through.
    tryAppendNewCodepoints: vi.fn(async (_entry: any, _font: any, _newCps: ReadonlySet<number>) => true),
  };
}

describe('attachSdfReBakeObserver', () => {
  it('returns an unsubscribe fn that detaches from subscribeAll', () => {
    const scene = makeScene({ textNodeIds: ['n1'] });
    const prewarm = makePrewarmStub();
    const off = attachSdfReBakeObserver({ scene: scene as any, prewarm });
    off();
    // After unsubscribe, firing dirty ids must NOT invoke prewarm.
    scene.fire(new Set(['n1']));
    expect(prewarm.onFontRegistered).not.toHaveBeenCalled();
    expect(prewarm.tryAppendNewCodepoints).not.toHaveBeenCalled();
  });

  it('skips when no dirty id corresponds to a text node', () => {
    const scene = makeScene({ textNodeIds: [], nonTextNodeIds: ['r1'] });
    registeredMock.mockReturnValue([fakeFontEntry('Roboto', 400, false)]);
    const prewarm = makePrewarmStub();
    attachSdfReBakeObserver({ scene: scene as any, prewarm });
    // The attach-time probe scans once unconditionally; clear so the
    // assertions below measure ONLY the fire's effect.
    scanMock.mockClear();
    prewarm.onFontRegistered.mockClear();
    prewarm.tryAppendNewCodepoints.mockClear();
    scene.fire(new Set(['r1']));
    expect(prewarm.onFontRegistered).not.toHaveBeenCalled();
    expect(prewarm.tryAppendNewCodepoints).not.toHaveBeenCalled();
    // No scan triggered by a mutation that doesn't touch a text node.
    expect(scanMock).not.toHaveBeenCalled();
  });

  it('runs an initial bake pass at attach — covers a pre-populated doc with no subsequent mutation (BUG D)', async () => {
    // Page reload / undo-to-state: the doc already contains text needing a
    // fallback-subset bake, but nothing mutates the scene afterward to drive
    // subscribeAll. The attach-time pass must bake it anyway. (This is what
    // gets boot-registered Inter to bake a Lobster node's Greek → Inter.)
    const scene = makeScene({ textNodeIds: ['n1'] });
    const entry = fakeFontEntry('Inter', 400, false);
    registeredMock.mockReturnValue([entry]);
    const tuple = fontTupleKey('Inter', 400, false);
    scanMock.mockReturnValue(new Map([[tuple, new Set([0x39e])]])); // Greek Ξ
    const existingFont = { chars: { H: {} } }; // atlas lacks Ξ
    Cache.set('Inter-400-normal-MSDF-bitmap', existingFont as any);
    const prewarm = makePrewarmStub();
    // No scene.fire — the attach pass alone must trigger the append.
    attachSdfReBakeObserver({ scene: scene as any, prewarm });
    await new Promise((r) => setTimeout(r, 0));
    expect(prewarm.tryAppendNewCodepoints).toHaveBeenCalledTimes(1);
    expect([...prewarm.tryAppendNewCodepoints.mock.calls[0]![2]]).toEqual([0x39e]);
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
    const prewarm = makePrewarmStub();
    attachSdfReBakeObserver({ scene: scene as any, prewarm });
    scene.fire(new Set(['n1']));
    expect(prewarm.onFontRegistered).not.toHaveBeenCalled();
    expect(prewarm.tryAppendNewCodepoints).not.toHaveBeenCalled();
  });

  it('a codepoint the bake cannot cover is attempted ONCE, not on every mutation (no-glyph retry loop)', async () => {
    // THE USER-REPORTED SPIKE LOOP: a doc containing a character the font has
    // NO GLYPH for. The bake attempt completes but `font.chars` never gains
    // the codepoint, so the naive diff (docCps − chars) re-queued a futile
    // worker bake on EVERY scene mutation — recurring 60–100 ms render spikes
    // on a tiny one-text workspace. The observer must negative-cache the
    // attempted-and-not-gained codepoints per BitmapFont instance and skip
    // them until the font is REPLACED (a fresh instance legitimately retries).
    const scene = makeScene({ textNodeIds: ['n1'] });
    const entry = fakeFontEntry('Inter', 400, false);
    registeredMock.mockReturnValue([entry]);
    const tuple = fontTupleKey('Inter', 400, false);
    scanMock.mockReturnValue(new Map([[tuple, new Set([0x2603])]])); // ☃ — no glyph
    const existingFont = { chars: { H: {} } }; // append will NOT add ☃
    Cache.set('Inter-400-normal-MSDF-bitmap', existingFont as any);
    const prewarm = makePrewarmStub(); // append resolves true but chars unchanged
    attachSdfReBakeObserver({ scene: scene as any, prewarm });
    await new Promise((r) => setTimeout(r, 0));
    expect(prewarm.tryAppendNewCodepoints).toHaveBeenCalledTimes(1);

    // Two more mutations: the unbakeable ☃ must NOT re-queue the worker.
    scene.fire(new Set(['n1']));
    await new Promise((r) => setTimeout(r, 0));
    scene.fire(new Set(['n1']));
    await new Promise((r) => setTimeout(r, 0));
    expect(prewarm.tryAppendNewCodepoints).toHaveBeenCalledTimes(1);
    expect(prewarm.onFontRegistered).not.toHaveBeenCalled();

    // A REPLACED BitmapFont (full re-bake / new subset merge) resets the
    // negative cache — one fresh attempt is legitimate.
    Cache.set('Inter-400-normal-MSDF-bitmap', { chars: { H: {} } } as any);
    scene.fire(new Set(['n1']));
    await new Promise((r) => setTimeout(r, 0));
    expect(prewarm.tryAppendNewCodepoints).toHaveBeenCalledTimes(2);
  });

  it('uses incremental append when font exists and a new codepoint appears', async () => {
    const scene = makeScene({ textNodeIds: ['n1'] });
    const entry = fakeFontEntry('Roboto', 400, false);
    registeredMock.mockReturnValue([entry]);
    const tuple = fontTupleKey('Roboto', 400, false);
    // Doc now uses H, i, W (W is new) — chars dict only has H + i.
    scanMock.mockReturnValue(new Map([[tuple, new Set([0x48, 0x69, 0x57])]]));
    const existingFont = { chars: { H: {}, i: {} } };
    Cache.set('Roboto-400-normal-MSDF-bitmap', existingFont as any);
    const prewarm = makePrewarmStub();
    attachSdfReBakeObserver({ scene: scene as any, prewarm });
    scene.fire(new Set(['n1']));
    await new Promise((r) => setTimeout(r, 0));
    // Fast path: incremental append fired once with ONLY the new codepoint
    // ('W' / 0x57) — not the full doc set. This is the Bug C fix in action:
    // typing one new char triggers a 1-codepoint bake, not a full cmap bake.
    expect(prewarm.tryAppendNewCodepoints).toHaveBeenCalledTimes(1);
    const call = prewarm.tryAppendNewCodepoints.mock.calls[0]!;
    expect(call[0]).toBe(entry);
    expect(call[1]).toBe(existingFont);
    expect(call[2]).toBeInstanceOf(Set);
    expect([...call[2]]).toEqual([0x57]);
    expect(prewarm.onFontRegistered).not.toHaveBeenCalled();
  });

  it('passes ONLY the new codepoints (not full doc cps) — Bug C regression', async () => {
    // Bug C: the observer used to call tryAppendNewCodepoints WITHOUT
    // computing the diff, so the prewarm fell back to the eager extractor
    // which returned the full cmap (~2800 codepoints for Inter). Typing one
    // Polish char triggered a 2762-glyph bake. Now the observer computes
    // the exact diff and passes it through.
    const scene = makeScene({ textNodeIds: ['n1'] });
    const entry = fakeFontEntry('Inter', 400, false);
    registeredMock.mockReturnValue([entry]);
    const tuple = fontTupleKey('Inter', 400, false);
    // Doc has many existing covered chars (Basic Latin) plus one new
    // Polish char (ą = 0x105). The observer should pass ONLY {0x105}.
    const docCps = new Set<number>([0x61, 0x62, 0x63, 0x64, 0x105]);
    scanMock.mockReturnValue(new Map([[tuple, docCps]]));
    const existingFont = { chars: { a: {}, b: {}, c: {}, d: {} } };
    Cache.set('Inter-400-normal-MSDF-bitmap', existingFont as any);
    const prewarm = makePrewarmStub();
    attachSdfReBakeObserver({ scene: scene as any, prewarm });
    scene.fire(new Set(['n1']));
    await new Promise((r) => setTimeout(r, 0));
    expect(prewarm.tryAppendNewCodepoints).toHaveBeenCalledTimes(1);
    const passedNewCps = prewarm.tryAppendNewCodepoints.mock.calls[0]![2];
    // Exactly one codepoint — the one not yet in font.chars.
    expect(passedNewCps.size).toBe(1);
    expect(passedNewCps.has(0x105)).toBe(true);
  });

  it('falls back to full rebake when incremental append returns false (atlas overflow)', async () => {
    const scene = makeScene({ textNodeIds: ['n1'] });
    const entry = fakeFontEntry('Roboto', 400, false);
    registeredMock.mockReturnValue([entry]);
    scanMock.mockReturnValue(
      new Map([[fontTupleKey('Roboto', 400, false), new Set([0x48, 0x57])]]),
    );
    Cache.set('Roboto-400-normal-MSDF-bitmap', { chars: { H: {} } } as any);
    const prewarm = makePrewarmStub();
    // Append fails — caller should fall through to full re-bake.
    prewarm.tryAppendNewCodepoints.mockResolvedValueOnce(false);
    attachSdfReBakeObserver({ scene: scene as any, prewarm });
    scene.fire(new Set(['n1']));
    // Wait for the .then chain to run.
    await new Promise((r) => setTimeout(r, 0));
    expect(prewarm.tryAppendNewCodepoints).toHaveBeenCalledTimes(1);
    expect(prewarm.onFontRegistered).toHaveBeenCalledTimes(1);
    expect(prewarm.onFontRegistered).toHaveBeenCalledWith(entry);
  });

  it('triggers full re-bake when no BitmapFont yet exists for a registered tuple (first paint after registration)', async () => {
    const scene = makeScene({ textNodeIds: ['n1'] });
    const entry = fakeFontEntry('Roboto', 400, false);
    registeredMock.mockReturnValue([entry]);
    scanMock.mockReturnValue(
      new Map([[fontTupleKey('Roboto', 400, false), new Set([0x48])]]),
    );
    // No Cache entry for this tuple yet — coversAll() returns false AND
    // there's no font to append into, so the observer skips
    // tryAppendNewCodepoints and goes straight to a full rebake.
    const prewarm = makePrewarmStub();
    attachSdfReBakeObserver({ scene: scene as any, prewarm });
    scene.fire(new Set(['n1']));
    expect(prewarm.tryAppendNewCodepoints).not.toHaveBeenCalled();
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
    const prewarm = makePrewarmStub();
    prewarm.onFontRegistered.mockImplementation(async () => work);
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

  it('prefers the canonical (subsetTag === undefined) entry as tuple representative', () => {
    // Issue 7 regression: when multiple registered entries share the same
    // (family, weight, italic), the rebake observer must pick the
    // canonical entry as the representative regardless of enumeration
    // order in getAllRegistered(). Without the canonical-first sort, the
    // FIRST entry won — which is whatever the registry's iterator yielded
    // first, often a non-canonical subset for fonts registered subset-
    // first.
    const scene = makeScene({ textNodeIds: ['n1'] });
    const canonical = fakeFontEntry('Roboto', 400, false);
    const subset: typeof canonical = { ...fakeFontEntry('Roboto', 400, false), subsetTag: 'cyrillic' };
    // Order with subset FIRST — the previous code picked it as
    // representative. The canonical-first sort flips this regardless of
    // input order.
    registeredMock.mockReturnValue([subset, canonical]);
    scanMock.mockReturnValue(
      new Map([[fontTupleKey('Roboto', 400, false), new Set([0x41])]]),
    );
    const prewarm = makePrewarmStub();
    attachSdfReBakeObserver({ scene: scene as any, prewarm });
    scene.fire(new Set(['n1']));
    // No font in PixiJS Cache for this tuple → goes through onFontRegistered.
    // Assert the entry passed IS the canonical one.
    expect(prewarm.onFontRegistered).toHaveBeenCalledTimes(1);
    expect(prewarm.onFontRegistered.mock.calls[0]?.[0]).toBe(canonical);
  });

  it('skips per-tuple when the codepoint scan returns no codepoints for that tuple', () => {
    const scene = makeScene({ textNodeIds: ['n1'] });
    registeredMock.mockReturnValue([fakeFontEntry('Roboto', 400, false)]);
    // Scan returned a map but the tuple is absent (no text uses Roboto).
    scanMock.mockReturnValue(
      new Map([[fontTupleKey('Inter', 400, false), new Set([0x41])]]),
    );
    const prewarm = makePrewarmStub();
    attachSdfReBakeObserver({ scene: scene as any, prewarm });
    scene.fire(new Set(['n1']));
    expect(prewarm.onFontRegistered).not.toHaveBeenCalled();
    expect(prewarm.tryAppendNewCodepoints).not.toHaveBeenCalled();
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
    const prewarm = makePrewarmStub();
    prewarm.onFontRegistered.mockImplementation(async (entry: any) => {
      if (entry.family === 'A') throw new Error('boom');
    });
    // No font in cache → both tuples go through onFontRegistered.
    attachSdfReBakeObserver({ scene: scene as any, prewarm });
    scene.fire(new Set(['n1']));
    expect(prewarm.onFontRegistered).toHaveBeenCalledTimes(2);
    // Wait one microtask for the async rejection to be handled.
    await new Promise((r) => setTimeout(r, 0));
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
