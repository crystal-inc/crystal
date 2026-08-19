import { describe, it, expect } from 'vitest';
import { createBackend } from '../../src/backends/engine';
import type { HostAdapter } from '../../src/backends/HostAdapter';
import { createUniversal } from '../../src/frontends/universal/universal';
import { nodeId } from '../../src/ir/operation';
import type { CornerRadius } from '../../src/ir/operation';
import { solid } from '../../src/paint';
import type { Paint } from '../../src/paint';
import type { Stroke } from '../../src/stroke';
import type { Effect } from '../../src/effect';
import type { LayoutGrid } from '../../src/layoutGrid';
import type { Capabilities } from '../../src/capabilities';
import { Unavailable } from '../../src/errors';

/**
 * A DEFERRED / async-command fake {@link HostAdapter} — the shape a host like the
 * glaze backend takes, whose real surface is async. Its mutators do NOT touch any
 * external store; they BUFFER into a plain mutable object during the engine's
 * (sync) apply pass. Only `flush(ctx)` — invoked by the engine AFTER the whole op
 * stream is applied — commits the buffers into the `committed` array. This is the
 * one-time generalization Task 1 adds: the engine calls the optional `flush`, so a
 * deferred host can translate its buffers into awaited host calls in one place.
 */
type Buffer = {
  kind: string;
  scalars: Record<string, number | string | boolean>;
  fills: Paint[];
  strokes?: Stroke[];
  effects?: Effect[];
  cornerRadius?: CornerRadius;
  constraints?: { horizontal: string; vertical: string };
  layoutGrids?: LayoutGrid[];
  componentProperties?: Record<string, string | boolean>;
  removed?: boolean;
};

function deferredAdapter(opts: { failFills?: boolean } = {}): {
  adapter: HostAdapter<Buffer>;
  committed: Buffer[];
} {
  const committed: Buffer[] = [];
  let n = 0;
  const capabilities: Capabilities = { host: 'glaze', has: () => true, fidelity: () => 'native' };
  const adapter: HostAdapter<Buffer> = {
    host: 'glaze',
    pluginData: {
      setPrivate: () => {},
      setShared: () => {},
      assertPrivate: () => {},
      assertShared: () => {},
    },
    variables: {
      createSet: () => ({}),
      createVariable: () => ({}),
      removeSet: () => {},
      assertSet: () => {},
      assertVariable: () => {},
    },
    createNode: (kind) => ({ kind, scalars: {}, fills: [] }), // buffer only — NOT stored anywhere yet
    placeNode: (h, parent, index) => {
      h.scalars.parent = parent === null ? 'page' : parent.kind;
      if (index !== undefined) h.scalars.index = index;
    },
    groupNodes: (handles) => ({ kind: 'group', scalars: { childCount: handles.length }, fills: [] }),
    ungroup: (h) => {
      h.removed = true;
    },
    setScalar: (h, prop, value) => {
      h.scalars[prop] = value;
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
      h.scalars.characters = characters;
      return [];
    },
    setImageProperties: (h, value) => {
      h.scalars.imageProperties = JSON.stringify(value);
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
      (h.componentProperties ??= {})[defId] = value;
      return [];
    },
    remove: (h) => {
      h.removed = true;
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
    newId: () => nodeId(`d-${++n}`),
    capabilities,
    // Deferred hosts translate the buffered mutations into (here, immediate) host
    // commits AFTER the whole stream is applied — the engine's new post-apply hook.
    flush: async (ctx) => {
      for (const buffer of ctx.nodes.values()) committed.push(buffer);
    },
  };
  return { adapter, committed };
}

describe('createBackend — optional async flush for deferred hosts', () => {
  it('invokes flush after the apply pass, committing the buffered node', async () => {
    const { adapter, committed } = deferredAdapter();
    const universal = createUniversal(createBackend(adapter));

    await universal.createRectangle({ x: 10, fills: [solid('#ff0000')] });

    // The engine called `flush(ctx)` after applyOne, so the buffer landed.
    expect(committed.length).toBe(1);
    const buffer = committed[0]!;
    expect(buffer.kind).toBe('rect');
    expect(buffer.scalars.x).toBe(10);
    expect(buffer.fills).toEqual([solid('#ff0000')]);
  });

  it('never runs flush after a pre-flight degrade — atomic, ZERO commits', async () => {
    const { adapter, committed } = deferredAdapter({ failFills: true });
    const universal = createUniversal(createBackend(adapter));

    await expect(universal.createRectangle({ fills: [solid('#ff0000')] })).rejects.toThrow(Unavailable);
    // The atomic assert-all pre-flight throws BEFORE apply, so flush never ran.
    expect(committed.length).toBe(0);
  });
});
