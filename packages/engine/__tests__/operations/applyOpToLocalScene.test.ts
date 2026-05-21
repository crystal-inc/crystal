import { describe, it, expect, vi } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { LocalScene } from '../../src/scene/LocalScene';
import { applyOpToLocalScene } from '../../src/operations/applyOpToLocalScene';

describe('applyOpToLocalScene', () => {
  describe('Group A — new ghost node insertions', () => {
    it('insertNode adds a ghost to LocalScene with parent id from the op', () => {
      const graph = createStandaloneSceneGraph();
      const parent = createNode('frame');
      graph.addNode(parent);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        { kind: 'insertNode', input: { parentId: parent.id, node: { type: 'rect' } } },
        localScene,
        graph,
      );

      expect(localScene.size().ghosts).toBe(1);
      const ghostId = [...localScene.ghostIds()][0]!;
      const ghost = localScene.getNode(ghostId)!;
      expect(ghost.type).toBe('rect');
      expect(ghost.parentId).toBe(parent.id);
    });

    it('insertNode still places the ghost even when the real parent is missing', () => {
      const graph = createStandaloneSceneGraph();
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        { kind: 'insertNode', input: { parentId: 'missing', node: { type: 'rect' } } },
        localScene,
        graph,
      );

      const ghostId = [...localScene.ghostIds()][0]!;
      expect(localScene.getNode(ghostId)!.parentId).toBe('missing');
    });

    it('addVariant clones the default variant of a ComponentSet and reparents the clone to the set', () => {
      const graph = createStandaloneSceneGraph();
      const variantBase = createNode('frame');
      const variant = {
        ...variantBase,
        name: 'Default',
        components: { ...variantBase.components, component: { isComponent: true as const } },
      };
      graph.addNode(variant);
      const setBase = createNode('frame');
      const set = {
        ...setBase,
        name: 'btn',
        components: { ...setBase.components, componentSet: { defaultVariantId: variant.id } },
      };
      graph.addNode(set);
      // Move variant under set so addVariant can clone the subtree.
      graph.moveNode(variant.id, set.id);

      const localScene = new LocalScene(graph);
      applyOpToLocalScene({ kind: 'addVariant', input: { setId: set.id } }, localScene, graph);

      expect(localScene.size().ghosts).toBeGreaterThanOrEqual(1);
      const firstGhost = localScene.getNode([...localScene.ghostIds()][0]!)!;
      expect(firstGhost.parentId).toBe(set.id);
    });

    it('createInstance produces an instance ghost referencing the main component', () => {
      const graph = createStandaloneSceneGraph();
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        { kind: 'createInstance', input: { componentSetId: 'set', position: { x: 100, y: 50 } } },
        localScene,
        graph,
      );

      const ghostId = [...localScene.ghostIds()][0]!;
      const ghost = localScene.getNode(ghostId)!;
      expect(ghost.type).toBe('frame');
      expect(ghost.components.instance).toBeTruthy();
      expect(ghost.components.instance?.mainComponentId).toBe('set');
      expect(ghost.components.transform.x).toBe(100);
      expect(ghost.components.transform.y).toBe(50);
    });

    it('createComponent builds a ghost componentSet and virtually reparents source nodes into it', () => {
      const graph = createStandaloneSceneGraph();
      const a = createNode('rect');
      graph.addNode(a);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene({ kind: 'createComponent', input: { nodeIds: [a.id] } }, localScene, graph);

      const setGhostId = [...localScene.ghostIds()].find((id) =>
        localScene.getNode(id)?.components.componentSet,
      );
      expect(setGhostId).toBeTruthy();
      // 'a' is virtually reparented into the ghost set.
      expect(localScene.isReparented(a.id)).toBe(true);
      expect(localScene.getEffectiveParentId(a.id)).toBe(setGhostId);
    });
  });

  describe('Group B — structural reparent', () => {
    it('wrapInContainer creates a ghost frame and virtually reparents targets into it', () => {
      const graph = createStandaloneSceneGraph();
      const a = createNode('rect');
      const b = createNode('rect');
      graph.addNode(a);
      graph.addNode(b);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene({ kind: 'wrapInContainer', input: { nodeIds: [a.id, b.id] } }, localScene, graph);

      expect(localScene.size().ghosts).toBe(1);
      const containerId = [...localScene.ghostIds()][0]!;
      expect(localScene.getEffectiveParentId(a.id)).toBe(containerId);
      expect(localScene.getEffectiveParentId(b.id)).toBe(containerId);
    });

    it('moveNode is a no-op (real-node reparent is out of scope)', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const graph = createStandaloneSceneGraph();
      const a = createNode('rect');
      const b = createNode('frame');
      graph.addNode(a);
      graph.addNode(b);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene({ kind: 'moveNode', input: { nodeId: a.id, newParentId: b.id } }, localScene, graph);

      expect(localScene.isEmpty()).toBe(true);
      expect(warn).toHaveBeenCalled();
      warn.mockRestore();
    });

    it('detachInstance is a no-op (real-node override is out of scope)', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const graph = createStandaloneSceneGraph();
      const inst = createNode('frame');
      graph.addNode(inst);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene({ kind: 'detachInstance', input: { instanceId: inst.id } }, localScene, graph);

      expect(localScene.isEmpty()).toBe(true);
      expect(warn).toHaveBeenCalled();
      warn.mockRestore();
    });
  });

  describe('Group C — real-node overrides (out-of-scope)', () => {
    const cases = [
      { kind: 'applyAutoLayout', input: { nodeIds: ['a'], config: { direction: 'horizontal' } } },
      { kind: 'removeAutoLayout', input: { nodeIds: ['a'] } },
      { kind: 'toggleAutoLayout', input: { nodeIds: ['a'] } },
      { kind: 'applyVariable', input: { nodeId: 'n1', variablePath: 'color.primary', variableSetId: 's1', target: { kind: 'fill', field: '0.color' } } },
      { kind: 'clearVariableBinding', input: { nodeId: 'n1', target: { kind: 'fill', field: '0.color' } } },
    ] as const;

    it.each(cases)('$kind does not mutate LocalScene', (op) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const graph = createStandaloneSceneGraph();
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(op as never, localScene, graph);

      expect(localScene.isEmpty()).toBe(true);
      expect(warn).toHaveBeenCalled();
      warn.mockRestore();
    });
  });

  describe('Group D — invisible lock ops', () => {
    it.each(['setEscapeLock', 'setEnterLock', 'clearLocks'] as const)('%s does not mutate LocalScene', (kind) => {
      const graph = createStandaloneSceneGraph();
      const localScene = new LocalScene(graph);
      const op = kind === 'clearLocks'
        ? { kind, input: { nodeId: 'n1' } }
        : { kind, input: { nodeId: 'n1', parentId: 'p1' } };

      applyOpToLocalScene(op as never, localScene, graph);

      expect(localScene.isEmpty()).toBe(true);
    });
  });

  describe('Group E — web-orchestration kinds (warn + drop in v1)', () => {
    const cases = [
      {
        kind: 'insertNodeAtPoint',
        input: { worldX: 10, worldY: 20, node: { type: 'rect' } },
      },
      {
        kind: 'createPresetFrame',
        input: {
          preset: { name: 'iPhone 15', width: 393, height: 852 },
          position: { x: 0, y: 0 },
        },
      },
      { kind: 'unwrapContainer', input: { nodeIds: ['a'] } },
      { kind: 'convertNodeType', input: { nodeIds: ['a'], targetType: 'section' } },
    ] as const;

    it.each(cases)('$kind is silently dropped (warn-only) in v1', (op) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const graph = createStandaloneSceneGraph();
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(op as never, localScene, graph);

      expect(localScene.isEmpty()).toBe(true);
      expect(warn).toHaveBeenCalled();
      warn.mockRestore();
    });
  });
});
