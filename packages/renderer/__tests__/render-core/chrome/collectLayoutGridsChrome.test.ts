import { describe, it, expect } from 'vitest';
import { collectLayoutGridsChrome } from '../../../src/render-core/chrome/collectLayoutGridsChrome';
import { WorldTransformCache } from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { BaseNode, LayoutGrid } from '@repo/engine/nodes';
import type { PresenceProvider } from '../../../src/core/PresenceProvider';

/** A red, low-alpha grid color (RGBA 0-1) → packs to 0xFF000033 straight. */
const RED = { r: 1, g: 0, b: 0, a: 0.2 };
const RED_U32 = 0xff000033;

function grid(over: Partial<LayoutGrid>): LayoutGrid {
  return {
    pattern: 'columns',
    visible: true,
    color: RED,
    count: 2,
    size: 40,
    gutter: 20,
    margin: 0,
    alignment: 'min',
    ...over,
  } as LayoutGrid;
}

/** A frame node with an optional layoutGrids component. */
function makeFrame(
  id: string,
  transform: Partial<BaseNode['components']['transform']>,
  grids?: LayoutGrid[],
): BaseNode {
  const components: Record<string, unknown> = {
    transform: {
      x: 0,
      y: 0,
      width: 200,
      height: 100,
      rotation: 0,
      ...transform,
    },
    appearance: {
      opacity: 1,
      visible: true,
      locked: false,
      blendMode: 'normal',
    },
    children: { clipContent: true },
  };
  if (grids !== undefined) components.layoutGrids = { grids };
  return {
    id,
    type: 'frame',
    name: id,
    parentId: null,
    components,
  } as unknown as BaseNode;
}

function makeGraph(nodes: Record<string, BaseNode>): SceneGraphLike {
  return {
    getNode: (id: string) => nodes[id],
    getParent: () => null,
    getChildIds: () => [],
    getRootIds: () => Object.keys(nodes),
    getAllNodes: () => new Map(Object.entries(nodes)),
    getVersion: () => 1,
    getAncestors: () => [],
  } as unknown as SceneGraphLike;
}

const noPresence: PresenceProvider = {
  getLocalPresence: () => null,
  getRemotePresences: () => new Map(),
  setLocalPresence: () => {},
  subscribe: () => () => {},
} as unknown as PresenceProvider;

const baseInputs = () => ({
  presence: noPresence,
  worldTransformCache: new WorldTransformCache(),
});

describe('collectLayoutGridsChrome', () => {
  it('returns no bands when no frame carries a layout grid', () => {
    const graph = makeGraph({ a: makeFrame('a', {}) });
    expect(collectLayoutGridsChrome({ ...baseInputs(), graph })).toEqual([]);
  });

  it('emits one vertical band per column at the projected world position + color', () => {
    // columns min, count 2, size 40, gutter 20 → bands at local x 0 and 60, w 40.
    const graph = makeGraph({
      a: makeFrame('a', { x: 0, y: 0, width: 200, height: 100 }, [grid({})]),
    });
    const bands = collectLayoutGridsChrome({ ...baseInputs(), graph });
    expect(bands).toEqual([
      { x: 0, y: 0, w: 40, h: 100, color: RED_U32 },
      { x: 60, y: 0, w: 40, h: 100, color: RED_U32 },
    ]);
  });

  it('offsets bands by the frame world position', () => {
    const graph = makeGraph({
      a: makeFrame('a', { x: 5, y: 6, width: 200, height: 100 }, [grid({})]),
    });
    const bands = collectLayoutGridsChrome({ ...baseInputs(), graph });
    // Every band is shifted by the frame's world (x,y).
    expect(bands).toEqual([
      { x: 5, y: 6, w: 40, h: 100, color: RED_U32 },
      { x: 65, y: 6, w: 40, h: 100, color: RED_U32 },
    ]);
  });

  it('skips a grid whose visible flag is false', () => {
    const graph = makeGraph({
      a: makeFrame('a', {}, [grid({ visible: false })]),
    });
    expect(collectLayoutGridsChrome({ ...baseInputs(), graph })).toEqual([]);
  });

  it('emits horizontal bands for a rows grid (full width, per-row height)', () => {
    // rows min, count 2, size 30, gutter 10, margin 0 on a 200×100 frame → local y
    // 0 and 40, each h 30, spanning the full width.
    const graph = makeGraph({
      a: makeFrame('a', { x: 0, y: 0, width: 200, height: 100 }, [
        grid({ pattern: 'rows', count: 2, size: 30, gutter: 10 }),
      ]),
    });
    const bands = collectLayoutGridsChrome({ ...baseInputs(), graph });
    expect(bands).toEqual([
      { x: 0, y: 0, w: 200, h: 30, color: RED_U32 },
      { x: 0, y: 40, w: 200, h: 30, color: RED_U32 },
    ]);
  });

  it('emits one rect per cell for a grid pattern (x-cells × y-cells)', () => {
    // A 100×80 frame with a 50px square grid → 2 x-cells × 2 y-cells = 4 rects.
    const graph = makeGraph({
      a: makeFrame('a', { x: 0, y: 0, width: 100, height: 80 }, [
        grid({ pattern: 'grid', size: 50 }),
      ]),
    });
    const bands = collectLayoutGridsChrome({ ...baseInputs(), graph });
    expect(bands).toHaveLength(4);
    // Cells tile from the origin; the last row is clipped to the frame (80 → 50+30).
    expect(bands).toContainEqual({ x: 0, y: 0, w: 50, h: 50, color: RED_U32 });
    expect(bands).toContainEqual({ x: 50, y: 0, w: 50, h: 50, color: RED_U32 });
    expect(bands).toContainEqual({ x: 0, y: 50, w: 50, h: 30, color: RED_U32 });
    expect(bands).toContainEqual({
      x: 50,
      y: 50,
      w: 50,
      h: 30,
      color: RED_U32,
    });
  });

  it('walks EVERY frame-with-grids, not just one (reference-tool parity)', () => {
    const graph = makeGraph({
      a: makeFrame('a', { x: 0, y: 0, width: 200, height: 100 }, [
        grid({ count: 1, size: 40 }),
      ]),
      b: makeFrame('b', { x: 300, y: 0, width: 200, height: 100 }, [
        grid({ count: 1, size: 40 }),
      ]),
      plain: makeFrame('plain', { x: 0, y: 300 }), // no grid
    });
    const bands = collectLayoutGridsChrome({ ...baseInputs(), graph });
    // One band from each grid-bearing frame; the plain frame contributes none.
    expect(bands).toHaveLength(2);
    expect(bands.map((b) => b.x).sort((m, n) => m - n)).toEqual([0, 300]);
  });
});

