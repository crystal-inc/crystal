import { describe, it, expect, vi, beforeEach } from 'vitest';

const { scanMock, isCoveredMock, hasMsdfMock } = vi.hoisted(() => ({
  scanMock: vi.fn(),
  isCoveredMock: vi.fn(),
  hasMsdfMock: vi.fn(),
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

vi.mock('../../../../src/shapes/text/harfbuzzjs/fontRegistry', () => ({
  isCodepointCovered: isCoveredMock,
}));

vi.mock('../../../../src/shapes/text/msdf', () => ({
  hasMsdfFont: hasMsdfMock,
}));

import { attachSubsetLoadObserver } from '../../../../src/shapes/text/fonts/subsetLoadObserver';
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
  hasMsdfMock.mockReset();
  scanMock.mockReturnValue(new Map());
  isCoveredMock.mockReturnValue(true);
  hasMsdfMock.mockReturnValue(false);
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

  it('skips tuples whose static MSDF already covers them (bundled Inter)', () => {
    const scene = makeScene({ textNodeIds: ['n1'] });
    scanMock.mockReturnValue(
      new Map([[fontTupleKey('Inter', 400, false), new Set([0x17c])]]),
    );
    hasMsdfMock.mockImplementation((family: string) => family === 'Inter');
    isCoveredMock.mockReturnValue(false);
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
