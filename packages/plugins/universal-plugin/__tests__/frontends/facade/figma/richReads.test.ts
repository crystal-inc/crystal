import { describe, it, expect } from 'vitest';
import { runFigmaPluginRich } from '../../../../src/frontends/facade/figma/figmaFacade';
import type { RichReadBackend } from '../../../../src/frontends/facade/runWithFacade';
import {
  nodeId,
  type NodeId,
  type Operation,
} from '../../../../src/ir/operation';
import type { Effect, RichNodeSnapshot } from '../../../../src/ir/read';
import { solid } from '../../../../src/paint';
import { figmaConverter } from '../../../../src/convert/figma';
import { stroke } from '../../../../src/stroke';
import { Unimplemented, Unavailable } from '../../../../src/errors';

/** The figma paint a plugin reads for a neutral solid. */
const figmaSolid = (hex: string) =>
  figmaConverter.paintToHost(solid(hex)).value;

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

const shadow: Effect = {
  type: 'dropShadow',
  visible: true,
  color: '#00000080',
  offset: { x: 1, y: 1 },
  radius: 4,
};

describe('figma façade: rich reads over a stubbed rich backend', () => {
  it('maps readable-only kinds honestly and rejects kinds with no faithful Figma type', async () => {
    const group = rich({ id: 'g', kind: 'group' });
    const image = rich({ id: 'i', kind: 'image' });
    const { backend } = richBackend({ nodes: [group, image] });

    await runFigmaPluginRich(backend, (figma) => {
      expect(figma.getNodeById('g')!.type).toBe('GROUP');
      expect(() => figma.getNodeById('i')!.type).toThrow(Unavailable);
    });
  });

  it('selection[0] reads REAL strokes / effects / children off the rich snapshot', async () => {
    const parent = rich({
      id: 'p',
      kind: 'frame',
      name: 'Frame',
      fills: [solid('#ff0000')],
      strokes: [stroke({ color: '#0000ff', width: 2, align: 'inside' })],
      effects: [shadow],
      childrenIds: [nodeId('c')],
    });
    const child = rich({ id: 'c', name: 'Child', parentId: nodeId('p') });
    const { backend } = richBackend({
      nodes: [parent, child],
      selection: ['p'],
    });

    const read = await runFigmaPluginRich(backend, (figma) => {
      const node = figma.currentPage.selection[0]!;
      return {
        fills: node.fills,
        strokes: node.strokes,
        effects: node.effects,
        childIds: node.children.map((c) => c.id),
      };
    });

    expect(read.fills).toEqual([figmaSolid('#ff0000')]);
    expect(read.strokes).toEqual([
      stroke({ color: '#0000ff', width: 2, align: 'inside' }),
    ]);
    expect(read.effects).toEqual([shadow]);
    expect(read.childIds).toEqual(['c']);
  });

  it('getNodeById returns a rich node (real values); a missing id is null', async () => {
    const box = rich({
      id: 'b',
      name: 'Box',
      fills: [solid('#00ff00')],
      childrenIds: [],
    });
    const { backend } = richBackend({ nodes: [box] });

    const read = await runFigmaPluginRich(backend, (figma) => ({
      hit: figma.getNodeById('b')?.fills,
      type: figma.getNodeById('b')?.type,
      miss: figma.getNodeById('nope'),
    }));

    expect(read.hit).toEqual([figmaSolid('#00ff00')]);
    expect(read.type).toBe('RECTANGLE');
    expect(read.miss).toBeNull();
  });

  it('rich fills and cornerRadius read back staged writes within the same action', async () => {
    const box = rich({ id: 'b', fills: [solid('#ff0000')], cornerRadius: 2 });
    const { backend } = richBackend({ nodes: [box], selection: ['b'] });

    const read = await runFigmaPluginRich(backend, (figma) => {
      const node = figma.currentPage.selection[0]!;
      node.fills = [{ type: 'SOLID', color: { r: 0, g: 1, b: 0 } }];
      node.cornerRadius = 9;
      return { fills: node.fills, cornerRadius: node.cornerRadius };
    });

    expect(read).toEqual({ fills: [figmaSolid('#00ff00')], cornerRadius: 9 });
  });

  it('appending to the fills a plugin read writes them back unchanged', async () => {
    const box = rich({ id: 'b', fills: [solid('#ff0000')] });
    const { backend } = richBackend({ nodes: [box], selection: ['b'] });

    const read = await runFigmaPluginRich(backend, (figma) => {
      const node = figma.currentPage.selection[0]!;
      node.fills = [
        ...node.fills,
        { type: 'SOLID', color: { r: 0, g: 0, b: 1 } },
      ];
      return node.fills;
    });

    expect(read).toEqual([figmaSolid('#ff0000'), figmaSolid('#0000ff')]);
  });

  it('component and variant properties read back staged setProperties writes', async () => {
    const instance = rich({
      id: 'i',
      componentProperties: {
        Label: { type: 'text', value: 'Old' },
        Size: { type: 'variant', value: 'S' },
      },
      variantProperties: { Size: 'S' },
    });
    const { backend } = richBackend({ nodes: [instance], selection: ['i'] });

    const read = await runFigmaPluginRich(backend, (figma) => {
      const node = figma.currentPage.selection[0]!;
      node.setProperties({ Label: 'New', Size: 'L' });
      return {
        componentProperties: node.componentProperties,
        variantProperties: node.variantProperties,
      };
    });

    expect(read.componentProperties).toEqual({
      Label: { type: 'text', value: 'New' },
      Size: { type: 'variant', value: 'L' },
    });
    expect(read.variantProperties).toEqual({ Size: 'L' });
  });

  it('currentPage.findAll filters over the tree; findOne returns the first match', async () => {
    const nodes = [
      rich({ id: 'r', kind: 'rect', name: 'R' }),
      rich({ id: 'e', kind: 'ellipse', name: 'E' }),
      rich({ id: 'f', kind: 'frame', name: 'F' }),
    ];
    const { backend } = richBackend({ nodes });

    const read = await runFigmaPluginRich(backend, (figma) => ({
      all: figma.currentPage
        .findAll()
        .map((n) => n.id)
        .sort(),
      ellipses: figma.currentPage
        .findAll((n) => n.type === 'ELLIPSE')
        .map((n) => n.id),
      one: figma.currentPage.findOne((n) => n.name === 'F')?.id ?? null,
      none: figma.currentPage.findOne((n) => n.name === 'ZZZ'),
    }));

    expect(read.all).toEqual(['e', 'f', 'r']);
    expect(read.ellipses).toEqual(['e']);
    expect(read.one).toBe('f');
    expect(read.none).toBeNull();
  });

  it('reads characters on a text node; a non-text node has no characters (Unimplemented)', async () => {
    const text = rich({ id: 't', kind: 'text', name: 'T', characters: 'hi' });
    const box = rich({ id: 'b', kind: 'rect', name: 'B' });
    const { backend } = richBackend({
      nodes: [text, box],
      selection: ['t', 'b'],
    });

    const chars = await runFigmaPluginRich(
      backend,
      (figma) => figma.currentPage.selection[0]!.characters,
    );
    expect(chars).toBe('hi');

    await expect(
      runFigmaPluginRich(
        backend,
        (figma) => figma.currentPage.selection[1]!.characters,
      ),
    ).rejects.toBeInstanceOf(Unimplemented);
  });

  it('an unknown getter still throws Unimplemented (never-silent)', async () => {
    const box = rich({ id: 'b', name: 'B' });
    const { backend } = richBackend({ nodes: [box], selection: ['b'] });

    await expect(
      runFigmaPluginRich(
        backend,
        (figma) =>
          (figma.currentPage.selection[0]! as unknown as { reactions: unknown })
            .reactions,
      ),
    ).rejects.toBeInstanceOf(Unimplemented);
  });

  it('an unmappable read degrades to a typed Unavailable (never a silent drop)', async () => {
    const { backend } = richBackend();
    // Simulate the adapter's host→neutral read degrade surfacing through the harness.
    backend.findAll = async () => {
      throw new Unavailable(
        'stroke.toNeutral',
        'crystal',
        'gradient stroke has no neutral representation',
      );
    };

    await expect(
      runFigmaPluginRich(backend, () => undefined),
    ).rejects.toBeInstanceOf(Unavailable);
  });
});