describe('collectLayoutGridsChrome — source summary', () => {
  it.each([
    { name: 'no definitions', definitions: undefined },
    { name: 'empty definitions', definitions: [] },
    { name: 'hidden grid', definitions: [grid({ visible: false })] },
    {
      name: 'collapsed grid',
      definitions: [grid({ pattern: 'grid', size: 8 })],
    },
    { name: 'zero-count grid', definitions: [grid({ count: 0 })] },
    {
      name: 'zero-size grid',
      definitions: [grid({ pattern: 'grid', size: 0 })],
    },
  ])(
    'distinguishes source presence from output for $name',
    ({ name, definitions }) => {
      const graph = makeGraph({ a: makeFrame('a', { width: 0 }, definitions) });
      expect(
        collectLayoutGridsChrome(
          { ...baseInputs(), graph },
          {
            includeSourceSummary: true,
          },
        ),
      ).toEqual({
        bands: [],
        hasGeometrySensitiveSources: name === 'collapsed grid',
        // Any non-empty grid list is a source, whatever it emits.
        sourceCount: (definitions?.length ?? 0) > 0 ? 1 : 0,
      });
    },
  );

  it('keeps band order and custom grid getter reads identical to the array API', () => {
    function fixture() {
      const reads: string[] = [];
      const hidden = grid({ visible: false });
      Object.defineProperty(hidden, 'visible', {
        get() {
          reads.push('hidden.visible');
          return false;
        },
      });
      const visible = grid({ count: 2 });
      Object.defineProperties(visible, {
        visible: {
          get() {
            reads.push('visible.visible');
            return true;
          },
        },
        color: {
          get() {
            reads.push('visible.color');
            return RED;
          },
        },
      });
      const graph = makeGraph({
        a: makeFrame('a', { x: 5, y: 6 }, [hidden, visible]),
        b: makeFrame('b', { x: 300 }, [grid({ count: 1 })]),
      });
      return { inputs: { ...baseInputs(), graph }, reads };
    }
    const arrayFixture = fixture();
    const array = collectLayoutGridsChrome(arrayFixture.inputs);
    const summaryFixture = fixture();
    const summary = collectLayoutGridsChrome(summaryFixture.inputs, {
      includeSourceSummary: true,
    });
    expect(summary).toEqual({
      bands: array,
      hasGeometrySensitiveSources: true,
      sourceCount: expect.any(Number),
    });
    expect(summary.sourceCount).toBeGreaterThan(0);
    expect(summary.bands.map((band) => band.x)).toEqual([5, 65, 300]);
    expect(summaryFixture.reads).toEqual(arrayFixture.reads);
    expect(summaryFixture.reads).toEqual([
      'hidden.visible',
      'visible.visible',
      'visible.color',
    ]);
  });

  it('preserves the single visibility getter error in both APIs', () => {
    for (const includeSourceSummary of [false, true]) {
      const failure = new Error('visibility failure');
      let reads = 0;
      const definition = grid({});
      Object.defineProperty(definition, 'visible', {
        get() {
          reads += 1;
          throw failure;
        },
      });
      const inputs = {
        ...baseInputs(),
        graph: makeGraph({ a: makeFrame('a', {}, [definition]) }),
      };
      expect(() =>
        includeSourceSummary
          ? collectLayoutGridsChrome(inputs, { includeSourceSummary: true })
          : collectLayoutGridsChrome(inputs),
      ).toThrow(failure);
      expect(reads).toBe(1);
    }
  });
});

