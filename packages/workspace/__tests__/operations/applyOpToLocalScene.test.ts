import { describe, it, expect, vi } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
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

    it('insertNode threads node.name onto the ghost so the preview label matches', () => {
      const graph = createStandaloneSceneGraph();
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        { kind: 'insertNode', input: { parentId: null, node: { type: 'rect', name: 'Hero' } } },
        localScene,
        graph,
      );

      const ghost = localScene.getNode([...localScene.ghostIds()][0]!)!;
      expect(ghost.name).toBe('Hero');
    });

    it('insertNode places the ghost at the requested numeric index among real siblings', () => {
      const graph = createStandaloneSceneGraph();
      const parent = createNode('frame');
      graph.addNode(parent);
      const a = createNode('rect');
      const b = createNode('rect');
      const c = createNode('rect');
      graph.addNode(a, parent.id);
      graph.addNode(b, parent.id);
      graph.addNode(c, parent.id);

      const localScene = new LocalScene(graph);
      applyOpToLocalScene(
        { kind: 'insertNode', input: { parentId: parent.id, node: { type: 'rect' }, index: 1 } },
        localScene,
        graph,
      );

      const merged = localScene.getEffectiveChildEntries(parent.id);
      const ghostId = [...localScene.ghostIds()][0]!;
      const ghostPos = merged.findIndex((e) => e.id === ghostId);
      expect(ghostPos).toBe(1);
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
      const variantBase = createNode('frame');
      const variant = {
        ...variantBase,
        components: { ...variantBase.components, component: { isComponent: true as const } },
      };
      graph.addNode(variant);
      const setBase = createNode('frame');
      const set = {
        ...setBase,
        components: { ...setBase.components, componentSet: { defaultVariantId: variant.id } },
      };
      graph.addNode(set);
      graph.moveNode(variant.id, set.id);

      const localScene = new LocalScene(graph);
      applyOpToLocalScene(
        { kind: 'createInstance', input: { componentSetId: set.id, position: { x: 100, y: 50 } } },
        localScene,
        graph,
      );

      const ghostId = [...localScene.ghostIds()][0]!;
      const ghost = localScene.getNode(ghostId)!;
      expect(ghost.type).toBe('frame');
      expect(ghost.components.instance).toBeTruthy();
      expect(ghost.components.instance?.mainComponentId).toBe(set.id);
      // When variantId is omitted, the ghost resolves it from the set's
      // defaultVariantId — matches real createInstance semantics.
      expect(ghost.components.instance?.activeVariantId).toBe(variant.id);
      expect(ghost.components.transform.x).toBe(100);
      expect(ghost.components.transform.y).toBe(50);
    });

    it('createInstance no-ops with a warning when the componentSet is missing', () => {
      const graph = createStandaloneSceneGraph();
      const localScene = new LocalScene(graph);
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      applyOpToLocalScene(
        { kind: 'createInstance', input: { componentSetId: 'missing', position: { x: 0, y: 0 } } },
        localScene,
        graph,
      );

      expect(localScene.size().ghosts).toBe(0);
      expect(warnSpy).toHaveBeenCalled();
      warnSpy.mockRestore();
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
      // The ghost set's defaultVariantId points at the source — never at
      // the set's own id (the bug the createInstance fix called out).
      const setGhost = localScene.getNode(setGhostId!)!;
      expect(setGhost.components.componentSet?.defaultVariantId).toBe(a.id);
      // 'a' is virtually reparented into the ghost set.
      expect(localScene.isReparented(a.id)).toBe(true);
      expect(localScene.getEffectiveParentId(a.id)).toBe(setGhostId);
    });

    it('createComponent no-ops with a warning on empty nodeIds (no valid default variant)', () => {
      const graph = createStandaloneSceneGraph();
      const localScene = new LocalScene(graph);
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      applyOpToLocalScene({ kind: 'createComponent', input: { nodeIds: [] } }, localScene, graph);

      expect(localScene.size().ghosts).toBe(0);
      expect(warnSpy).toHaveBeenCalled();
      warnSpy.mockRestore();
    });

    it('createInstance world-drop: instance parented into the frame containing the world point, with local coords', () => {
      const graph = createStandaloneSceneGraph();
      // Real frame at world (50, 50) → (250, 250).
      const frame = createNode('frame', { transform: { x: 50, y: 50, width: 200, height: 200 } });
      graph.addNode(frame);
      // ComponentSet + variant elsewhere — outside the drop target.
      const variantBase = createNode('frame');
      const variant = {
        ...variantBase,
        components: { ...variantBase.components, component: { isComponent: true as const } },
      };
      graph.addNode(variant);
      const setBase = createNode('frame', { transform: { x: 500, y: 500, width: 100, height: 100 } });
      const set = {
        ...setBase,
        components: { ...setBase.components, componentSet: { defaultVariantId: variant.id } },
      };
      graph.addNode(set);
      graph.moveNode(variant.id, set.id);

      const localScene = new LocalScene(graph);
      // Drop at world point (150, 100) — inside `frame` (which is the only
      // non-componentSet/non-component candidate). Local coords should be
      // (100, 50) after subtracting frame's world offset.
      applyOpToLocalScene(
        { kind: 'createInstance', input: { componentSetId: set.id, position: { x: 150, y: 100 } } },
        localScene,
        graph,
      );

      const ghostId = [...localScene.ghostIds()][0]!;
      const ghost = localScene.getNode(ghostId)!;
      expect(ghost.parentId).toBe(frame.id);
      expect(ghost.components.transform.x).toBe(100);
      expect(ghost.components.transform.y).toBe(50);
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

    it('moveNode reparents a real node onto a real parent (ghost claim)', () => {
      const graph = createStandaloneSceneGraph();
      const a = createNode('rect');
      const b = createNode('frame');
      graph.addNode(a);
      graph.addNode(b);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene({ kind: 'moveNode', input: { nodeId: a.id, newParentId: b.id } }, localScene, graph);

      expect(localScene.isReparented(a.id)).toBe(true);
      expect(localScene.getEffectiveParentId(a.id)).toBe(b.id);
      // Real graph untouched.
      expect(graph.getNode(a.id)!.parentId).toBe(null);
    });

    it('moveNode reparents a real node onto the root (null parent)', () => {
      const graph = createStandaloneSceneGraph();
      const parent = createNode('frame');
      const child = createNode('rect');
      graph.addNode(parent);
      graph.addNode(child, parent.id);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene({ kind: 'moveNode', input: { nodeId: child.id, newParentId: null } }, localScene, graph);

      expect(localScene.getEffectiveParentId(child.id)).toBe(null);
      expect(localScene.getEffectiveChildEntries(null).map((e) => e.id)).toContain(child.id);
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

  describe('9a — updateComponent ghost (override)', () => {
    it('updateComponent overrides the named component so the effective node reads the patch', () => {
      const graph = createStandaloneSceneGraph();
      const rect = createNode('rect', { transform: { x: 10, y: 10, width: 50, height: 50 } });
      graph.addNode(rect);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        { kind: 'updateComponent', input: { nodeId: rect.id, key: 'transform', patch: { x: 100 } } },
        localScene,
        graph,
      );

      expect(localScene.isOverridden(rect.id)).toBe(true);
      const eff = localScene.getEffectiveNode(rect.id)!;
      expect(eff.components.transform.x).toBe(100);
      // Untouched fields survive the merge.
      expect(eff.components.transform.y).toBe(10);
      // Real node is never mutated.
      expect(graph.getNode(rect.id)!.components.transform.x).toBe(10);
    });

    it('updateComponent no-ops on a missing node', () => {
      const graph = createStandaloneSceneGraph();
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        { kind: 'updateComponent', input: { nodeId: 'missing', key: 'transform', patch: { x: 1 } } },
        localScene,
        graph,
      );

      expect(localScene.isEmpty()).toBe(true);
    });
  });

  describe('9b — collection-item ghosts (override)', () => {
    const solidFill = (r: number) => ({
      paint: { type: 'solid' as const, color: { r, g: 0, b: 0, a: 1 } },
      opacity: 1,
      visible: true,
    });

    it('insertCollectionItem appends to the effective fills array without touching the real node', () => {
      const graph = createStandaloneSceneGraph();
      const rect = createNode('rect', { fills: { fills: [solidFill(1)] } });
      graph.addNode(rect);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        { kind: 'insertCollectionItem', input: { nodeId: rect.id, collection: 'fills', item: solidFill(0.5) } },
        localScene,
        graph,
      );

      const eff = localScene.getEffectiveNode(rect.id)!;
      expect(eff.components.fills?.fills).toHaveLength(2);
      // Real node untouched.
      expect(graph.getNode(rect.id)!.components.fills?.fills).toHaveLength(1);
    });

    it('insertCollectionItem honors the explicit index', () => {
      const graph = createStandaloneSceneGraph();
      const rect = createNode('rect', { fills: { fills: [solidFill(1), solidFill(0)] } });
      graph.addNode(rect);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        { kind: 'insertCollectionItem', input: { nodeId: rect.id, collection: 'fills', item: solidFill(0.25), index: 1 } },
        localScene,
        graph,
      );

      const fills = localScene.getEffectiveNode(rect.id)!.components.fills!.fills;
      expect(fills).toHaveLength(3);
      expect((fills[1]!.paint as { color: { r: number } }).color.r).toBe(0.25);
    });

    it('updateCollectionItem patches a single item by index', () => {
      const graph = createStandaloneSceneGraph();
      const rect = createNode('rect', { fills: { fills: [solidFill(1), solidFill(0)] } });
      graph.addNode(rect);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        { kind: 'updateCollectionItem', input: { nodeId: rect.id, collection: 'fills', index: 0, patch: { opacity: 0.2 } } },
        localScene,
        graph,
      );

      const fills = localScene.getEffectiveNode(rect.id)!.components.fills!.fills;
      expect(fills[0]!.opacity).toBe(0.2);
      expect(fills[1]!.opacity).toBe(1);
    });

    it('removeCollectionItem drops the item at the index', () => {
      const graph = createStandaloneSceneGraph();
      const rect = createNode('rect', { fills: { fills: [solidFill(1), solidFill(0)] } });
      graph.addNode(rect);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        { kind: 'removeCollectionItem', input: { nodeId: rect.id, collection: 'fills', index: 0 } },
        localScene,
        graph,
      );

      const fills = localScene.getEffectiveNode(rect.id)!.components.fills!.fills;
      expect(fills).toHaveLength(1);
      expect((fills[0]!.paint as { color: { r: number } }).color.r).toBe(0);
    });

    it('collection-item ops no-op on a missing node', () => {
      const graph = createStandaloneSceneGraph();
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        { kind: 'insertCollectionItem', input: { nodeId: 'missing', collection: 'fills', item: solidFill(1) } },
        localScene,
        graph,
      );

      expect(localScene.isEmpty()).toBe(true);
    });
  });

  describe('9d — removeNode ghost (hide)', () => {
    it('removeNode hides each real id from the effective view', () => {
      const graph = createStandaloneSceneGraph();
      const parent = createNode('frame');
      const a = createNode('rect');
      const b = createNode('rect');
      graph.addNode(parent);
      graph.addNode(a, parent.id);
      graph.addNode(b, parent.id);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene({ kind: 'removeNode', input: { nodeIds: [a.id, b.id] } }, localScene, graph);

      expect(localScene.isHidden(a.id)).toBe(true);
      expect(localScene.isHidden(b.id)).toBe(true);
      expect(localScene.getEffectiveNode(a.id)).toBeUndefined();
      const childIds = localScene.getEffectiveChildEntries(parent.id).map((e) => e.id);
      expect(childIds).not.toContain(a.id);
      expect(childIds).not.toContain(b.id);
      // Real graph untouched.
      expect(graph.getNode(a.id)).toBeTruthy();
    });

    it('removeNode no-ops on missing ids', () => {
      const graph = createStandaloneSceneGraph();
      const localScene = new LocalScene(graph);

      applyOpToLocalScene({ kind: 'removeNode', input: { nodeIds: ['missing'] } }, localScene, graph);

      expect(localScene.isEmpty()).toBe(true);
    });
  });

  describe('9e — reorderChildren ghost (reorder)', () => {
    it('reorderChildren sorts the merged children to the requested order', () => {
      const graph = createStandaloneSceneGraph();
      const parent = createNode('frame');
      const a = createNode('rect');
      const b = createNode('rect');
      const c = createNode('rect');
      graph.addNode(parent);
      graph.addNode(a, parent.id);
      graph.addNode(b, parent.id);
      graph.addNode(c, parent.id);
      const localScene = new LocalScene(graph);

      // Reverse the order.
      applyOpToLocalScene(
        { kind: 'reorderChildren', input: { parentId: parent.id, orderedChildIds: [c.id, b.id, a.id] } },
        localScene,
        graph,
      );

      const merged = localScene.getEffectiveChildEntries(parent.id).map((e) => e.id);
      expect(merged).toEqual([c.id, b.id, a.id]);
      // Real graph order is untouched.
      expect(graph.getChildIds(parent.id)).toEqual([a.id, b.id, c.id]);
    });

    it('reorderChildren no-ops on an empty order', () => {
      const graph = createStandaloneSceneGraph();
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        { kind: 'reorderChildren', input: { parentId: null, orderedChildIds: [] } },
        localScene,
        graph,
      );

      expect(localScene.isEmpty()).toBe(true);
    });
  });

  describe('9f — auto-layout + variable-binding ghosts', () => {
    it('applyAutoLayout overrides a host frame children.layout', () => {
      const graph = createStandaloneSceneGraph();
      const frame = createNode('frame');
      graph.addNode(frame);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene({ kind: 'applyAutoLayout', input: { nodeIds: [frame.id] } }, localScene, graph);

      const eff = localScene.getEffectiveNode(frame.id)!;
      expect(eff.components.children?.layout).toBeTruthy();
      expect(eff.components.children?.layout?.mode).toBeTruthy();
      // Real node untouched.
      expect(graph.getNode(frame.id)!.components.children?.layout ?? null).toBe(null);
    });

    it('applyAutoLayout merges a config override onto the default layout', () => {
      const graph = createStandaloneSceneGraph();
      const frame = createNode('frame');
      graph.addNode(frame);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        { kind: 'applyAutoLayout', input: { nodeIds: [frame.id], config: { gap: 24 } } },
        localScene,
        graph,
      );

      expect(localScene.getEffectiveNode(frame.id)!.components.children?.layout?.gap).toBe(24);
    });

    it('removeAutoLayout clears children.layout to null on a host frame', () => {
      const graph = createStandaloneSceneGraph();
      const frame = createNode('frame', { children: { layout: { mode: 'horizontal' } as never } });
      graph.addNode(frame);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene({ kind: 'removeAutoLayout', input: { nodeIds: [frame.id] } }, localScene, graph);

      expect(localScene.getEffectiveNode(frame.id)!.components.children?.layout ?? null).toBe(null);
    });

    it('toggleAutoLayout adds layout when none, removes it when present', () => {
      const graph = createStandaloneSceneGraph();
      const bare = createNode('frame');
      const layouted = createNode('frame', { children: { layout: { mode: 'horizontal' } as never } });
      graph.addNode(bare);
      graph.addNode(layouted);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene({ kind: 'toggleAutoLayout', input: { nodeIds: [bare.id] } }, localScene, graph);
      applyOpToLocalScene({ kind: 'toggleAutoLayout', input: { nodeIds: [layouted.id] } }, localScene, graph);

      expect(localScene.getEffectiveNode(bare.id)!.components.children?.layout).toBeTruthy();
      expect(localScene.getEffectiveNode(layouted.id)!.components.children?.layout ?? null).toBe(null);
    });

    it('applyVariable / clearVariableBinding are intentional no-ops (no store access, binding metadata is invisible)', () => {
      const graph = createStandaloneSceneGraph();
      const rect = createNode('rect');
      graph.addNode(rect);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        { kind: 'applyVariable', input: { nodeId: rect.id, variablePath: 'color.primary', variableSetId: 's1', target: { kind: 'fill', field: '0.color' } } },
        localScene,
        graph,
      );
      applyOpToLocalScene(
        { kind: 'clearVariableBinding', input: { nodeId: rect.id, target: { kind: 'fill', field: '0.color' } } },
        localScene,
        graph,
      );

      expect(localScene.isEmpty()).toBe(true);
    });
  });

  describe('9g — setTextContent + convertNodeType ghosts', () => {
    it('setTextContent overrides the text component with a fresh fragment, leaving the real doc untouched', () => {
      const graph = createStandaloneSceneGraph();
      const text = createNode('text');
      graph.addNode(text);
      const realDoc = graph.getNode(text.id)!.components.text!.doc;
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        { kind: 'setTextContent', input: { nodeId: text.id, text: 'Hello ghost' } },
        localScene,
        graph,
      );

      const eff = localScene.getEffectiveNode(text.id)!;
      const ghostFragment = eff.components.text!.doc;
      // The override carries a NEW fragment, not the real node's one.
      expect(ghostFragment).not.toBe(realDoc);
      expect(ghostFragment.toString()).toContain('Hello ghost');
      // Real fragment is not mutated.
      expect(graph.getNode(text.id)!.components.text!.doc).toBe(realDoc);
    });

    it('setTextContent no-ops on a non-text node', () => {
      const graph = createStandaloneSceneGraph();
      const rect = createNode('rect');
      graph.addNode(rect);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        { kind: 'setTextContent', input: { nodeId: rect.id, text: 'nope' } },
        localScene,
        graph,
      );

      expect(localScene.isEmpty()).toBe(true);
    });

    it('convertNodeType is an intentional no-op (type is not a component; patch cannot carry it)', () => {
      const graph = createStandaloneSceneGraph();
      const frame = createNode('frame');
      graph.addNode(frame);
      const localScene = new LocalScene(graph);

      applyOpToLocalScene(
        { kind: 'convertNodeType', input: { nodeIds: [frame.id], targetType: 'section' } },
        localScene,
        graph,
      );

      expect(localScene.isEmpty()).toBe(true);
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
