import { describe, it, expect } from 'vitest';
import { createRecorder, nodeId, HydrationError, type NodeSnapshot } from '../src/recorder';

const snap = (id: string, over: Partial<NodeSnapshot> = {}): NodeSnapshot => ({
  id: nodeId(id), kind: 'rect', x: 0, y: 0, width: 10, height: 10, name: id, ...over,
});

const setup = (snaps: NodeSnapshot[], selection: string[] = []) => {
  const map = new Map(snaps.map((s) => [s.id, s]));
  let n = 0;
  return createRecorder(map, selection.map(nodeId), () => nodeId(`new-${n++}`));
};

describe('edit recorder', () => {
  it('createRectangle stages a create op and yields a ref', () => {
    const r = setup([]);
    const rect = r.tx.createRectangle();
    expect(String(rect.ref)).toBe('new-0');
    expect(r.drain()).toEqual([{ kind: 'create', ref: nodeId('new-0'), nodeKind: 'rect' }]);
  });

  it('read-your-writes: a scalar set is readable back within the closure', () => {
    const r = setup([snap('a')], ['a']);
    const a = r.tx.selection[0]!;
    a.width = 100;
    expect(a.width).toBe(100);              // reads staged value, not snapshot (10)
    expect(r.drain()).toContainEqual({ kind: 'set', ref: nodeId('a'), prop: 'width', value: 100 });
  });

  it('same id is identity-stable (one buffer per id)', () => {
    const r = setup([snap('a')], ['a']);
    r.tx.selection[0]!.width = 100;
    expect(r.tx.node(nodeId('a')).width).toBe(100);   // same buffer, sees the write
  });

  it('reading an un-hydrated node throws HydrationError', () => {
    const r = setup([snap('a')], ['a']);
    expect(() => r.tx.node(nodeId('z'))).toThrowError(HydrationError);
  });

  it('a staged handle is revoked after the closure', () => {
    const r = setup([snap('a')], ['a']);
    const a = r.tx.selection[0]!;
    r.revoke();
    expect(() => a.width).toThrow();          // revoked proxy
  });
});