describe('collectLayoutGridsChrome — source metadata receipt parity', () => {
  function metadataFixture(
    pattern: LayoutGrid['pattern'],
    failureField?: string,
  ) {
    const receipt: string[] = [];
    const values = grid({ pattern, size: 8, count: 2 });
    const definition = grid({});
    const failure = new Error('metadata failure');
    for (const field of Object.keys(values) as (keyof LayoutGrid)[]) {
      Object.defineProperty(definition, field, {
        get() {
          receipt.push(field);
          if (field === failureField) throw failure;
          return values[field];
        },
      });
    }
    return {
      inputs: {
        ...baseInputs(),
        graph: makeGraph({ a: makeFrame('a', { width: 0 }, [definition]) }),
      },
      receipt,
      failure,
    };
  }

  it.each(['columns', 'rows', 'grid'] as const)(
    'preserves every existing %s metadata read and its order',
    (pattern) => {
      const ordinary = metadataFixture(pattern);
      const expected = collectLayoutGridsChrome(ordinary.inputs);
      const summarized = metadataFixture(pattern);
      const actual = collectLayoutGridsChrome(summarized.inputs, {
        includeSourceSummary: true,
      });
      expect(actual.bands).toEqual(expected);
      expect(actual.hasGeometrySensitiveSources).toBe(true);
      expect(summarized.receipt).toEqual(ordinary.receipt);
      if (pattern === 'grid') {
        expect(
          summarized.receipt.filter((field) => field === 'size'),
        ).toHaveLength(2);
      }
    },
  );

  it.each([
    { pattern: 'columns' as const, field: 'count' },
    { pattern: 'columns' as const, field: 'size' },
    { pattern: 'grid' as const, field: 'size' },
  ])(
    'preserves $pattern metadata errors at $field with the same receipt',
    ({ pattern, field }) => {
      const ordinary = metadataFixture(pattern, field);
      expect(() => collectLayoutGridsChrome(ordinary.inputs)).toThrow(
        ordinary.failure,
      );
      const summarized = metadataFixture(pattern, field);
      expect(() =>
        collectLayoutGridsChrome(summarized.inputs, {
          includeSourceSummary: true,
        }),
      ).toThrow(summarized.failure);
      expect(summarized.receipt).toEqual(ordinary.receipt);
    },
  );
});

describe('collectLayoutGridsChrome — source capability compatibility edges', () => {
  it('keeps stretch grids renderable when their configured fixed size is zero', () => {
    const graph = makeGraph({
      a: makeFrame('a', { width: 0 }, [
        grid({ pattern: 'columns', alignment: 'stretch', count: 1, size: 0 }),
      ]),
    });
    const summary = collectLayoutGridsChrome(
      { ...baseInputs(), graph },
      {
        includeSourceSummary: true,
      },
    );
    expect(summary.hasGeometrySensitiveSources).toBe(true);
    expect(summary.bands).toHaveLength(1);
  });

  it('preserves a cell grid error on its second existing size read', () => {
    function fixture() {
      const receipt: string[] = [];
      const definition = grid({ pattern: 'grid', size: 8 });
      let sizeReads = 0;
      const failure = new Error('second size read failure');
      Object.defineProperty(definition, 'size', {
        get() {
          receipt.push('size');
          sizeReads += 1;
          if (sizeReads === 2) throw failure;
          return 8;
        },
      });
      return {
        inputs: {
          ...baseInputs(),
          graph: makeGraph({ a: makeFrame('a', { width: 0 }, [definition]) }),
        },
        receipt,
        failure,
      };
    }
    const ordinary = fixture();
    expect(() => collectLayoutGridsChrome(ordinary.inputs)).toThrow(
      ordinary.failure,
    );
    const summarized = fixture();
    expect(() =>
      collectLayoutGridsChrome(summarized.inputs, {
        includeSourceSummary: true,
      }),
    ).toThrow(summarized.failure);
    expect(summarized.receipt).toEqual(ordinary.receipt);
    expect(summarized.receipt).toEqual(['size', 'size']);
  });
});
