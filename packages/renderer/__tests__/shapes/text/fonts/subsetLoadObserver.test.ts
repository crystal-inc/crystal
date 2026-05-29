import { describe, it, expect, vi, beforeEach } from 'vitest';

const { scanMock, isCoveredMock, isBundledMock } = vi.hoisted(() => ({
  scanMock: vi.fn(),
  isCoveredMock: vi.fn(),
  isBundledMock: vi.fn(),
}));

vi.mock('@repo/engine/nodes', async () => {
  const actual = await vi.importActual<typeof import('@repo/engine/nodes')>('@repo/engine/nodes');
  return {
    ...actual,
    scanDocCodepoints: scanMock,
  };
});

vi.mock('../../../../src/shapes/text/harfbuzzjs/fontRegistry', () => ({
  isCodepointCovered: isCoveredMock,
  isBundledFont: isBundledMock,
}));

import { attachSubsetLoadObserver } from '../../../../src/shapes/text/fonts/subsetLoadObserver';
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
      components: { text: { doc: {} }, transform: {}, appearance: {} },
    });
  }
  for (const id of opts.nonTextNodeIds ?? []) {
    nodes.set(id, {
      id,
      type: 'rect',
      components: { transform: {}, appearance: {} },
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

beforeEach(() => {
  scanMock.mockReset();
  isCoveredMock.mockReset();
  isBundledMock.mockReset();
  scanMock.mockReturnValue(new Map());
  isCoveredMock.mockReturnValue(true);
  isBundledMock.mockReturnValue(false);
});

describe('attachSubsetLoadObserver', () => {
  it('runs an immediate probe at attach time (does not wait for first mutation)', () => {
    const scene = makeScene({ textNodeIds: ['n1'] });
    const cps = new Set([0x17c]); // 'ż'
    scanMock.mockReturnValue(new Map([[fontTupleKey('Roboto', 400, false), cps]]));
    isCoveredMock.mockReturnValue(false);
    const loader = { ensureSubsetForCodepoint: vi.fn(async () => {}) };
    attachSubsetLoadObserver({ scene: scene as any, loader });
    expect(loader.ensureSubsetForCodepoint).toHaveBeenCalledWith('Roboto', 400, false, 0x17c);
  });

  it('skips BUNDLED full-coverage fonts entirely — no remote subset fetch for Inter', () => {
    // Inter is bundled (whole TTF local). Even an uncovered-by-range
    // latin-ext codepoint (ż) must NOT trigger a fontsource fetch — the
    // bundled binary + re-bake observer handle it. This is what kills the
    // multi-second full-subset-bake stall on typing.
    const scene = makeScene({ textNodeIds: ['n1'] });
    scanMock.mockReturnValue(
      new Map([[fontTupleKey('Inter', 400, false), new Set([0x17c])]]),
    );
    isCoveredMock.mockReturnValue(false); // range metadata: "uncovered"…
    isBundledMock.mockImplementation((family: string) => family === 'Inter'); // …but bundled
    const loader = { ensureSubsetForCodepoint: vi.fn(async () => {}) };
    attachSubsetLoadObserver({ scene: scene as any, loader });
    expect(loader.ensureSubsetForCodepoint).not.toHaveBeenCalled();
  });

  it('still fetches subsets for non-bundled fonts (Roboto) even when Inter is bundled', () => {
    const scene = makeScene({ textNodeIds: ['n1'] });
    scanMock.mockReturnValue(
      new Map([[fontTupleKey('Roboto', 400, false), new Set([0x17c])]]),
    );
    isCoveredMock.mockReturnValue(false);
    isBundledMock.mockImplementation((family: string) => family === 'Inter');
    const loader = { ensureSubsetForCodepoint: vi.fn(async () => {}) };
    attachSubsetLoadObserver({ scene: scene as any, loader });
    expect(loader.ensureSubsetForCodepoint).toHaveBeenCalledWith('Roboto', 400, false, 0x17c);
  });

  it('skips covered codepoints (already in a registered subset)', () => {
    const scene = makeScene({ textNodeIds: ['n1'] });
    scanMock.mockReturnValue(
      new Map([[fontTupleKey('Roboto', 400, false), new Set([0x41])]]),
    );
    isCoveredMock.mockReturnValue(true);
    const loader = { ensureSubsetForCodepoint: vi.fn(async () => {}) };
    attachSubsetLoadObserver({ scene: scene as any, loader });
    expect(loader.ensureSubsetForCodepoint).not.toHaveBeenCalled();
  });

  it('dedups: same (tuple, codepoint) only triggers one ensureSubsetForCodepoint call across fires', () => {
    const scene = makeScene({ textNodeIds: ['n1'] });
    scanMock.mockReturnValue(
      new Map([[fontTupleKey('Roboto', 400, false), new Set([0x17c])]]),
    );
    isCoveredMock.mockReturnValue(false);
    const loader = { ensureSubsetForCodepoint: vi.fn(async () => {}) };
    attachSubsetLoadObserver({ scene: scene as any, loader });
    // attach probe = call 1
    scene.fire(new Set(['n1']));
    scene.fire(new Set(['n1']));
    expect(loader.ensureSubsetForCodepoint).toHaveBeenCalledTimes(1);
  });

  it('skips when a batch touches NO text node (no rescan, no fetch)', () => {
    const scene = makeScene({ textNodeIds: [], nonTextNodeIds: ['r1'] });
    const loader = { ensureSubsetForCodepoint: vi.fn(async () => {}) };
    attachSubsetLoadObserver({ scene: scene as any, loader });
    scanMock.mockClear();
    scene.fire(new Set(['r1']));
    expect(scanMock).not.toHaveBeenCalled();
    expect(loader.ensureSubsetForCodepoint).not.toHaveBeenCalled();
  });

  it('returns an unsubscribe fn that detaches from subscribeAll', () => {
    const scene = makeScene({ textNodeIds: ['n1'] });
    const loader = { ensureSubsetForCodepoint: vi.fn(async () => {}) };
    const off = attachSubsetLoadObserver({ scene: scene as any, loader });
    off();
    loader.ensureSubsetForCodepoint.mockClear();
    scene.fire(new Set(['n1']));
    expect(loader.ensureSubsetForCodepoint).not.toHaveBeenCalled();
  });

  it('swallows ensureSubsetForCodepoint rejections so a single failing fetch does not break sibling fetches', async () => {
    const scene = makeScene({ textNodeIds: ['n1'] });
    scanMock.mockReturnValue(
      new Map([[fontTupleKey('Roboto', 400, false), new Set([0x17c, 0x0410])]]),
    );
    isCoveredMock.mockReturnValue(false);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const loader = {
      ensureSubsetForCodepoint: vi.fn(async (_f, _w, _i, cp) => {
        if (cp === 0x17c) throw new Error('boom');
      }),
    };
    attachSubsetLoadObserver({ scene: scene as any, loader });
    expect(loader.ensureSubsetForCodepoint).toHaveBeenCalledTimes(2);
    await new Promise((r) => setTimeout(r, 0));
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
