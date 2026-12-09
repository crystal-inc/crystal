import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderWithDoc } from '../../../_test-utils';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { insertNode } from '@/features/editor/core/operations/insertNode';
import { wrapInContainer } from '@/features/editor/core/operations/wrapInContainer';
import { createComponent } from '@/features/editor/core/operations/component-nodes/createComponent';
import { addVariant } from '@/features/editor/core/operations/component-nodes/addVariant';
import { createInstance } from '@/features/editor/core/operations/component-nodes/createInstance';
import { detachInstance } from '@/features/editor/core/operations/component-nodes/detachInstance';
import { hasComponent } from '@repo/engine/nodes';
import { convertNodeType } from '@repo/engine/operations';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';

// Partial mock: every engine operation stays REAL (pass-through) except
// `convertNodeType`, which is wrapped in a spy so a single test can force it
// to fail. Frame and group share identical parenting rules, so a group→frame
// conversion can never fail through real graph state — the createComponent
// guard is only reachable via this spy.
vi.mock('@repo/engine/operations', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@repo/engine/operations')>();
  return { ...actual, convertNodeType: vi.fn(actual.convertNodeType) };
});

beforeEach(() => {
  useSceneStore.setState({ graph: null } as any);
});

afterEach(() => {
  useSceneStore.setState({ graph: null } as any);
});

