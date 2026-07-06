import { describe, it, expect } from 'vitest';
import { createUniversal } from '../src/frontends/universal/universal';
import { nodeId, type NodeSnapshot } from '../src/frontends/universal/recorder';
import { solid } from '../src/paint';
import { fakeBackend } from './_fakeBackend';

const snap = (id: string): NodeSnapshot => ({
  id: nodeId(id), kind: 'rect', x: 0, y: 0, width: 10, height: 10,
  rotation: 0, name: id, opacity: 1, visible: true, locked: false,
});

describe('universal.edit end-to-end', () => {
  it('runs a sync closure and commits buffered ops once', async () => {
    const { backend, committed } = fakeBackend([snap('a')], ['a']);
    const u = createUniversal(backend);
    const ref = await u.edit('Resize', { hydrate: [nodeId('a')] }, (tx) => {
      const r = tx.createRectangle();
      r.width = 200;
      tx.node(nodeId('a')).name = 'renamed';
      return r.ref;
    });
    expect(String(ref)).toBe('fake-0');
    expect(committed).toHaveLength(1);
    expect(committed[0]!.label).toBe('Resize');
    expect(committed[0]!.ops).toContainEqual({ kind: 'set-scalar', ref: nodeId('a'), prop: 'name', value: 'renamed' });
  });

  it('applies config-on-create + fills/corner ops into the fake store (self-contained stream)', async () => {
    const { backend, committed, nodes } = fakeBackend();
    const u = createUniversal(backend);
    const ref = await u.edit('Create rectangle', (tx) =>
      tx.createRectangle({ fills: [solid('#f00')], cornerRadius: 8 }).ref,
    );

    // the fake host materialized a rect carrying the fills + corner
    const node = nodes.get(ref)!;
    expect(node.kind).toBe('rect');
    expect(node.name).toBe('Rectangle'); // default from create.config
    expect(node.width).toBe(100);
    expect(node.fills).toEqual([solid('#f00')]);
    expect(node.cornerRadius).toBe(8);

    // one commit; its ops include the create + the two set ops
    expect(committed).toHaveLength(1);
    const kinds = committed[0]!.ops.map((o) => o.kind);
    expect(kinds).toContain('create');
    expect(kinds).toContain('set-fills');
    expect(kinds).toContain('set-corner');
  });

  it('rejects an async closure (edit must be strictly synchronous)', async () => {
    const { backend } = fakeBackend();
    const u = createUniversal(backend);
    await expect(
      // @ts-expect-error async closures are not allowed by the type AND rejected at runtime
      u.edit('bad', async () => {}),
    ).rejects.toThrow(/synchronous/i);
  });

  it('does not commit when the closure throws', async () => {
    const { backend, committed } = fakeBackend([snap('a')], ['a']);
    const u = createUniversal(backend);
    await expect(u.edit('boom', () => { throw new Error('x'); })).rejects.toThrow('x');
    expect(committed).toHaveLength(0);
  });
});
