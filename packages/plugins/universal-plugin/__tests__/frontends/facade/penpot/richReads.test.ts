import { describe, it, expect } from 'vitest';
import { runPenpotPluginRich } from '../../../../src/frontends/facade/penpot/penpotFacade';
import type { RichReadBackend } from '../../../../src/frontends/facade/runWithFacade';
import {
  nodeId,
  type NodeId,
  type Operation,
} from '../../../../src/ir/operation';
import type { Effect, RichNodeSnapshot } from '../../../../src/ir/read';
import { linearGradient, radialGradient, solid } from '../../../../src/paint';
import { penpotConverter } from '../../../../src/convert/penpot';
import { stroke } from '../../../../src/stroke';
import { Unimplemented, Unavailable } from '../../../../src/errors';

/** The penpot fill a plugin reads for a neutral solid. */
const penpotSolid = (hex: string) =>
  penpotConverter.paintToHost(solid(hex)).value;

/** Build a neutral rich snapshot with sensible defaults for the fields a test doesn't set. */
function rich(
  partial: Omit<Partial<RichNodeSnapshot>, 'id'> & { id: string },
): RichNodeSnapshot {
  return {
    kind: 'rect',
    x: 0,
    y: 0,
    width: 10,
    height: 10,
    rotation: 0,
    name: '',
    opacity: 1,
    visible: true,
    locked: false,
    fills: [],
    strokes: [],
    cornerRadius: 0,
    effects: [],
    blendMode: 'normal',
    parentId: null,
    childrenIds: [],
    ...partial,
    id: nodeId(partial.id),
  };
}

/** A `RichReadBackend` fake seeded with a rich tree + selection + root. */
function richBackend(
  opts: {
    nodes?: RichNodeSnapshot[];
    selection?: string[];
    root?: string;
  } = {},
) {
  const nodes = opts.nodes ?? [];
  const byId = new Map<string, RichNodeSnapshot>(
    nodes.map((n) => [String(n.id), n]),
  );
  const committed: { label: string; ops: Operation[] }[] = [];
  let n = 0;
  const backend: RichReadBackend = {
    hydrate: async () => new Map(),
    selection: async (): Promise<readonly NodeId[]> =>
      (opts.selection ?? []).map(nodeId),
    commit: async (label, ops) => {
      committed.push({ label, ops });
      return [];
    },
    newId: () => nodeId(`t${++n}`),
    getNodeRich: async (id) => byId.get(String(id)) ?? null,
    findAll: async (filter) => {
      const all = [...byId.values()];
      return filter ? all.filter(filter) : all;
    },
    getSelectionRich: async () =>
      (opts.selection ?? []).flatMap((id) =>
        byId.has(id) ? [byId.get(id)!] : [],
      ),
    getPageRoot: async () => (opts.root ? (byId.get(opts.root) ?? null) : null),
  };
  return { backend, committed };
}

const dropShadow: Effect = {
  type: 'dropShadow',
  visible: true,
  color: '#00000080',
  offset: { x: 1, y: 1 },
  radius: 4,
};
const blur: Effect = { type: 'blur', visible: true, radius: 8 };

