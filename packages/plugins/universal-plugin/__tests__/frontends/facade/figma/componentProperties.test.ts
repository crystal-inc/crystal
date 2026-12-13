import { describe, it, expect } from 'vitest';
import { runFigmaPluginRich } from '../../../../src/frontends/facade/figma/figmaFacade';
import type { RichReadBackend } from '../../../../src/frontends/facade/runWithFacade';
import {
  nodeId,
  type NodeId,
  type Operation,
} from '../../../../src/ir/operation';
import type { RichNodeSnapshot } from '../../../../src/ir/read';
import { Unimplemented } from '../../../../src/errors';

/** Build a neutral rich snapshot with sensible defaults for the fields a test doesn't set. */
function rich(
  partial: Omit<Partial<RichNodeSnapshot>, 'id'> & { id: string },
): RichNodeSnapshot {
  return {
    kind: 'frame',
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

/** A `RichReadBackend` fake seeded with a rich tree + selection; records commits. */
function richBackend(
  opts: { nodes?: RichNodeSnapshot[]; selection?: string[] } = {},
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
    getPageRoot: async () => null,
  };
  return { backend, committed };
}

/** An instance snapshot carrying both variant axes and typed component properties. */
const instance = rich({
  id: 'inst',
  name: 'Button/Primary',
  variantProperties: { Size: 'Large', State: 'Hover' },
  componentProperties: {
    Size: { type: 'variant', value: 'Large' },
    'Show icon#0:0': { type: 'boolean', value: true },
    'Label#1:2': { type: 'text', value: 'Submit' },
  },
});

describe('figma façade: component / variant properties (get + set)', () => {
  it('reads variantProperties + componentProperties off the neutral snapshot', async () => {
    const { backend } = richBackend({ nodes: [instance], selection: ['inst'] });

    const read = await runFigmaPluginRich(backend, (figma) => {
      const node = figma.getNodeById('inst')!;
      return {
        variant: node.variantProperties,
        typed: node.componentProperties,
      };
    });

    expect(read.variant).toEqual({ Size: 'Large', State: 'Hover' });
    expect(read.typed).toEqual({
      Size: { type: 'variant', value: 'Large' },
      'Show icon#0:0': { type: 'boolean', value: true },
      'Label#1:2': { type: 'text', value: 'Submit' },
    });
  });

  it('setProperties({ Show icon#0:0: false }) emits ONE set-component-property op (via the recorder drain)', async () => {
    const { backend, committed } = richBackend({
      nodes: [instance],
      selection: ['inst'],
    });

    await runFigmaPluginRich(backend, (figma) => {
      figma.getNodeById('inst')!.setProperties({ 'Show icon#0:0': false });
    });

    const ops = committed[0]!.ops.filter(
      (o) => o.kind === 'set-component-property',
    );
    expect(ops).toHaveLength(1);
    const op = ops[0]!;
    if (op.kind !== 'set-component-property') throw new Error('narrowing');
    expect(op.defId).toBe('Show icon#0:0');
    expect(op.value).toBe(false);
    expect(String(op.ref)).toBe('inst');
  });

  it('setProperties fans a multi-key record into ONE op per property', async () => {
    const { backend, committed } = richBackend({
      nodes: [instance],
      selection: ['inst'],
    });

    await runFigmaPluginRich(backend, (figma) => {
      figma
        .getNodeById('inst')!
        .setProperties({ Size: 'Small', 'Label#1:2': 'Cancel' });
    });

    const ops = committed[0]!.ops.filter(
      (o) => o.kind === 'set-component-property',
    );
    expect(ops).toHaveLength(2);
    expect(
      ops.map((o) =>
        o.kind === 'set-component-property' ? [o.defId, o.value] : null,
      ),
    ).toEqual([
      ['Size', 'Small'],
      ['Label#1:2', 'Cancel'],
    ]);
  });

  it.each([
    [
      'a property the component lacks',
      { Size: 'Small', Color: 'Red' },
      { Size: 'Small', State: 'Hover' },
    ],
    [
      'a boolean property given text',
      { 'Show icon#0:0': 'no' },
      { Size: 'Large', State: 'Hover' },
    ],
  ])(
    'setProperties with %s never throws: the entry is left to the commit to skip and never reads back',
    async (_case, values, shown) => {
      const { backend, committed } = richBackend({
        nodes: [instance],
        selection: ['inst'],
      });

      const run = await runFigmaPluginRich(backend, (figma) => {
        const node = figma.getNodeById('inst')!;
        node.setProperties(values);
        node.name = 'Renamed';
        return {
          variants: node.variantProperties,
          typed: node.componentProperties,
        };
      });

      // Valid entries read back; the one the instance cannot take does not.
      expect(run.variants).toEqual(shown);
      expect(run.typed).not.toHaveProperty('Color');
      expect(run.typed['Show icon#0:0']).toEqual({
        type: 'boolean',
        value: true,
      });
      // Every entry is staged: the backend skips what the instance cannot take
      // with a degrade warning, and the rest of the run commits.
      const ops = committed[0]!.ops;
      expect(
        ops.flatMap((o) =>
          o.kind === 'set-component-property' ? [[o.defId, o.value]] : [],
        ),
      ).toEqual(Object.entries(values));
      expect(
        ops.some(
          (o) =>
            o.kind === 'set-scalar' &&
            o.prop === 'name' &&
            o.value === 'Renamed',
        ),
      ).toBe(true);
    },
  );

  it('setProperties on a layer that is not an instance never throws', async () => {
    const plain = rich({ id: 'plain', kind: 'rect', name: 'Box' });
    const { backend, committed } = richBackend({
      nodes: [plain],
      selection: ['plain'],
    });

    await runFigmaPluginRich(backend, (figma) => {
      const node = figma.getNodeById('plain')!;
      node.setProperties({ Size: 'Small' });
      node.name = 'Renamed';
    });

    expect(committed[0]!.ops.map((o) => o.kind)).toEqual([
      'set-component-property',
      'set-scalar',
    ]);
  });

  it('a plain node (no componentProperties) reading .componentProperties throws Unimplemented (never-silent)', async () => {
    const plain = rich({ id: 'plain', kind: 'rect', name: 'Box' });
    const { backend } = richBackend({ nodes: [plain], selection: ['plain'] });

    await expect(
      runFigmaPluginRich(
        backend,
        (figma) => figma.getNodeById('plain')!.componentProperties,
      ),
    ).rejects.toBeInstanceOf(Unimplemented);
    await expect(
      runFigmaPluginRich(
        backend,
        (figma) => figma.getNodeById('plain')!.variantProperties,
      ),
    ).rejects.toBeInstanceOf(Unimplemented);
  });
});
