import { describe, it, expect } from 'vitest';
import * as engine from '@repo/engine';
import { LocalScene } from '@repo/engine/scene';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { BaseNode } from '@repo/engine';
import { DraftScene } from '../../../../src/features/ai-preview/DraftScene';
import { applyOpToDraft } from '../../../../src/features/ai-preview/interpreter/applyOpToDraft';

function fakeScene(nodes: BaseNode[]): SceneGraphLike {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return {
    getNode: (id) => byId.get(id),
    getChildIds: (pid) => nodes.filter((n) => n.parentId === pid).map((n) => n.id),
    getChildEntries: (pid) => nodes
      .filter((n) => n.parentId === pid)
      .map((n, i) => ({ id: n.id, index: String(i) })),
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
  it('insertNode adds a ghost to LocalScene with parent id from operation', () => {
    const d = new DraftScene();
    const mainParent = engine.createNode('frame');
    const scene = fakeScene([mainParent]);
    const localScene = new LocalScene(scene);
    applyOpToDraft(
      { kind: 'insertNode', input: { parentId: mainParent.id, node: { type: 'rect' } } },
      d, localScene, scene,
    );
    expect(localScene.size().ghosts).toBe(1);
    const ghostId = [...localScene.ghostIds()][0];
    const ghost = localScene.getNode(ghostId)!;
    expect(ghost.type).toBe('rect');
    expect(ghost.parentId).toBe(mainParent.id);
    expect(d.has(ghostId)).toBe(true);
  });

  it('insertNode still places the ghost even with missing real parent', () => {
    const d = new DraftScene();
    const scene = fakeScene([]);
    const localScene = new LocalScene(scene);
    applyOpToDraft(
      { kind: 'insertNode', input: { parentId: 'missing', node: { type: 'rect' } } },
      d, localScene, scene,
    );
    const ghostId = [...localScene.ghostIds()][0];
    expect(localScene.getNode(ghostId)!.parentId).toBe('missing');
  });

  it('addVariant: clones the default variant of a ComponentSet and reparents the clone to the set', () => {
    const set = { ...engine.createNode('frame'), id: 'set', name: 'btn', components: { ...engine.createNode('frame').components, componentSet: { defaultVariantId: 'v1' } } };
    const v1 = { ...engine.createNode('frame'), id: 'v1', parentId: 'set', name: 'Default', components: { ...engine.createNode('frame').components, component: { isComponent: true } } };
    const scene = fakeScene([set as BaseNode, v1 as BaseNode]);
    const d = new DraftScene();
    const localScene = new LocalScene(scene);
    applyOpToDraft({ kind: 'addVariant', input: { setId: 'set' } }, d, localScene, scene);
    expect(localScene.size().ghosts).toBeGreaterThanOrEqual(1);
    // First ghost cloned from the default variant is reparented to the set.
    const firstGhost = localScene.getNode([...localScene.ghostIds()][0])!;
    expect(firstGhost.parentId).toBe('set');
  });

  it('createInstance produces an instance ghost referencing the main component', () => {
    const d = new DraftScene();
    const scene = fakeScene([]);
    const localScene = new LocalScene(scene);
    applyOpToDraft(
      { kind: 'createInstance', input: { componentSetId: 'set', position: { x: 100, y: 50 } } },
      d, localScene, scene,
    );
    const ghostId = [...localScene.ghostIds()][0];
    const ghost = localScene.getNode(ghostId)!;
    expect(ghost.type).toBe('frame');
    expect(ghost.components.instance).toBeTruthy();
    expect(ghost.components.instance?.mainComponentId).toBe('set');
    expect(ghost.components.transform.x).toBe(100);
    expect(ghost.components.transform.y).toBe(50);
  });

  it('createComponent builds a ghost componentSet and virtually reparents source nodes into it', () => {
    const a = { ...engine.createNode('rect'), id: 'a', parentId: null };
    const scene = fakeScene([a as BaseNode]);
    const d = new DraftScene();
    const localScene = new LocalScene(scene);
    applyOpToDraft({ kind: 'createComponent', input: { nodeIds: ['a'] } }, d, localScene, scene);
    const setGhostId = [...localScene.ghostIds()].find((id) =>
      localScene.getNode(id)?.components.componentSet,
    );
    expect(setGhostId).toBeTruthy();
    // 'a' is virtually reparented into the ghost set.
    expect(localScene.isReparented('a')).toBe(true);
    expect(localScene.getEffectiveParentId('a')).toBe(setGhostId);
  });
});
