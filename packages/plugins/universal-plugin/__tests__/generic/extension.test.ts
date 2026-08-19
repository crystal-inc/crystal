import { describe, it, expect } from 'vitest';
import { createBackend } from '../../src/backends/engine';
import type { HostAdapter } from '../../src/backends/HostAdapter';
import { createUniversal } from '../../src/frontends/universal/universal';
import { nodeId } from '../../src/ir/operation';
import { solid } from '../../src/paint';
import type { Capabilities } from '../../src/capabilities';

/**
 * PROOF: a whole new host is ONE `HostAdapter` module + ZERO core edits.
 *
 * `sampleAdapter` below is a complete SAMPLE HOST written entirely inside this
 * test — a ~35-line in-memory `HostAdapter<Rec>` storing created records in a
 * local array, with the `assert*` validators mirroring its (trivial) mappers.
 * Wiring it through the SHARED engine (`createBackend`) and the SHARED frontend
 * (`createUniversal`) is all it takes to get the full write surface — nothing in
 * `src/` changes to add this host. That is the mega-generic guarantee: a host is
 * an adapter, not a fork of the engine.
 */
type Rec = Record<string, unknown>;

function sampleAdapter(): { adapter: HostAdapter<Rec>; records: Rec[]; scalarWrites: Array<[string, unknown]> } {
  const records: Rec[] = [];
  const scalarWrites: Array<[string, unknown]> = [];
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
    placeNode: () => {},
    groupNodes: (handles) => ({ kind: 'group', children: [...handles] }),
    ungroup: () => {},
    // The SINGLE scalar write path — every scalar (x, name, opacity, …) lands here.
    setScalar: (h, prop, value) => {
      scalarWrites.push([prop, value]);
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
    // The pure validators mirror the (trivial) mappers — nothing degrades on this host.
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
    resolveExisting: async () => null,
    hydrate: async () => new Map(),
    selection: async () => [],
    newId: () => nodeId(`sample-${n++}`),
    capabilities,
  };
  return { adapter, records, scalarWrites };
}

describe('new host = one HostAdapter module (mega-generic guarantee)', () => {
  it('lands one record from createRectangle through a self-contained sample host', async () => {
    const { adapter, records } = sampleAdapter();
    const u = createUniversal(createBackend(adapter));

    await u.createRectangle({ x: 10, width: 200, fills: [solid('#ff0000')] });

    expect(records.length).toBe(1);
    const rec = records[0]!;
    expect(rec.kind).toBe('rect');
    expect(rec.x).toBe(10);
    expect(rec.width).toBe(200);
    expect(rec.fills).toEqual([solid('#ff0000')]);
  });

  // A new SCALAR capability is one `SCALAR_SETTERS` / adapter-table entry — no core
  // edit. Every scalar routes through the SAME `setScalar` adapter entry, so proving
  // `name` reaches the record via that one path is an honest demonstration of the
  // "one row" claim (not a throwaway op smuggled into the Operation union).
  it('routes a scalar (name) through the single setScalar adapter entry', async () => {
    const { adapter, records, scalarWrites } = sampleAdapter();
    const u = createUniversal(createBackend(adapter));

    await u.createRectangle({ name: 'hi' });

    expect(records[0]!.name).toBe('hi');
    // The value arrived on the record ONLY because it flowed through setScalar.
    expect(scalarWrites).toContainEqual(['name', 'hi']);
  });
});
