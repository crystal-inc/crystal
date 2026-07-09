import React from 'react';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { renderWithDoc } from '../../../_test-utils';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { insertNode } from '@/features/editor/core/operations/insertNode';
import { wrapInContainer } from '@/features/editor/core/operations/wrapInContainer';
import { createComponent } from '@/features/editor/core/operations/component-nodes/createComponent';
import { addVariant } from '@/features/editor/core/operations/component-nodes/addVariant';
import { createInstance } from '@/features/editor/core/operations/component-nodes/createInstance';
import { detachInstance } from '@/features/editor/core/operations/component-nodes/detachInstance';
import { hasComponent } from '@repo/engine/nodes';

beforeEach(() => {
  useSceneStore.setState({ graph: null } as any);
});

afterEach(() => {
  useSceneStore.setState({ graph: null } as any);
});

describe('component-nodes (canonical)', () => {
  it('createComponent wraps a single frame into a componentSet with one variant', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as any);

    const f = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        components: { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } },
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
        components: { transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 } },
      } as never,
    });
    const grp = await wrapInContainer({ nodeIds: [rect.data!.nodeId], type: 'group' });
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
    // The whole action is a single undo entry.
    expect(doc.undo.undoStackLength).toBe(baseline + 1);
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
        components: { transform: { x: 0, y: 0, width: 400, height: 400, rotation: 0 } },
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
        components: { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } },
      } as never,
    });
    const s = await insertNode({
      parentId: null,
      node: {
        type: 'section',
        components: { transform: { x: 200, y: 0, width: 400, height: 400, rotation: 0 } },
      } as never,
    });

    const r = await createComponent({ nodeIds: [f.data!.nodeId, s.data!.nodeId] });
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe('not-componentable');

    // Atomicity: frame must NOT have been wrapped into a componentSet — original
    // root state preserved (both nodes still at root, no componentSet created).
    const rootIds = page.sceneGraph.getRootIds();
    expect(rootIds).toContain(f.data!.nodeId);
    expect(rootIds).toContain(s.data!.nodeId);
    const fNode = page.sceneGraph.getNode(f.data!.nodeId)!;
    expect(hasComponent(fNode, 'component')).toBe(false);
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
        components: { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } },
      } as never,
    });
    const c = await createComponent({ nodeIds: [f.data!.nodeId] });
    expect(c.ok).toBe(true);

    const v = await addVariant({ setId: c.data!.setId });
    expect(v.ok).toBe(true);
    expect(v.data?.variantId).toBeDefined();
    expect(page.sceneGraph.getChildIds(c.data!.setId).length).toBe(2);
  });

  it('createInstance places a new instance node on the canvas', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as any);

    const f = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        components: { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } },
      } as never,
    });
    const c = await createComponent({ nodeIds: [f.data!.nodeId] });
    expect(c.ok).toBe(true);

    const inst = await createInstance({ componentSetId: c.data!.setId, position: { x: 200, y: 200 } });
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
        components: { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } },
      } as never,
    });
    const c = await createComponent({ nodeIds: [f.data!.nodeId] });
    const inst = await createInstance({ componentSetId: c.data!.setId, position: { x: 200, y: 200 } });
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
        components: { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } },
      } as never,
    });

    const det = await detachInstance({ instanceId: f.data!.nodeId });
    expect(det.ok).toBe(false);
    expect(det.error?.code).toBe('not-instance');
  });
});
