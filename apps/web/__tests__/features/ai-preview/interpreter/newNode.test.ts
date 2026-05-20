import { describe, it, expect } from 'vitest';
import * as engine from '@repo/engine';
import { DraftScene } from '../../../../src/features/ai-preview/DraftScene';
import { applyOpToDraft } from '../../../../src/features/ai-preview/interpreter';
import type { SceneGraphLike, BaseNode } from '@repo/engine';

function fakeScene(nodes: BaseNode[]): SceneGraphLike {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return {
    getNode: (id) => byId.get(id),
    getChildIds: (pid) => nodes.filter((n) => n.parentId === pid).map((n) => n.id),
    getDescendants: (id) => {
      const out: BaseNode[] = [];
      const walk = (p: string) => {
        for (const c of nodes.filter((n) => n.parentId === p)) { out.push(c); walk(c.id); }
      };
      walk(id);
      return out;
    },
    getRootIds: () => nodes.filter((n) => n.parentId === null).map((n) => n.id),
  } as unknown as SceneGraphLike;
}

describe('interpreter — Group A (newNode)', () => {
  it('insertNode adds a draft node with parentIsReal derived from main scene', () => {
    const d = new DraftScene();
    const mainParent = engine.createNode('frame');
    const scene = fakeScene([mainParent]);
    applyOpToDraft(
      { kind: 'insertNode', input: { parentId: mainParent.id, node: { type: 'rect' } } },
      d, scene,
    );
    const ghosts = [...d.snapshot().nodes.values()];
    expect(ghosts.length).toBe(1);
    expect(ghosts[0].node.type).toBe('rect');
    expect(ghosts[0].node.parentId).toBe(mainParent.id);
    expect(ghosts[0].parentIsReal).toBe(true);
  });

  it('insertNode with missing real parent marks parentIsReal=false but still places the node', () => {
    const d = new DraftScene();
    const scene = fakeScene([]);
    applyOpToDraft(
      { kind: 'insertNode', input: { parentId: 'missing', node: { type: 'rect' } } },
      d, scene,
    );
    const ghosts = [...d.snapshot().nodes.values()];
    expect(ghosts[0].parentIsReal).toBe(false);
  });

  it('addVariant: clones the default variant of a ComponentSet and reparents the clone to the set', () => {
    const set = { ...engine.createNode('frame'), id: 'set', name: 'btn', components: { ...engine.createNode('frame').components, componentSet: { defaultVariantId: 'v1' } } };
    const v1 = { ...engine.createNode('frame'), id: 'v1', parentId: 'set', name: 'Default', components: { ...engine.createNode('frame').components, component: { isComponent: true } } };
    const scene = fakeScene([set as BaseNode, v1 as BaseNode]);
    const d = new DraftScene();
    applyOpToDraft({ kind: 'addVariant', input: { setId: 'set' } }, d, scene);
    const ghosts = [...d.snapshot().nodes.values()];
    expect(ghosts.length).toBeGreaterThanOrEqual(1);
    expect(ghosts[0].node.parentId).toBe('set');
  });

  it('createInstance produces an instance ghost referencing the main component', () => {
    const d = new DraftScene();
    const scene = fakeScene([]);
    applyOpToDraft(
      { kind: 'createInstance', input: { componentSetId: 'set', position: { x: 100, y: 50 } } },
      d, scene,
    );
    const ghost = [...d.snapshot().nodes.values()][0];
    expect(ghost.node.type).toBe('frame');
    expect(ghost.node.components.instance).toBeTruthy();
    expect(ghost.node.components.instance?.mainComponentId).toBe('set');
    expect(ghost.node.components.transform.x).toBe(100);
    expect(ghost.node.components.transform.y).toBe(50);
  });

  it('createComponent builds a ghost componentSet and reparents source nodes inside it', () => {
    const a = { ...engine.createNode('rect'), id: 'a', parentId: null };
    const scene = fakeScene([a as BaseNode]);
    const d = new DraftScene();
    applyOpToDraft({ kind: 'createComponent', input: { nodeIds: ['a'] } }, d, scene);
    const ghosts = [...d.snapshot().nodes.values()];
    const setGhost = ghosts.find((g) => g.node.components.componentSet);
    expect(setGhost).toBeTruthy();
    expect(d.virtualParentOf('a')).toBe(setGhost!.node.id);
  });
});
