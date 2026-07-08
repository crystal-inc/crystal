import { describe, it, expect } from 'vitest';
import { createBackend } from '../../src/backends/engine';
import type { HostAdapter } from '../../src/backends/HostAdapter';
import { createUniversal } from '../../src/frontends/universal/universal';
import { nodeId } from '../../src/ir/operation';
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
    createNode: (kind) => {
      const rec: Rec = { kind };
      records.push(rec); // materialize + "parent" in one step, like a real host
      return rec;
    },
    setScalar: (h, prop, value) => {
      h[prop] = value;
    },
    setFills: (h, paints) => {
      h.fills = paints;
    },
    setStrokes: (h, strokes) => {
      h.strokes = strokes;
    },
    setCorner: (h, value) => {
      h.cornerRadius = value;
    },
    setConstraints: (h, value) => {
      h.constraints = value;
    },
    setLayoutGrids: (h, value) => {
      h.layoutGrids = value;
    },
    setComponentProperty: (h, defId, value) => {
      const props = (h.componentProperties as Record<string, unknown> | undefined) ?? {};
      props[defId] = value;
      h.componentProperties = props;
    },
    remove: (h) => {
      const i = records.indexOf(h);
      if (i >= 0) records.splice(i, 1);
    },
    assertNodeKind: () => {},
    assertScalar: () => {},
    assertFills: () => {
      if (opts.failFills) throw new Unavailable('node.fill', 'glaze', 'fills unsupported in this fake');
    },
    assertStrokes: () => {},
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
  it('materializes one record from a create + set-fills + set-corner stream', async () => {
    const { adapter, records } = fakeAdapter();
    const universal = createUniversal(createBackend(adapter));

    await universal.createRectangle({ x: 5, fills: [solid('#00ff00')], cornerRadius: 4 });

    expect(records.length).toBe(1);
    const rec = records[0]!;
    expect(rec.kind).toBe('rect');
    expect(rec.x).toBe(5);
    expect(rec.cornerRadius).toBe(4);
    expect(rec.fills).toEqual([solid('#00ff00')]);
  });

  it('rejects atomically — a degrading assertFills throws in pre-flight, creating ZERO records', async () => {
    const { adapter, records } = fakeAdapter({ failFills: true });
    const universal = createUniversal(createBackend(adapter));

    await expect(universal.createRectangle({ fills: [solid('#00ff00')] })).rejects.toThrow(Unavailable);
    // The whole stream is asserted before the first mutation, so createNode never ran.
    expect(records.length).toBe(0);
  });
});
