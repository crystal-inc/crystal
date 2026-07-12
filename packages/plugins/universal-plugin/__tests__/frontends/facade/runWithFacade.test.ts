import { describe, it, expect } from 'vitest';
import { runWithFacade } from '../../../src/frontends/facade/runWithFacade';
import { makeStrictProxy } from '../../../src/frontends/facade/unimplemented';
import { nodeId, type NodeId, type NodeSnapshot, type Operation } from '../../../src/ir/operation';
import { Unimplemented } from '../../../src/errors';

/** A minimal `MinimalBackend` fake: empty selection/hydration, records commits. */
function minimalBackend() {
  const committed: { label: string; ops: Operation[] }[] = [];
  let n = 0;
  const backend = {
    hydrate: async (_ids: readonly NodeId[]): Promise<ReadonlyMap<NodeId, NodeSnapshot>> => new Map(),
    selection: async (): Promise<readonly NodeId[]> => [],
    commit: async (label: string, ops: Operation[]) => {
      committed.push({ label, ops });
      return [];
    },
    newId: (): NodeId => nodeId(`t${++n}`),
  };
  return { backend, committed };
}

describe('runWithFacade', () => {
  it('mirrors runEdit: builds a host facade over the recorder, runs sync, commits once', async () => {
    const { backend, committed } = minimalBackend();

    await runWithFacade(
      backend,
      'p',
      ({ tx }) => ({ makeRect: () => tx.createRectangle() }),
      (f) => {
        f.makeRect();
      },
    );

    expect(committed).toHaveLength(1);
    expect(committed[0]!.label).toBe('p');
    expect(committed[0]!.ops).toContainEqual(expect.objectContaining({ kind: 'create', nodeKind: 'rect' }));
  });

  it('returns the plugin result', async () => {
    const { backend } = minimalBackend();
    const result = await runWithFacade(
      backend,
      'p',
      ({ tx }) => ({ make: () => tx.createRectangle().ref }),
      (f) => f.make(),
    );
    expect(String(result)).toBe('t1');
  });

  it('rejects an async pluginFn (facade run must be strictly synchronous)', async () => {
    const { backend, committed } = minimalBackend();
    await expect(
      runWithFacade(
        backend,
        'p',
        () => ({}),
        async () => {},
      ),
    ).rejects.toThrow(/synchronous/i);
    // async guard fires before commit
    expect(committed).toHaveLength(0);
  });

  it('does not commit when the pluginFn throws', async () => {
    const { backend, committed } = minimalBackend();
    await expect(
      runWithFacade(
        backend,
        'p',
        () => ({}),
        () => {
          throw new Error('boom');
        },
      ),
    ).rejects.toThrow('boom');
    expect(committed).toHaveLength(0);
  });
});

describe('makeStrictProxy', () => {
  it('passes through present properties on GET and SET', () => {
    const p = makeStrictProxy({ a: 1 }, 'figma', 'x');
    expect(p.a).toBe(1);
    p.a = 5;
    expect(p.a).toBe(5);
  });

  it('throws Unimplemented on an unknown STRING prop (get and set)', () => {
    const p = makeStrictProxy({ a: 1 }, 'figma', 'x');
    expect(() => (p as unknown as { b: unknown }).b).toThrow(Unimplemented);
    expect(() => {
      (p as unknown as { c: unknown }).c = 2;
    }).toThrow(Unimplemented);
  });

  it('encodes `${label}.${prop}` as the Unimplemented capability + host', () => {
    const p = makeStrictProxy({ a: 1 }, 'penpot', 'ctx');
    try {
      void (p as unknown as { missing: unknown }).missing;
      throw new Error('expected throw');
    } catch (err) {
      expect(err).toBeInstanceOf(Unimplemented);
      expect((err as Unimplemented).capability).toBe('ctx.missing');
      expect((err as Unimplemented).host).toBe('penpot');
    }
  });

  it('does NOT throw on `then` or symbol props (awaitable / inspectable safe)', () => {
    const p = makeStrictProxy({ a: 1 }, 'figma', 'x');
    expect(() => (p as unknown as { then?: unknown }).then).not.toThrow();
    expect((p as unknown as { then?: unknown }).then).toBeUndefined();
    expect(() => (p as unknown as Record<symbol, unknown>)[Symbol.toPrimitive]).not.toThrow();
    // an object with a strict proxy is still awaitable-safe (Promise.resolve inspects `then`)
    return expect(Promise.resolve(p)).resolves.toBeDefined();
  });
});
