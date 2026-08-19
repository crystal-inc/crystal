import { describe, it, expect, vi } from 'vitest';
import { createBackend } from '../../src/backends/engine';
import type { HostAdapter } from '../../src/backends/HostAdapter';
import { createUniversal } from '../../src/frontends/universal/universal';
import { nodeId, type Operation } from '../../src/ir/operation';
import { solid } from '../../src/paint';
import type { Capabilities } from '../../src/capabilities';
import { Unavailable } from '../../src/errors';

/**
 * A MINIMAL in-memory {@link HostAdapter} over plain record handles — the whole
 * host surface a new host would write, faked with zero real infra. It exercises
 * the shared engine's validate → assert-all → pre-hydrate → apply flow without
 * any figma / glaze / penpot code.
 */
type Rec = Record<string, unknown>;

function fakeAdapter(opts: { failFills?: boolean } = {}): {
  adapter: HostAdapter<Rec>;
  records: Rec[];
} {
  const records: Rec[] = [];
  let n = 0;
  const capabilities: Capabilities = { host: 'glaze', has: () => false, fidelity: () => 'none' };
  const adapter: HostAdapter<Rec> = {
    host: 'glaze',
    pluginData: {
      setPrivate: () => {},
      setShared: () => {},
      assertPrivate: () => {},
      assertShared: () => {},
    },
    variables: {
      createSet: (name) => ({ name }),
      createVariable: (set, name, value) => ({ set, name, value }),
      removeSet: () => {},
      assertSet: () => {},
      assertVariable: () => {},
    },
    createNode: (kind) => {
      const rec: Rec = { kind };
      records.push(rec); // materialize + "parent" in one step, like a real host
      return rec;
    },
    placeNode: (h, parent, index) => {
      h.parent = parent;
      h.index = index;
    },
    groupNodes: (handles, parent, index) => {
      const rec: Rec = { kind: 'group', children: [...handles], parent, index };
      records.push(rec);
      return rec;
    },
    ungroup: (h) => {
      const index = records.indexOf(h);
      if (index >= 0) records.splice(index, 1);
    },
    setScalar: (h, prop, value) => {
      h[prop] = value;
      return [];
    },
    setFills: (h, paints) => {
      h.fills = paints;
      return [];
    },
    setStrokes: (h, strokes) => {
      h.strokes = strokes;
      return [];
    },
    setEffects: (h, effects) => {
      h.effects = effects;
      return [];
    },
    setText: (h, characters) => {
      h.characters = characters;
      return [];
    },
    setImageProperties: (h, value) => {
      h.imageProperties = value;
      return [];
    },
    setFlexLayout: () => [],
    setFlexChild: () => [],
    setCorner: (h, value) => {
      h.cornerRadius = value;
      return [];
    },
    setConstraints: (h, value) => {
      h.constraints = value;
      return [];
    },
    setLayoutGrids: (h, value) => {
      h.layoutGrids = value;
      return [];
    },
    setComponentProperty: (h, defId, value) => {
      const props = (h.componentProperties as Record<string, unknown> | undefined) ?? {};
      props[defId] = value;
      h.componentProperties = props;
      return [];
    },
    remove: (h) => {
      const i = records.indexOf(h);
      if (i >= 0) records.splice(i, 1);
    },
    assertNodeKind: () => {},
    assertPlacement: () => {},
    assertGroup: () => {},
    createComponent: () => {
    throw new Error('not used by this fake');
    },
    createComponentSet: () => {
    throw new Error('not used by this fake');
    },
    createInstance: () => {
    throw new Error('not used by this fake');
    },
    assertComponent: () => {},
    assertComponentSet: () => {},
    assertInstance: () => {},
    assertUngroup: () => {},
    assertScalar: () => {},
    assertFills: () => {
      if (opts.failFills) throw new Unavailable('node.fill', 'glaze', 'fills unsupported in this fake');
    },
    assertStrokes: () => {},
    assertEffects: () => {},
    assertText: () => {},
    assertImageProperties: () => {},
    assertFlexLayout: () => {},
    assertFlexChild: () => {},
    assertCorner: () => {},
    assertConstraints: () => {},
    assertLayoutGrids: () => {},
    assertComponentProperty: () => {},
    resolveExisting: async () => null,
    hydrate: async () => new Map(),
    selection: async () => [],
    newId: () => nodeId(`fake-${n++}`),
    capabilities,
  };
  return { adapter, records };
}

