import { describe, it, expect } from 'vitest';
import * as engine from '@repo/engine';
import { DraftScene } from '../../../../src/features/ai-preview/DraftScene';
import { applyOpToDraft } from '../../../../src/features/ai-preview/interpreter';
import type { SceneGraphLike, BaseNode } from '@repo/engine';

function fakeScene(nodes: BaseNode[]): SceneGraphLike {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return {
    getNode: (id) => byId.get(id),
    getChildIds: () => [],
    getDescendants: () => [],
    getRootIds: () => [],
  } as unknown as SceneGraphLike;
}

describe('interpreter — Group C (overrides)', () => {
  it('applyAutoLayout records layout-config-override per node id', () => {
    const d = new DraftScene();
    applyOpToDraft(
      { kind: 'applyAutoLayout', input: { nodeIds: ['a', 'b'], config: { direction: 'horizontal' } } },
      d, fakeScene([]),
    );
    expect(d.overridesFor('a').length).toBe(1);
    expect(d.overridesFor('a')[0].kind).toBe('layout-config-override');
    expect(d.overridesFor('b').length).toBe(1);
  });

  it('removeAutoLayout records layout-config-override with patch=null', () => {
    const d = new DraftScene();
    applyOpToDraft({ kind: 'removeAutoLayout', input: { nodeIds: ['a'] } }, d, fakeScene([]));
    const o = d.overridesFor('a')[0];
    expect(o.kind).toBe('layout-config-override');
    if (o.kind === 'layout-config-override') expect(o.patch).toBeNull();
  });

  it('toggleAutoLayout produces patch=null when node already has layout', () => {
    const a = { ...engine.createNode('frame') } as BaseNode;
    a.id = 'a';
    a.components.children = { layout: { direction: 'horizontal', spacing: 10 } as never };
    const d = new DraftScene();
    applyOpToDraft({ kind: 'toggleAutoLayout', input: { nodeIds: ['a'] } }, d, fakeScene([a]));
    const o = d.overridesFor('a')[0];
    if (o.kind === 'layout-config-override') expect(o.patch).toBeNull();
  });

  it('toggleAutoLayout produces a default-layout patch when node has none', () => {
    const a = { ...engine.createNode('frame'), id: 'a' };
    const d = new DraftScene();
    applyOpToDraft({ kind: 'toggleAutoLayout', input: { nodeIds: ['a'] } }, d, fakeScene([a as BaseNode]));
    const o = d.overridesFor('a')[0];
    if (o.kind === 'layout-config-override') expect(o.patch).not.toBeNull();
  });

  it('applyVariable records variable-binding-override with the binding', () => {
    const d = new DraftScene();
    applyOpToDraft(
      { kind: 'applyVariable', input: { nodeId: 'n1', variablePath: 'color.primary', variableSetId: 's1', target: { kind: 'fill', field: '0.color' } } },
      d, fakeScene([]),
    );
    const o = d.overridesFor('n1')[0];
    expect(o.kind).toBe('variable-binding-override');
  });

  it('clearVariableBinding records variable-binding-override with binding=null', () => {
    const d = new DraftScene();
    applyOpToDraft(
      { kind: 'clearVariableBinding', input: { nodeId: 'n1', target: { kind: 'fill', field: '0.color' } } },
      d, fakeScene([]),
    );
    const o = d.overridesFor('n1')[0];
    expect(o.kind).toBe('variable-binding-override');
    if (o.kind === 'variable-binding-override') expect(o.binding).toBeNull();
  });
});
