import { describe, it, expect, vi } from 'vitest';
import * as engine from '@repo/engine';
import { DraftScene } from '../../../src/features/ai-preview/DraftScene';
import type { DraftEvent } from '../../../src/features/ai-preview/DraftScene.types';

const draftNodeOf = (id: string, parentId: string | null = null) => {
  const node = engine.createNode('rect');
  return {
    kind: 'draft-node' as const,
    node: { ...node, id, parentId },
    parentIsReal: parentId !== null,
  };
};

describe('DraftScene', () => {
  it('adds and reads draft nodes', () => {
    const d = new DraftScene();
    d.addDraftNode(draftNodeOf('g1'));
    expect(d.ghostIds()).toEqual(new Set(['g1']));
    expect(d.snapshot().nodes.get('g1')?.node.id).toBe('g1');
  });

  it('removes draft nodes', () => {
    const d = new DraftScene();
    d.addDraftNode(draftNodeOf('g1'));
    d.removeDraftNode('g1');
    expect(d.ghostIds().size).toBe(0);
  });

  it('lists draft children of a real or draft parent', () => {
    const d = new DraftScene();
    d.addDraftNode(draftNodeOf('g1', 'realParent'));
    d.addDraftNode(draftNodeOf('g2', 'realParent'));
    d.addDraftNode(draftNodeOf('g3', 'g1'));
    expect(d.draftChildrenOf('realParent').map((c) => c.node.id).sort()).toEqual(['g1', 'g2']);
    expect(d.draftChildrenOf('g1').map((c) => c.node.id)).toEqual(['g3']);
  });

  it('records and reads overrides', () => {
    const d = new DraftScene();
    const patch: Partial<import('@repo/engine').LayoutConfig> = { mode: 'horizontal' };
    d.addOverride({ kind: 'layout-config-override', nodeId: 'r1', patch });
    expect(d.overridesFor('r1').length).toBe(1);
  });

  it('removes an override by kind (and optional key)', () => {
    const d = new DraftScene();
    d.addOverride({ kind: 'variable-binding-override', nodeId: 'r1', key: 'fills.0.color', binding: null });
    d.addOverride({ kind: 'variable-binding-override', nodeId: 'r1', key: 'strokes.0.color', binding: null });
    d.removeOverride('r1', 'variable-binding-override', 'fills.0.color');
    expect(d.overridesFor('r1').length).toBe(1);
  });

  it('records and reads virtual reparents', () => {
    const d = new DraftScene();
    d.setVirtualParent('realChild', 'draftContainer');
    expect(d.virtualParentOf('realChild')).toBe('draftContainer');
    expect(d.virtuallyReparentedChildrenOf('draftContainer')).toEqual(['realChild']);
    d.clearVirtualParent('realChild');
    expect(d.virtualParentOf('realChild')).toBeUndefined();
  });

  it('clear() empties everything', () => {
    const d = new DraftScene();
    d.addDraftNode(draftNodeOf('g1'));
    d.addOverride({ kind: 'layout-config-override', nodeId: 'r1', patch: null });
    d.setVirtualParent('r2', 'g1');
    d.clear();
    expect(d.ghostIds().size).toBe(0);
    expect(d.overridesFor('r1').length).toBe(0);
    expect(d.virtualParentOf('r2')).toBeUndefined();
  });

  it('handleRealNodeRemoved cascades: drops draft children, overrides, virtual reparents for that real id', () => {
    const d = new DraftScene();
    d.addDraftNode(draftNodeOf('g1', 'realParent'));
    d.addOverride({ kind: 'layout-config-override', nodeId: 'realParent', patch: null });
    d.setVirtualParent('realParent', 'someOtherParent');

    d.handleRealNodeRemoved('realParent');

    expect(d.ghostIds().has('g1')).toBe(false);           // ghost child cascaded
    expect(d.overridesFor('realParent').length).toBe(0);  // overrides dropped
    expect(d.virtualParentOf('realParent')).toBeUndefined(); // its reparent dropped
  });

  it('handleRealNodeRemoved invalidates the override-by-id cache', () => {
    const d = new DraftScene();
    d.addOverride({ kind: 'transform-override', nodeId: 'r1', patch: { x: 1 } });
    // Prime cache
    expect(d.overridesByNodeId().get('r1')?.length).toBe(1);
    d.handleRealNodeRemoved('r1');
    expect(d.overridesByNodeId().get('r1') ?? []).toEqual([]);
  });

  it('subscribe fires a single batched event per microtask cluster', async () => {
    const d = new DraftScene();
    const cb = vi.fn<(e: DraftEvent) => void>();
    d.subscribe(cb);
    d.addDraftNode(draftNodeOf('g1'));
    d.addDraftNode(draftNodeOf('g2'));
    expect(cb).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(cb).toHaveBeenCalledTimes(1);
    const evt = cb.mock.calls[0][0];
    expect([...evt.added].sort()).toEqual(['g1', 'g2']);
  });

  it('unsubscribe stops further callbacks', async () => {
    const d = new DraftScene();
    const cb = vi.fn();
    const off = d.subscribe(cb);
    off();
    d.addDraftNode(draftNodeOf('g1'));
    await Promise.resolve();
    expect(cb).not.toHaveBeenCalled();
  });
});