describe('createBackend — shared engine over a HostAdapter', () => {
  it('materializes config fields once from one self-contained create op', async () => {
    const { adapter, records } = fakeAdapter();
    const setScalar = vi.spyOn(adapter, 'setScalar');
    const setFills = vi.spyOn(adapter, 'setFills');
    const setCorner = vi.spyOn(adapter, 'setCorner');
    const universal = createUniversal(createBackend(adapter));

    await universal.createRectangle({ x: 5, fills: [solid('#00ff00')], cornerRadius: 4 });

    expect(records.length).toBe(1);
    const rec = records[0]!;
    expect(rec.kind).toBe('rect');
    expect(rec.x).toBe(5);
    expect(rec.cornerRadius).toBe(4);
    expect(rec.fills).toEqual([solid('#00ff00')]);
    expect(setScalar.mock.calls.filter(([, prop]) => prop === 'x')).toHaveLength(1);
    expect(setFills).toHaveBeenCalledTimes(1);
    expect(setCorner).toHaveBeenCalledTimes(1);
  });

  it('rejects atomically — a degrading assertFills throws in pre-flight, creating ZERO records', async () => {
    const { adapter, records } = fakeAdapter({ failFills: true });
    const universal = createUniversal(createBackend(adapter));

    await expect(universal.createRectangle({ fills: [solid('#00ff00')] })).rejects.toThrow(Unavailable);
    // The whole stream is asserted before the first mutation, so createNode never ran.
    expect(records.length).toBe(0);
  });

  it('leaves NO orphan when a handle-dependent throw lands AFTER a create (immediate-host rollback)', async () => {
    // The pre-flight is handle-FREE, so an unresolvable ref (or a non-instance
    // setProperties / non-board layout-grids on a real host) can only throw during
    // apply — after an earlier `create` already materialized a node. The engine's
    // apply-loop rollback removes it, so the rejected commit leaves zero nodes.
    const { adapter, records } = fakeAdapter();
    const backend = createBackend(adapter);
    const created = nodeId('A');
    const missing = nodeId('B'); // never created, resolveExisting → null → unresolvable at apply
    const ops: Operation[] = [
      { kind: 'create', ref: created, nodeKind: 'rect', config: {} },
      { kind: 'set-scalar', ref: missing, prop: 'x', value: 5 },
    ];

    await expect(backend.commit('half-bad stream', ops)).rejects.toThrow(Unavailable);
    // The create materialized a record, then set-scalar on the missing ref threw —
    // rollback removed the just-created node. No orphan.
    expect(records.length).toBe(0);
  });

  it('rollback removes ONLY nodes created in this commit — a pre-existing edited node is untouched', async () => {
    // Pre-hydrate an existing node, then a stream that creates a new node and then
    // throws. The rollback must remove the CREATED node but leave the pre-existing
    // one (it lives in `ctx` via resolveExisting, not in `created`).
    const records: Record<string, unknown>[] = [];
    const existing: Record<string, unknown> = { kind: 'rect', id: 'E', preexisting: true };
    records.push(existing);
    let n = 0;
    const adapter: HostAdapter<Record<string, unknown>> = {
      host: 'glaze',
      pluginData: {
        setPrivate: () => {},
        setShared: () => {},
        assertPrivate: () => {},
        assertShared: () => {},
      },
      variables: {
        createSet: (name) => ({ name }),
        createVariable: (set, name, value) => ({ set, name, value }),
        removeSet: () => {},
        assertSet: () => {},
        assertVariable: () => {},
      },
      capabilities: { host: 'glaze', has: () => false, fidelity: () => 'none' },
      createNode: (kind) => {
        const rec: Record<string, unknown> = { kind };
        records.push(rec);
        return rec;
      },
      placeNode: () => {},
      groupNodes: (handles) => {
        const rec: Record<string, unknown> = { kind: 'group', children: [...handles] };
        records.push(rec);
        return rec;
      },
      ungroup: (handle) => {
        const index = records.indexOf(handle);
        if (index >= 0) records.splice(index, 1);
      },
      setScalar: (h, prop, value) => {
        h[prop] = value;
        return [];
      },
      setFills: () => [],
      setStrokes: () => [],
      setEffects: () => [],
      setText: () => [],
      setImageProperties: () => [],
      setFlexLayout: () => [],
      setFlexChild: () => [],
      setCorner: () => [],
      setConstraints: () => [],
      setLayoutGrids: () => [],
      setComponentProperty: () => [],
      remove: (h) => {
        const i = records.indexOf(h);
        if (i >= 0) records.splice(i, 1);
      },
      assertNodeKind: () => {},
      assertPlacement: () => {},
      assertGroup: () => {},
      createComponent: () => {
      throw new Error('not used by this fake');
      },
      createComponentSet: () => {
      throw new Error('not used by this fake');
      },
      createInstance: () => {
      throw new Error('not used by this fake');
      },
      assertComponent: () => {},
      assertComponentSet: () => {},
      assertInstance: () => {},
      assertUngroup: () => {},
      assertScalar: () => {},
      assertFills: () => {},
      assertStrokes: () => {},
      assertEffects: () => {},
      assertText: () => {},
      assertImageProperties: () => {},
      assertFlexLayout: () => {},
      assertFlexChild: () => {},
      assertCorner: () => {},
      assertConstraints: () => {},
      assertLayoutGrids: () => {},
      assertComponentProperty: () => {},
      resolveExisting: async (id) => (String(id) === 'E' ? existing : null),
      hydrate: async () => new Map(),
      selection: async () => [],
      newId: () => nodeId(`fake-${n++}`),
    };
    const backend = createBackend(adapter);
    const ops: Operation[] = [
      { kind: 'set-scalar', ref: nodeId('E'), prop: 'x', value: 1 }, // edit pre-existing
      { kind: 'create', ref: nodeId('A'), nodeKind: 'rect', config: {} }, // create new
      { kind: 'set-scalar', ref: nodeId('Z'), prop: 'x', value: 2 }, // unresolvable → throw
    ];

    await expect(backend.commit('edit + create + throw', ops)).rejects.toThrow(Unavailable);
    // Only the pre-existing node survives; the created one was rolled back.
    expect(records).toEqual([existing]);
  });

  it('rolls back mutations already applied to an existing handle when a later handle setter fails', async () => {
    const { adapter } = fakeAdapter();
    const existing: Rec = { x: 0 };
    const failing: Rec = { x: 0, fail: true };
    adapter.resolveExisting = async (id) => (String(id) === 'E' ? existing : String(id) === 'F' ? failing : null);
    adapter.setScalar = (handle, prop, value) => {
      if (handle.fail) throw new Error('host setter failed');
      handle[prop] = value;
      return [];
    };
    const transactional = adapter as typeof adapter & {
      checkpoint(handle: Rec): Rec;
      restore(handle: Rec, checkpoint: Rec): void;
    };
    transactional.checkpoint = (handle) => ({ ...handle });
    transactional.restore = (handle, checkpoint) => {
      for (const key of Object.keys(handle)) delete handle[key];
      Object.assign(handle, checkpoint);
    };
    const backend = createBackend(adapter);

    await expect(
      backend.commit('atomic existing edit', [
        { kind: 'set-scalar', ref: nodeId('E'), prop: 'x', value: 42 },
        { kind: 'set-scalar', ref: nodeId('F'), prop: 'x', value: 1 },
      ]),
    ).rejects.toThrow('host setter failed');

    expect(existing.x).toBe(0);
  });

  it('defers irreversible removes until every fallible mutation has succeeded', async () => {
    const records: Rec[] = [{ id: 'R' }, { id: 'F', fail: true }];
    const { adapter } = fakeAdapter();
    adapter.resolveExisting = async (id) => records.find((record) => record.id === String(id)) ?? null;
    adapter.remove = (handle) => {
      const index = records.indexOf(handle);
      if (index >= 0) records.splice(index, 1);
    };
    adapter.setScalar = (handle, prop, value) => {
      if (handle.fail) throw new Error('host setter failed');
      handle[prop] = value;
      return [];
    };
    const backend = createBackend(adapter);

    await expect(backend.commit('remove then fail', [
      { kind: 'remove', ref: nodeId('R') },
      { kind: 'set-scalar', ref: nodeId('F'), prop: 'x', value: 1 },
    ])).rejects.toThrow('host setter failed');

    expect(records.some((record) => record.id === 'R')).toBe(true);
  });
});