describe('component-nodes (canonical)', () => {
  it('undoes component creation without also undoing a preceding rotation or move', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    const graph = page.sceneGraph;
    useSceneStore.setState({ graph } as any);
    const inserted = await insertNode({
      parentId: null,
      node: {
        type: 'rect',
        components: {
          transform: { x: 0, y: 0, width: 100, height: 60, rotation: 0 },
        },
      } as never,
    });
    const id = inserted.data!.nodeId;
    await runWorkspaceAction(doc, 'Move', () =>
      graph.updateComponent(id, 'transform', { x: 80 }),
    );
    await runWorkspaceAction(doc, 'Rotate', () =>
      graph.updateComponent(id, 'transform', { rotation: 30 }),
    );

    const component = await createComponent({ nodeIds: [id] });
    expect(component.ok).toBe(true);
    expect(doc.undo.peekUndoLabel()).toBe('Create component');
    await doc.undo.undoAsync();
    expect(graph.getNode(component.data!.setId)).toBeUndefined();
    expect(graph.getNode(id)?.components.transform).toMatchObject({
      x: 80,
      rotation: 30,
    });
    expect(doc.undo.peekUndoLabel()).toBe('Rotate');
    await doc.undo.undoAsync();
    expect(graph.getNode(id)?.components.transform).toMatchObject({
      x: 80,
      rotation: 0,
    });
    expect(doc.undo.peekUndoLabel()).toBe('Move');
  });

  it('createComponent wraps a single frame into a componentSet with one variant', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as any);

    const f = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        components: {
          transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        },
      } as never,
    });
    expect(f.ok).toBe(true);

    const r = await createComponent({ nodeIds: [f.data!.nodeId] });
    expect(r.ok).toBe(true);
    expect(r.data?.setId).toBeDefined();

    const set = page.sceneGraph.getNode(r.data!.setId)!;
    expect(set).toBeDefined();
    expect(hasComponent(set, 'componentSet')).toBe(true);
    expect(r.data!.variantIds.length).toBe(1);
  });

  it('createComponent converts a single GROUP to a frame variant (children preserved, one undo entry)', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as any);

    // A rect wrapped in a group — the group is the single container we componentize.
    const rect = await insertNode({
      parentId: null,
      node: {
        type: 'rect',
        components: {
          transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
        },
      } as never,
    });
    const grp = await wrapInContainer({
      nodeIds: [rect.data!.nodeId],
      type: 'group',
    });
    expect(grp.ok).toBe(true);
    expect(page.sceneGraph.getNode(grp.data!.containerId)!.type).toBe('group');

    const baseline = doc.undo.undoStackLength;
    const r = await createComponent({ nodeIds: [grp.data!.containerId] });
    expect(r.ok).toBe(true);

    // The variant (the formerly-group node) is now a FRAME, not a group — a
    // componentSet variant must be a frame (convertNodeType flipped it in place).
    const variantId = r.data!.variantIds[0]!;
    const variant = page.sceneGraph.getNode(variantId)!;
    expect(variant.type).toBe('frame');
    // Children preserved: the original rect is still the variant's child.
    expect(page.sceneGraph.getChildIds(variantId)).toContain(rect.data!.nodeId);
    expect(
      page.sceneGraph.getNode(rect.data!.nodeId)!.components.componentLayer?.id,
    ).toBeDefined();
    // The whole action is a single undo entry.
    expect(doc.undo.undoStackLength).toBe(baseline + 1);
  });

  it('createComponent errors when the container cannot be converted to a frame (no componentSet created)', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as any);

    const rect = await insertNode({
      parentId: null,
      node: {
        type: 'rect',
        components: {
          transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
        },
      } as never,
    });
    const grp = await wrapInContainer({
      nodeIds: [rect.data!.nodeId],
      type: 'group',
    });
    expect(grp.ok).toBe(true);
    const groupId = grp.data!.containerId;

    // Force the group→frame conversion precondition to fail.
    vi.mocked(convertNodeType).mockReturnValueOnce(false);

    const rootBefore = [...page.sceneGraph.getRootIds()];
    const r = await createComponent({ nodeIds: [groupId] });
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe('convert-failed');

    // The container is untouched: still a group, never flagged, and NO
    // componentSet/variant leaked into the scene.
    const groupNode = page.sceneGraph.getNode(groupId)!;
    expect(groupNode.type).toBe('group');
    expect(hasComponent(groupNode, 'componentVariant')).toBe(false);
    expect(hasComponent(groupNode, 'componentSet')).toBe(false);
    expect([...page.sceneGraph.getRootIds()]).toEqual(rootBefore);
    for (const node of page.sceneGraph.getAllNodes().values()) {
      expect(hasComponent(node, 'componentSet')).toBe(false);
    }
  });

  it('createComponent numbers the Component name for an auto-named single frame', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as any);

    // With no authored name, insertion allocates the Frame name family.
    const f = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        components: {
          transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        },
      } as never,
    });
    const c = await createComponent({ nodeIds: [f.data!.nodeId] });
    expect(c.ok).toBe(true);
    // Component creation allocates the first name in its neutral family.
    expect(page.sceneGraph.getNode(c.data!.setId)!.name).toBe('Component 1');
  });

  it('createComponent numbers the Component name for an auto-named single group', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as any);

    const rect = await insertNode({
      parentId: null,
      node: {
        type: 'rect',
        components: {
          transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
        },
      } as never,
    });
    // Generated Group names use the neutral Component family for the set.
    const grp = await wrapInContainer({
      nodeIds: [rect.data!.nodeId],
      type: 'group',
    });
    const c = await createComponent({ nodeIds: [grp.data!.containerId] });
    expect(c.ok).toBe(true);
    expect(page.sceneGraph.getNode(c.data!.setId)!.name).toBe('Component 1');
  });

  it('createComponent keeps a user-chosen container name on the set', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as any);

    const f = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        name: 'Button',
        components: {
          transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        },
      } as never,
    });
    const c = await createComponent({ nodeIds: [f.data!.nodeId] });
    expect(c.ok).toBe(true);
    // The set keeps the user-chosen name exactly as written.
    expect(page.sceneGraph.getNode(c.data!.setId)!.name).toBe('Button');
  });

  it('createComponent returns an error for an empty nodeIds array', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as any);

    const r = await createComponent({ nodeIds: [] });
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe('no-selection');
  });

  it('createComponent blocks a single section — sections are not componentable', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as any);

    const s = await insertNode({
      parentId: null,
      node: {
        type: 'section',
        components: {
          transform: { x: 0, y: 0, width: 400, height: 400, rotation: 0 },
        },
      } as never,
    });
    expect(s.ok).toBe(true);

    const r = await createComponent({ nodeIds: [s.data!.nodeId] });
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe('not-componentable');
  });

  it('createComponent blocks a mixed selection containing a section — atomic: whole op rejected', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as any);

    const f = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        components: {
          transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        },
      } as never,
    });
    const s = await insertNode({
      parentId: null,
      node: {
        type: 'section',
        components: {
          transform: { x: 200, y: 0, width: 400, height: 400, rotation: 0 },
        },
      } as never,
    });

    const r = await createComponent({
      nodeIds: [f.data!.nodeId, s.data!.nodeId],
    });
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe('not-componentable');

    // Atomicity: frame must NOT have been wrapped into a componentSet — original
    // root state preserved (both nodes still at root, no componentSet created).
    const rootIds = page.sceneGraph.getRootIds();
    expect(rootIds).toContain(f.data!.nodeId);
    expect(rootIds).toContain(s.data!.nodeId);
    const fNode = page.sceneGraph.getNode(f.data!.nodeId)!;
    expect(hasComponent(fNode, 'componentVariant')).toBe(false);
    expect(hasComponent(fNode, 'componentSet')).toBe(false);
  });

  it('addVariant clones the last variant into the set', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as any);

    const f = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        components: {
          transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        },
      } as never,
    });
    await insertNode({
      parentId: f.data!.nodeId,
      node: {
        type: 'rect',
        components: {
          transform: { x: 8, y: 8, width: 40, height: 24, rotation: 0 },
        },
      } as never,
    });
    const c = await createComponent({ nodeIds: [f.data!.nodeId] });
    expect(c.ok).toBe(true);
    const sourceLayerId = page.sceneGraph.getDescendants(
      c.data!.variantIds[0]!,
    )[0]!.components.componentLayer!.id;

    const v = await addVariant({ setId: c.data!.setId });
    expect(v.ok).toBe(true);
    expect(v.data?.variantId).toBeDefined();
    expect(page.sceneGraph.getChildIds(c.data!.setId).length).toBe(2);
    expect(
      page.sceneGraph.getDescendants(v.data!.variantId)[0]!.components
        .componentLayer!.id,
    ).toBe(sourceLayerId);
  });

  it('createInstance places a new instance node on the canvas', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as any);

    const f = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        components: {
          transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        },
      } as never,
    });
    const c = await createComponent({ nodeIds: [f.data!.nodeId] });
    expect(c.ok).toBe(true);

    const inst = await createInstance({
      componentSetId: c.data!.setId,
      position: { x: 200, y: 200 },
    });
    expect(inst.ok).toBe(true);
    expect(inst.data?.instanceId).toBeDefined();

    const instanceNode = page.sceneGraph.getNode(inst.data!.instanceId)!;
    expect(hasComponent(instanceNode, 'instance')).toBe(true);
  });

  it('detachInstance converts an instance back into a plain frame', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as any);

    const f = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        components: {
          transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        },
      } as never,
    });
    const c = await createComponent({ nodeIds: [f.data!.nodeId] });
    const inst = await createInstance({
      componentSetId: c.data!.setId,
      position: { x: 200, y: 200 },
    });
    expect(inst.ok).toBe(true);

    const det = await detachInstance({ instanceId: inst.data!.instanceId });
    expect(det.ok).toBe(true);

    const detachedNode = page.sceneGraph.getNode(inst.data!.instanceId)!;
    expect(hasComponent(detachedNode, 'instance')).toBe(false);
    expect(hasComponent(detachedNode, 'children')).toBe(true);
  });

  it('detachInstance returns an error for a non-instance node', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as any);

    const f = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        components: {
          transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        },
      } as never,
    });

    const det = await detachInstance({ instanceId: f.data!.nodeId });
    expect(det.ok).toBe(false);
    expect(det.error?.code).toBe('not-instance');
  });
});
