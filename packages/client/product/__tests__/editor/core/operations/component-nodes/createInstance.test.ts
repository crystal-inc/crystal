import { afterEach, describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { createComponent } from '@/features/editor/core/operations/component-nodes/createComponent';
import {
  createInstance,
  createInstanceSync,
} from '@/features/editor/core/operations/component-nodes/createInstance';
import { resolveSceneTarget } from '@repo/engine/scene';
import { createSetPropertyIntent } from '@repo/engine/operations';
import { commitEditIntents } from '@/features/editor/core/workspace/semanticEdits';
import { duplicateNodes } from '@/features/editor/core/operations/duplicateNodes';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { openEditorDoc } from '../../../../_editorDoc';

/**
 * Build instances through the real Product operations. Numbered root labels
 * are canonical name overrides; appearance remains inherited from the source.
 */

const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
});

/** A component out of one frame, and one instance of it, through the real ops. */
async function componentWithInstance(containerName?: string) {
  const { doc, graph, cleanup } = await openEditorDoc('create-instance');
  cleanups.push(cleanup);
  const frame = createTestNode('frame', {
    transform: { x: 0, y: 0, width: 240, height: 140, rotation: 0 },
  });
  graph.addNode(
    containerName === undefined ? frame : { ...frame, name: containerName },
  );

  const component = await createComponent({ nodeIds: [frame.id] });
  expect(component.ok).toBe(true);

  const instance = await createInstance({
    componentSetId: component.data!.setId,
    position: { x: 600, y: 600 },
  });
  expect(instance.ok).toBe(true);

  return {
    doc,
    graph,
    setId: component.data!.setId,
    instanceId: instance.data!.instanceId,
  };
}

describe('createInstance', () => {
  it('duplicates the authored instance label after a semantic rename without changing its raw name', async () => {
    const { doc, graph, instanceId } = await componentWithInstance('Card');
    const rawName = graph.getNode(instanceId)!.name;
    expect(rawName).toBe('Card 2');
    await commitEditIntents('Rename instance', [
      createSetPropertyIntent(
        { kind: 'node', nodeId: instanceId },
        { kind: 'node-field', field: 'name' },
        'Hero 9',
      ),
    ]);
    const resolve = (nodeId: string) =>
      resolveSceneTarget({
        pageId: doc.getPages()[0]!.id,
        graph,
        components: doc.componentIndex,
        target: { kind: 'node', nodeId },
      })?.node.name;
    expect(graph.getNode(instanceId)!.name).toBe(rawName);
    expect(resolve(instanceId)).toBe('Hero 9');

    const result = await duplicateNodes({ nodeIds: [instanceId] });
    expect(result.ok).toBe(true);
    if (result.data === undefined) throw new Error('Expected a duplicate');
    const [copyId] = result.data.rootIds;
    expect(copyId).toBeDefined();
    expect(resolve(copyId!)).toBe('Hero 10');
    expect(graph.getNode(copyId!)?.name).toBe('Hero 10');
    expect(graph.getNode(instanceId)!.name).toBe(rawName);
    expect(resolve(instanceId)).toBe('Hero 9');
  });

  it('keeps a reserved instance name effective within the owning operation and undo', async () => {
    const {
      doc,
      graph,
      setId,
      instanceId: sourceId,
    } = await componentWithInstance('Card');
    const historyBefore = doc.undo.undoStackLength;
    const result = await doc.atomic('Paste component variant', () =>
      createInstanceSync(
        { componentSetId: setId, position: { x: 900, y: 600 } },
        { graph, selection: useSelectionStore.getState() },
        'Card 7',
      ),
    );
    expect(result.ok).toBe(true);
    if (result.data === undefined)
      throw new Error('Expected a created instance');
    const instanceId = result.data.instanceId;
    const resolved = resolveSceneTarget({
      pageId: doc.getPages()[0]!.id,
      graph,
      components: doc.componentIndex,
      target: { kind: 'node', nodeId: instanceId },
    });
    expect(graph.getNode(instanceId)?.name).toBe('Card 7');
    expect(resolved?.node.name).toBe('Card 7');
    expect(graph.getNode(setId)?.name).toBe('Card 1');
    expect(graph.getNode(sourceId)?.name).toBe('Card 2');
    expect(doc.undo.undoStackLength).toBe(historyBefore + 1);
    doc.undo.undo();
    expect(graph.getNode(instanceId)).toBeUndefined();
    expect(graph.getNode(sourceId)?.name).toBe('Card 2');
  });

  it('produces only the allocated name override and inherits appearance', async () => {
    const { graph, instanceId } = await componentWithInstance();

    const instance = graph.getNode(instanceId)!;
    expect(instance.components.instanceOverrides?.properties).toEqual([
      {
        layerPath: [],
        property: { kind: 'node-field', field: 'name' },
        value: { kind: 'value', value: 'Component 2' },
      },
    ]);
    expect(instance.components.fills).toBeUndefined();
    expect(instance.components.strokes).toBeUndefined();
    expect(instance.components.effects).toBeUndefined();
  });

  it('names the instance after the component, not after the variant', async () => {
    // The coupling the enumeration reads. Stated here so a future rename of
    // either node fails in the operation that owns the naming.
    const { graph, setId, instanceId } = await componentWithInstance('Card');
    const variantId = graph.getNode(instanceId)!.components.instance!.variantId;

    expect(graph.getNode(setId)!.name).toBe('Card 1');
    expect(graph.getNode(instanceId)!.name).toBe('Card 2');
    expect(graph.getNode(variantId)!.name).not.toBe(graph.getNode(setId)!.name);
  });

  it('persists the numbered label for an instance of a component built from an unnamed frame', async () => {
    // The default path: a container still carrying its generated name gets the
    // neutral 'Component', so its generated instance label uses that family.
    const { graph, setId, instanceId } = await componentWithInstance();

    expect(graph.getNode(setId)!.name).toBe('Component 1');
    expect(
      graph.getNode(instanceId)!.components.instanceOverrides?.properties,
    ).toEqual([
      {
        layerPath: [],
        property: { kind: 'node-field', field: 'name' },
        value: { kind: 'value', value: 'Component 2' },
      },
    ]);
  });
});
