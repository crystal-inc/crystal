import { describe, it, expect } from 'vitest';
import { createUniversal } from '../src/backend';
import { nodeId, type NodeSnapshot } from '../src/recorder';
import { fakeBackend } from './_fakeBackend';

const snap = (id: string): NodeSnapshot => ({
  id: nodeId(id), kind: 'rect', x: 0, y: 0, width: 10, height: 10, name: id,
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
    expect(committed[0]!.ops).toContainEqual({ kind: 'set', ref: nodeId('a'), prop: 'name', value: 'renamed' });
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
