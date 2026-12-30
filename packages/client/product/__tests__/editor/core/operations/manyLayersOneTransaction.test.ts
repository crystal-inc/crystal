import { afterEach, describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { OperationResult } from '@repo/workspace/operations';
import { componentLayerId, type SceneGraph } from '@repo/engine/scene';
import {
  createInstanceNode,
  createNode,
  readPlainText,
  textFragmentToPmJson,
  type BaseNode,
} from '@repo/engine/nodes';
import { solidFill } from '@repo/paint';
import { canonicalJsonStringify } from '@repo/shared';
import {
  getCurrentDoc,
  setCurrentDoc,
} from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { alignSelection } from '@/features/editor/core/operations/alignSelection';
import { distributeSelection } from '@/features/editor/core/operations/distributeSelection';
import { setConstraints } from '@/features/editor/core/operations/setConstraints';
import { applyAutoLayout } from '@/features/editor/core/operations/applyAutoLayout';
import { removeAutoLayout } from '@/features/editor/core/operations/removeAutoLayout';
import { applyTextMark } from '@/features/editor/core/operations/text/applyTextMark';
import { applyParagraphAttr } from '@/features/editor/core/operations/text/applyParagraphAttr';
import { applyListKind } from '@/features/editor/core/operations/text/applyListKind';
import { reorderLayers } from '@/features/editor/core/operations/reorderLayers';
import { moveSelection } from '@/features/editor/core/operations/moveSelection';
import { resetInstance } from '@/features/editor/core/operations/component-nodes/resetInstance';
import { createComponent } from '@/features/editor/core/operations/component-nodes/createComponent';
import { removeComponent } from '@/features/editor/core/operations/component-nodes/removeComponent';
import { detachInstances } from '@/features/editor/core/operations/component-nodes/detachInstance';
import {
  addComponentProperty,
  deleteComponentProperty,
} from '@/features/editor/core/operations/component-nodes/componentPropertyDefs';
import { bindSelectionColor } from '@/features/editor/core/operations/selection-colors/SelectionColorEditSession';
import { collectSelectionColors } from '@/features/editor/core/operations/selection-colors/collectSelectionColors';
import { addTestSet } from '../../../_tokenTestUtils';

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

type Edit = (ids: string[]) => Promise<OperationResult<unknown>>;

/** Every layer with its place, its values and its text. */
function contentOf(graph: SceneGraph): string {
  return JSON.stringify(
    [...graph.getAllNodes().keys()].sort().map((id) => {
      const { components, ...node } = graph.getNode(id)!;
      const { text, ...rest } = components;
      return {
        ...node,
        components: canonicalJsonStringify(rest),
        text: text && { ...text, doc: textFragmentToPmJson(text.doc) },
        children: graph.getChildIds(id),
      };
    }),
  );
}

/** How many document transactions `edit` takes for a frame of `count` layers. */
async function transactionsFor(
  count: number,
  type: 'rect' | 'text',
  edit: Edit,
  prepare?: Edit,
): Promise<{ transactions: number; undoSteps: number }> {
  const doc = await WorkspaceTesting.open({
    workspaceId: `many-${crypto.randomUUID()}`,
  });
  setCurrentDoc(doc);
  const graph = doc.getPages()[0]!.sceneGraph;
  const detach = attachSceneGraph(graph);
  cleanups.push(async () => {
    detach();
    setCurrentDoc(null);
    await doc.destroy();
  });
  const ids = Array.from({ length: count }, (_, index) => `layer-${index}`);
  await doc.atomic('Seed', () => {
    graph.addNode({
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 4000, height: 4000, rotation: 0 },
      }),
      id: 'frame',
    });
    for (const [index, id] of ids.entries())
      graph.addNode(
        {
          ...createNode(type, {
            transform: {
              x: index * index * 7,
              y: index * 31,
              width: 20,
              height: 20,
              rotation: 0,
            },
          }),
          id,
        },
        'frame',
      );
    if (type === 'text')
      for (const id of ids)
        graph.editTextBody(id, (body) => body.setPlainText('Words'));
  });
  if (prepare) expect(await prepare(ids)).toMatchObject({ ok: true });
  doc.undo.stopCapturing();
  const steps = doc.undo.undoStackLength;
  const before = contentOf(graph);
  let transactions = 0;
  const count1 = (transaction: { changed: ReadonlyMap<unknown, unknown> }) => {
    if (transaction.changed.size > 0) transactions++;
  };
  doc.ydoc.on('afterTransaction', count1);
  expect(await edit(ids)).toMatchObject({ ok: true });
  doc.ydoc.off('afterTransaction', count1);
  const undoSteps = doc.undo.undoStackLength - steps;
  const after = contentOf(graph);
  expect(after).not.toBe(before);
  await doc.undo.undoAsync();
  expect(contentOf(graph)).toBe(before);
  await doc.undo.redoAsync();
  expect(contentOf(graph)).toBe(after);
  return { transactions, undoSteps };
}

