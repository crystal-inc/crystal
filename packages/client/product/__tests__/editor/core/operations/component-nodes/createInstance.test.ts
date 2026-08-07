import { afterEach, describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { instanceOverrides } from '@repo/engine/scene';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { createComponent } from '@/features/editor/core/operations/component-nodes/createComponent';
import { createInstance } from '@/features/editor/core/operations/component-nodes/createInstance';

/**
 * An instance built the way the PRODUCT builds one — `createComponent` then
 * `createInstance`, no hand-assembled nodes.
 *
 * This is the test that keeps the engine's override enumeration honest. Every
 * fixture that constructs an instance by hand encodes an assumption about how
 * the product names things, and an assumption is exactly what once let a
 * phantom `name` override ship: the fixtures named an instance after its
 * VARIANT, while `createInstance` names it after the component SET.
 */

const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
});

async function editor() {
  const doc = await WorkspaceTesting.open({
    workspaceId: `create-instance-${Math.random().toString(36).slice(2)}`,
  });
  setCurrentDoc(doc);
  const graph = doc.getPages()[0]!.sceneGraph;
  const detach = attachSceneGraph(graph);
  cleanups.push(() => {
    detach();
    setCurrentDoc(null);
  });
  return { doc, graph };
}

/** A component out of one frame, and one instance of it, through the real ops. */
async function componentWithInstance(containerName?: string) {
  const { doc, graph } = await editor();
  const frame = createTestNode('frame', {
    transform: { x: 0, y: 0, width: 240, height: 140, rotation: 0 },
  });
  graph.addNode(containerName === undefined ? frame : { ...frame, name: containerName });

  const component = await createComponent({ nodeIds: [frame.id] });
  expect(component.ok).toBe(true);

  const instance = await createInstance({
    componentSetId: component.data!.setId,
    position: { x: 600, y: 600 },
  });
  expect(instance.ok).toBe(true);

  return { doc, graph, setId: component.data!.setId, instanceId: instance.data!.instanceId };
}

describe('createInstance', () => {
  it('produces an instance that overrides NOTHING', async () => {
    // The state the menu greys itself out for. Anything reported here is a
    // change the user never made, and accepting the offer would undo something
    // they never did.
    const { graph, instanceId } = await componentWithInstance();

    expect(instanceOverrides(graph, graph.getNode(instanceId)!)).toEqual([]);
  });

  it('names the instance after the component, not after the variant', async () => {
    // The coupling the enumeration reads. Stated here so a future rename of
    // either node fails in the operation that owns the naming.
    const { graph, setId, instanceId } = await componentWithInstance('Card');
    const variantId = graph.getNode(instanceId)!.components.instance!.activeVariantId;

    expect(graph.getNode(instanceId)!.name).toBe(graph.getNode(setId)!.name);
    expect(graph.getNode(variantId)!.name).not.toBe(graph.getNode(setId)!.name);
  });

  it('reports nothing on an instance of a component built from an unnamed frame', async () => {
    // The default path: a container still carrying its generated name gets the
    // neutral 'Component', which is a DIFFERENT string again from the variant's
    // 'Default' — so this covers the other half of the naming rule.
    const { graph, setId, instanceId } = await componentWithInstance();

    expect(graph.getNode(setId)!.name).toBe('Component');
    expect(instanceOverrides(graph, graph.getNode(instanceId)!)).toEqual([]);
  });
});