describe('penpot façade: rich reads over a stubbed rich backend', () => {
  it('maps readable-only kinds honestly and rejects kinds with no faithful Penpot type', async () => {
    const group = rich({ id: 'g', kind: 'group' });
    const line = rich({ id: 'l', kind: 'line' });
    const { backend } = richBackend({ nodes: [group, line] });

    await runPenpotPluginRich(backend, (penpot) => {
      expect(penpot.currentPage.getShapeById('g')!.type).toBe('group');
      expect(() => penpot.currentPage.getShapeById('l')!.type).toThrow(
        Unavailable,
      );
    });
  });

  it('selection[0] reads strokes, shadows (shadow-typed effects only), and children', async () => {
    const parent = rich({
      id: 'p',
      kind: 'frame',
      name: 'Board',
      strokes: [stroke({ color: '#0000ff', width: 2, align: 'inside' })],
      effects: [dropShadow, blur], // blur is NOT a shadow: must be filtered out of `shadows`
      childrenIds: [nodeId('c')],
    });
    const child = rich({ id: 'c', name: 'Child', parentId: nodeId('p') });
    const { backend } = richBackend({
      nodes: [parent, child],
      selection: ['p'],
    });

    const read = await runPenpotPluginRich(backend, (penpot) => {
      const node = penpot.selection[0]!;
      return {
        strokes: node.strokes,
        shadows: node.shadows,
        childIds: node.children.map((c) => c.id),
      };
    });

    expect(read.strokes).toEqual([
      stroke({ color: '#0000ff', width: 2, align: 'inside' }),
    ]);
    expect(read.shadows).toEqual([dropShadow]); // blur excluded
    expect(read.childIds).toEqual(['c']);
  });

  it('penpot.root and currentPage.getShapeById resolve rich shapes', async () => {
    const root = rich({ id: 'root', kind: 'frame', name: 'Page' });
    const box = rich({ id: 'b', name: 'Box', fills: [solid('#00ff00')] });
    const { backend } = richBackend({ nodes: [root, box], root: 'root' });

    const read = await runPenpotPluginRich(backend, (penpot) => ({
      rootName: penpot.root?.name,
      boxFills: penpot.currentPage.getShapeById('b')?.fills,
      miss: penpot.currentPage.getShapeById('nope'),
    }));

    expect(read.rootName).toBe('Page');
    expect(read.boxFills).toEqual([penpotSolid('#00ff00')]);
    expect(read.miss).toBeNull();
  });

  it('appending to the fills a plugin read writes them back unchanged', async () => {
    const box = rich({ id: 'b', fills: [solid('#ff0000')] });
    const { backend } = richBackend({ nodes: [box], selection: ['b'] });

    const read = await runPenpotPluginRich(backend, (penpot) => {
      const node = penpot.selection[0]!;
      node.fills = [...node.fills, { fillColor: '#0000ff', fillOpacity: 1 }];
      return node.fills;
    });

    expect(read).toEqual([penpotSolid('#ff0000'), penpotSolid('#0000ff')]);
  });

  it('retains the independent opacity of linear and radial fills when appending a fill', async () => {
    const stops = [
      { color: '#ff000080', position: 0 },
      { color: '#0000ff', position: 1 },
    ];
    const linear = linearGradient({ angle: 0, opacity: 0.25, stops });
    const radial = radialGradient({ opacity: 0, stops });
    const box = rich({ id: 'b', fills: [linear, radial] });
    const { backend, committed } = richBackend({
      nodes: [box],
      selection: ['b'],
    });

    const read = await runPenpotPluginRich(backend, (penpot) => {
      const node = penpot.selection[0]!;
      const fills = node.fills;
      node.fills = [...fills, { fillColor: '#ffffff', fillOpacity: 1 }];
      return fills;
    });

    expect(read.map((fill) => fill.fillOpacity)).toEqual([0.25, 0]);
    expect(committed[0]?.ops).toEqual([
      {
        kind: 'set-fills',
        ref: box.id,
        value: [expect.objectContaining(linear), radial, solid('#ffffff')],
      },
    ]);
  });

  it.each([
    [
      'a sheared linear gradient',
      linearGradient({
        angle: 0,
        stops: [{ color: '#ff0000', position: 0 }],
        transform: [1, 0.5, 0, 0, 1, 0],
      }),
    ],
    [
      'an off-centre radial gradient',
      radialGradient({
        center: { x: 0.2, y: 0.3 },
        stops: [{ color: '#ff0000', position: 0 }],
      }),
    ],
  ])('refuses to read %s it would write back changed', async (_, paint) => {
    const box = rich({ id: 'b', fills: [paint] });
    const { backend } = richBackend({ nodes: [box], selection: ['b'] });

    await runPenpotPluginRich(backend, (penpot) => {
      expect(() => penpot.selection[0]!.fills).toThrow(Unavailable);
    });
  });

  it('rich fills and borderRadius read back staged writes within the same action', async () => {
    const box = rich({ id: 'b', fills: [solid('#ff0000')], cornerRadius: 2 });
    const { backend } = richBackend({ nodes: [box], selection: ['b'] });

    const read = await runPenpotPluginRich(backend, (penpot) => {
      const node = penpot.selection[0]!;
      node.fills = [{ fillColor: '#00ff00', fillOpacity: 1 }];
      node.borderRadius = 9;
      return { fills: node.fills, borderRadius: node.borderRadius };
    });

    expect(read).toEqual({ fills: [penpotSolid('#00ff00')], borderRadius: 9 });
  });

  it('variantProps reads back staged setVariantProperty writes', async () => {
    const instance = rich({ id: 'i', variantProperties: { Size: 'S' } });
    const { backend } = richBackend({ nodes: [instance], selection: ['i'] });

    const read = await runPenpotPluginRich(backend, (penpot) => {
      const node = penpot.selection[0]!;
      node.setVariantProperty('Size', 'L');
      return node.variantProps;
    });

    expect(read).toEqual({ Size: 'L' });
  });

  it('currentPage.findShapes filters by name and by type', async () => {
    const nodes = [
      rich({ id: 'r', kind: 'rect', name: 'Hero' }),
      rich({ id: 'e', kind: 'ellipse', name: 'Dot' }),
      rich({ id: 'f', kind: 'frame', name: 'Hero' }),
    ];
    const { backend } = richBackend({ nodes });

    const read = await runPenpotPluginRich(backend, (penpot) => ({
      all: penpot.currentPage
        .findShapes()
        .map((s) => s.id)
        .sort(),
      byName: penpot.currentPage
        .findShapes({ name: 'Hero' })
        .map((s) => s.id)
        .sort(),
      byType: penpot.currentPage
        .findShapes({ type: 'ellipse' })
        .map((s) => s.id),
    }));

    expect(read.all).toEqual(['e', 'f', 'r']);
    expect(read.byName).toEqual(['f', 'r']);
    expect(read.byType).toEqual(['e']);
  });

  it('an unknown getter still throws Unimplemented (never-silent)', async () => {
    const box = rich({ id: 'b', name: 'B' });
    const { backend } = richBackend({ nodes: [box], selection: ['b'] });

    await expect(
      runPenpotPluginRich(
        backend,
        (penpot) => (penpot.selection[0]! as unknown as { blur: unknown }).blur,
      ),
    ).rejects.toBeInstanceOf(Unimplemented);
  });
});
