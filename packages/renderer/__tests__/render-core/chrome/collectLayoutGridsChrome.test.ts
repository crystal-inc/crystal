import { describe, it, expect } from 'vitest';
import { collectLayoutGridsChrome } from '../../../src/render-core/chrome/collectLayoutGridsChrome';
import { WorldTransformCache } from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { BaseNode, LayoutGrid } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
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
  it('draws a stored grid that was saved without a colour', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode(
      makeFrame('frame', {}, [
        grid({ count: 1, color: undefined }),
        grid({ count: 1, pattern: undefined }),
      ]),
    );

    expect(collectLayoutGridsChrome({ ...baseInputs(), graph })).toEqual([
      { x: 0, y: 0, w: 40, h: 100, color: 0xff00001a },
    ]);
  });

  it('draws columns, rows and clipped cells from every visible grid in scene order', () => {
    const graph = makeGraph({
      origin: makeFrame('origin', {}, [grid({})]),
      translated: makeFrame('translated', { x: 305, y: 6 }, [grid({})]),
      rows: makeFrame('rows', { x: 600 }, [
        grid({ pattern: 'rows', count: 2, size: 30, gutter: 10 }),
      ]),
      cells: makeFrame('cells', { x: 900, width: 100, height: 80 }, [
        grid({ pattern: 'grid', size: 50 }),
      ]),
      plain: makeFrame('plain', { y: 200 }),
      hidden: makeFrame('hidden', { y: 400 }, [grid({ visible: false })]),
    });

    expect(collectLayoutGridsChrome({ ...baseInputs(), graph })).toEqual([
      { x: 0, y: 0, w: 40, h: 100, color: RED_U32 },
      { x: 60, y: 0, w: 40, h: 100, color: RED_U32 },
      { x: 305, y: 6, w: 40, h: 100, color: RED_U32 },
      { x: 365, y: 6, w: 40, h: 100, color: RED_U32 },
      { x: 600, y: 0, w: 200, h: 30, color: RED_U32 },
      { x: 600, y: 40, w: 200, h: 30, color: RED_U32 },
      { x: 900, y: 0, w: 50, h: 50, color: RED_U32 },
      { x: 900, y: 50, w: 50, h: 30, color: RED_U32 },
      { x: 950, y: 0, w: 50, h: 50, color: RED_U32 },
      { x: 950, y: 50, w: 50, h: 30, color: RED_U32 },
    ]);
  });
});

describe('collectLayoutGridsChrome: more cells than a chrome buffer carries', () => {
  const collect = (nodes: BaseNode[]) =>
    collectLayoutGridsChrome({
      ...baseInputs(),
      graph: makeGraph(Object.fromEntries(nodes.map((n) => [n.id, n]))),
    });
  const cells = grid({ pattern: 'grid', size: 8, color: { ...RED, a: 0.1 } });
  const whole = (x: number, y: number, w: number, h: number) => ({
    x,
    y,
    w,
    h,
    color: 0xff00001a,
  });
  const screens = (count: number) =>
    Array.from({ length: count }, (_, i) =>
      makeFrame(`s${i}`, { x: i * 500, width: 390, height: 844 }, [cells]),
    );

  it('is a rect a cell while the page fits', () => {
    const cellsOfOne = 49 * 106;
    const bands = collect(screens(12));
    expect(bands).toHaveLength(12 * cellsOfOne);
    expect(bands[0]).toEqual(whole(0, 0, 8, 8));
    expect(bands.at(-1)).toEqual(whole(11 * 500 + 384, 840, 6, 4));
  });

  it('is a rect a frame once the page together has too many', () => {
    expect(collect(screens(13))).toEqual(
      Array.from({ length: 13 }, (_, i) => whole(i * 500, 0, 390, 844)),
    );
  });

  it.each([
    [1440, 3000],
    [1_000_000, 1_000_000],
  ])('is one rect for one frame of %s × %s', (width, height) => {
    const frame = makeFrame('page', { x: 40, y: 7, width, height }, [cells]);
    expect(collect([frame])).toEqual([whole(40, 7, width, height)]);
  });

  it('keeps the columns of the page and the order of its grids', () => {
    const columns = grid({});
    const frame = makeFrame('page', { width: 1440, height: 3000 }, [
      columns,
      cells,
      columns,
    ]);
    const bands = collect([
      makeFrame('page', { width: 1440, height: 3000 }, [columns]),
    ]);
    expect(bands.length).toBeGreaterThan(0);
    expect(collect([frame])).toEqual([
      ...bands,
      whole(0, 0, 1440, 3000),
      ...bands,
    ]);
  });
});

describe('collectLayoutGridsChrome: source summary', () => {
  it('counts source definitions separately from grid geometry on a collapsed frame', () => {
    const nodes = { a: makeFrame('a', { width: 0 }) };
    let version = 1;
    const graph = { ...makeGraph(nodes), getVersion: () => version };
    const input = { ...baseInputs(), graph };

    expect(collectLayoutGridsChrome(input)).toEqual([]);
    const cases: {
      name: string;
      definitions?: LayoutGrid[];
      sourceCount: number;
      geometrySensitive: boolean;
    }[] = [
      { name: 'no definitions', sourceCount: 0, geometrySensitive: false },
      {
        name: 'empty definitions',
        definitions: [],
        sourceCount: 0,
        geometrySensitive: false,
      },
      {
        name: 'hidden grid',
        definitions: [grid({ visible: false })],
        sourceCount: 1,
        geometrySensitive: false,
      },
      {
        name: 'collapsed grid',
        definitions: [grid({ pattern: 'grid', size: 8 })],
        sourceCount: 1,
        geometrySensitive: true,
      },
      {
        name: 'zero-count grid',
        definitions: [grid({ count: 0 })],
        sourceCount: 1,
        geometrySensitive: false,
      },
      {
        name: 'zero-size grid',
        definitions: [grid({ pattern: 'grid', size: 0 })],
        sourceCount: 1,
        geometrySensitive: false,
      },
    ];
    for (const { name, definitions, sourceCount, geometrySensitive } of cases) {
      nodes.a = makeFrame('a', { width: 0 }, definitions);
      version += 1;
      expect(
        collectLayoutGridsChrome(input, { includeSourceSummary: true }),
        name,
      ).toEqual({
        bands: [],
        hasGeometrySensitiveSources: geometrySensitive,
        sourceCount,
      });
    }
  });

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

describe('collectLayoutGridsChrome: source metadata receipt parity', () => {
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

describe('collectLayoutGridsChrome: source capability compatibility edges', () => {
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