const frameOnly = () => ({ nodeIds: ['frame'] });

const page = () => getCurrentDoc()!.getPages()[0]!;

/** The frame as a component, drawn by an instance per id. */
async function placeInstances(
  instanceIds: readonly string[],
): Promise<OperationResult<unknown>> {
  const made = await createComponent({ nodeIds: ['frame'] });
  if (!made.ok) return made;
  const { setId, variantIds } = made.data!;
  await getCurrentDoc()!.atomic('Place', () => {
    for (const id of instanceIds)
      page().sceneGraph.addNode({
        ...createInstanceNode({
          transform: { x: 0, y: 5000, width: 4000, height: 4000, rotation: 0 },
          componentSetId: setId,
          variantId: variantIds[0]!,
        }),
        id,
      });
  });
  return { ok: true };
}

const copyOf = (id: string) => `copy-of-${id}`;
let propertyId = '';

describe('an edit of many layers', () => {
  it.each<[string, 'rect' | 'text', Edit, Edit?]>([
    [
      'align',
      'rect',
      (nodeIds) =>
        alignSelection({ nodeIds, axis: 'horizontal', anchor: 'start' }),
    ],
    [
      'distribute',
      'rect',
      (nodeIds) => distributeSelection({ nodeIds, axis: 'horizontal' }),
    ],
    [
      'constraints',
      'rect',
      (nodeIds) => setConstraints({ nodeIds, patch: { horizontal: 'max' } }),
    ],
    ['add auto layout', 'rect', () => applyAutoLayout(frameOnly())],
    [
      'remove auto layout',
      'rect',
      () => removeAutoLayout(frameOnly()),
      () => applyAutoLayout(frameOnly()),
    ],
    [
      'font size',
      'text',
      (nodeIds) => applyTextMark({ nodeIds, markName: 'fontSize', value: 31 }),
    ],
    [
      'paragraph spacing',
      'text',
      (nodeIds) =>
        applyParagraphAttr({ nodeIds, attrName: 'paragraphSpacing', value: 9 }),
    ],
    [
      'list style',
      'text',
      (nodeIds) => applyListKind({ nodeIds, kind: 'bullet' }),
    ],
    [
      'move to the top level',
      'rect',
      (ids) =>
        moveSelection({
          nodeIds: ids,
          anchorId: ids[0]!,
          targetParentId: null,
          dropIndex: 0,
        }),
    ],
    [
      'bring to front',
      'rect',
      (ids) =>
        reorderLayers({
          nodeIds: ids.filter((_, index) => index % 2 === 0),
          direction: 'front',
        }),
    ],
    ['create component', 'rect', () => createComponent({ nodeIds: ['frame'] })],
    [
      'remove component',
      'rect',
      () => removeComponent({ nodeId: 'frame' }),
      () => createComponent({ nodeIds: ['frame'] }),
    ],
    [
      'detach one instance of them',
      'rect',
      () => detachInstances({ instanceIds: ['copy'] }),
      () => placeInstances(['copy']),
    ],
    [
      'detach as many instances',
      'rect',
      (ids) => detachInstances({ instanceIds: ids.map(copyOf) }),
      (ids) => placeInstances(ids.map(copyOf)),
    ],
    [
      'reset as many instances',
      'rect',
      (ids) =>
        resetInstance({
          targets: ids.map((id) => ({ kind: 'node', nodeId: copyOf(id) })),
          label: 'Reset',
        }),
      async (ids) => {
        await placeInstances(ids.map(copyOf));
        await getCurrentDoc()!.atomic('Override', () => {
          for (const id of ids)
            page().sceneGraph.updateComponent(copyOf(id), 'instanceOverrides', {
              properties: [
                {
                  layerPath: [],
                  property: { kind: 'node-field', field: 'name' },
                  value: { kind: 'value', value: 'Renamed' },
                },
              ],
            });
        });
        return { ok: true };
      },
    ],
    [
      'delete a component property',
      'rect',
      () =>
        deleteComponentProperty({
          setId: page().sceneGraph.getNode('frame')!.parentId!,
          defId: propertyId,
        }),
      async (ids) => {
        await placeInstances(ids.map(copyOf));
        const { sceneGraph } = page();
        const added = await addComponentProperty({
          setId: sceneGraph.getNode('frame')!.parentId!,
          name: 'Shown',
          type: 'boolean',
          defaultValue: true,
        });
        propertyId = added.data!.defId;
        await getCurrentDoc()!.atomic('Set', () => {
          for (const id of ids)
            sceneGraph.updateComponent(copyOf(id), 'componentProperties', {
              values: { [propertyId]: false },
            });
        });
        return added;
      },
    ],
    [
      'bind a selection colour',
      'rect',
      async (ids) => {
        const doc = getCurrentDoc()!;
        const [entry] = collectSelectionColors({
          pageId: page().id,
          graph: page().sceneGraph,
          components: doc.componentIndex,
          targets: ids.map((nodeId) => ({ kind: 'node', nodeId })),
        });
        await bindSelectionColor({
          doc,
          pageId: page().id,
          entry: entry!,
          path: 'brand',
        });
        return { ok: true };
      },
      async (ids) => {
        const doc = getCurrentDoc()!;
        addTestSet(doc.tokenStore, {
          id: 'tokens',
          name: 'Tokens',
          tokens: {
            brand: {
              name: 'brand',
              type: 'color',
              value: { type: 'color', source: '#00ff00' },
            },
          },
        });
        await doc.atomic('Paint', () => {
          for (const id of ids)
            page().sceneGraph.updateComponent(id, 'fills', {
              fills: [solidFill({ r: 1, g: 0, b: 0, a: 1 })],
            });
        });
        return { ok: true };
      },
    ],
  ])(
    '%s takes as many document transactions for 24 layers as for 4, and one undo step that takes all of it back',
    async (_name, type, edit, prepare) => {
      const few = await transactionsFor(4, type, edit, prepare);
      const many = await transactionsFor(24, type, edit, prepare);
      expect(few.undoSteps).toBe(1);
      expect(many.undoSteps).toBe(1);
      expect(few.transactions).toBeGreaterThan(0);
      expect(many.transactions).toBe(few.transactions);
    },
  );
});

