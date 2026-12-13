import { describe, it, expect } from 'vitest';
import { runPenpotPluginRich } from '../../../../src/frontends/facade/penpot/penpotFacade';
import type { RichReadBackend } from '../../../../src/frontends/facade/runWithFacade';
import {
  nodeId,
  type NodeId,
  type Operation,
} from '../../../../src/ir/operation';
import type { RichNodeSnapshot } from '../../../../src/ir/read';
import { Unavailable } from '../../../../src/errors';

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

const variantInstance = rich({
  id: 'inst',
  name: 'Button/Primary',
  variantProperties: { Size: 'Large', State: 'Hover' },
  componentProperties: {
    'Show icon#0:0': { type: 'boolean', value: true },
  },
});

describe('penpot façade: VARIANT axes map, typed component properties throw Unavailable', () => {
  it('reads variantProps off the neutral snapshot (penpot variant model maps)', async () => {
    const { backend } = richBackend({
      nodes: [variantInstance],
      selection: ['inst'],
    });

    const read = await runPenpotPluginRich(
      backend,
      (penpot) => penpot.selection[0]!.variantProps,
    );
    expect(read).toEqual({ Size: 'Large', State: 'Hover' });
  });

  it('setVariantProperty emits ONE set-component-property op (via the recorder drain)', async () => {
    const { backend, committed } = richBackend({
      nodes: [variantInstance],
      selection: ['inst'],
    });

    await runPenpotPluginRich(backend, (penpot) => {
      penpot.selection[0]!.setVariantProperty('Size', 'Small');
    });

    const ops = committed[0]!.ops.filter(
      (o) => o.kind === 'set-component-property',
    );
    expect(ops).toHaveLength(1);
    const op = ops[0]!;
    if (op.kind !== 'set-component-property') throw new Error('narrowing');
    expect(op.defId).toBe('Size');
    expect(op.value).toBe('Small');
    expect(String(op.ref)).toBe('inst');
  });

  it('setVariantProperty for an axis the component lacks never throws and never reads back as set', async () => {
    const { backend, committed } = richBackend({
      nodes: [variantInstance],
      selection: ['inst'],
    });

    const variants = await runPenpotPluginRich(backend, (penpot) => {
      const shape = penpot.selection[0]!;
      shape.setVariantProperty('Color', 'Red');
      shape.setVariantProperty('Size', 'Small');
      shape.name = 'Renamed';
      return shape.variantProps;
    });

    // The valid axis reads back; the one the instance lacks does not.
    expect(variants).toEqual({ Size: 'Small', State: 'Hover' });
    // Both are staged: the backend skips Color with a degrade warning, and the
    // rest of the run commits.
    const ops = committed[0]!.ops;
    expect(
      ops.flatMap((o) =>
        o.kind === 'set-component-property' ? [[o.defId, o.value]] : [],
      ),
    ).toEqual([
      ['Color', 'Red'],
      ['Size', 'Small'],
    ]);
    expect(
      ops.some(
        (o) =>
          o.kind === 'set-scalar' && o.prop === 'name' && o.value === 'Renamed',
      ),
    ).toBe(true);
  });

  it('reading TYPED componentProperties throws Unavailable (penpot#7518: never-silent)', async () => {
    const { backend } = richBackend({
      nodes: [variantInstance],
      selection: ['inst'],
    });

    await expect(
      runPenpotPluginRich(
        backend,
        (penpot) => penpot.selection[0]!.componentProperties,
      ),
    ).rejects.toBeInstanceOf(Unavailable);
  });

  it('the figma-style bulk setProperties throws Unavailable (penpot has no per-instance typed setter)', async () => {
    const { backend, committed } = richBackend({
      nodes: [variantInstance],
      selection: ['inst'],
    });

    await expect(
      runPenpotPluginRich(backend, (penpot) => {
        penpot.selection[0]!.setProperties({ 'Show icon#0:0': false });
      }),
    ).rejects.toBeInstanceOf(Unavailable);
    // The throw is synchronous inside the plugin run, BEFORE any op is staged.
    expect(committed).toHaveLength(0);
  });
});