/** A card holding a title and an instance of an icon, and a copy with another title. */
async function cardWithIcon() {
  const doc = await WorkspaceTesting.open({
    workspaceId: `nested-${crypto.randomUUID()}`,
  });
  setCurrentDoc(doc);
  const graph = doc.getPages()[0]!.sceneGraph;
  const detach = attachSceneGraph(graph);
  cleanups.push(async () => {
    detach();
    setCurrentDoc(null);
    await doc.destroy();
  });
  const box = { x: 0, y: 0, width: 100, height: 100, rotation: 0 };
  const add = (id: string, node: BaseNode, parentId?: string) =>
    graph.addNode({ ...node, id }, parentId);
  const addSet = (id: string) => {
    add(
      id,
      createNode('frame', {
        transform: box,
        componentSet: { defaultVariantId: `${id}-variant`, variantAxes: [] },
      }),
    );
    add(
      `${id}-variant`,
      createNode('frame', {
        transform: box,
        componentVariant: { coordinates: {} },
      }),
      id,
    );
  };
  const addText = (id: string, content: string, parentId: string) => {
    const layer = { componentLayer: { id: componentLayerId(id) } };
    add(id, createNode('text', layer), parentId);
    graph.editTextBody(id, (body) => body.setPlainText(content));
  };
  const instanceOf = (id: string) =>
    createInstanceNode({
      transform: box,
      componentSetId: id,
      variantId: `${id}-variant`,
    });
  await doc.atomic('Seed', () => {
    addSet('icon');
    addText('label', 'Icon', 'icon-variant');
    addSet('card');
    addText('title', 'Title', 'card-variant');
    const inner = instanceOf('icon');
    add(
      'inner',
      {
        ...inner,
        components: {
          ...inner.components,
          componentLayer: { id: componentLayerId('inner') },
        },
      },
      'card-variant',
    );
    add('copy', instanceOf('card'));
    graph.updateComponent('copy', 'instanceOverrides', {
      properties: [
        {
          layerPath: [componentLayerId('title')],
          property: { kind: 'text-field', field: 'content' },
          value: { kind: 'value', value: 'Renamed' },
        },
      ],
    });
  });
  /** What a subtree holds, without its generated ids and names. */
  const shape = (id: string): unknown => {
    const node = graph.getNode(id)!;
    return {
      type: node.type,
      instance: node.components.instance?.componentSetId,
      text: node.components.text && readPlainText(node.components.text.doc),
      children: graph.getChildIds(id).map(shape),
    };
  };
  return { shape: () => ['card-variant', 'copy'].map(shape) };
}

it('an instance inside a component detaches together with a copy of that component as one after the other', async () => {
  const inTurn = await cardWithIcon();
  for (const id of ['inner', 'copy'])
    expect(await detachInstances({ instanceIds: [id] })).toMatchObject({
      ok: true,
    });
  const expected = inTurn.shape();

  const together = await cardWithIcon();
  expect(
    await detachInstances({ instanceIds: ['inner', 'copy'] }),
  ).toMatchObject({ ok: true });

  expect(together.shape()).toEqual(expected);
  expect(JSON.stringify(expected)).toContain('Renamed');
});
