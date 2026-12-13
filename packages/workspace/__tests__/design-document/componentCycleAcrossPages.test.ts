import { describe, expect, it } from 'vitest';
import { canAcceptChildInGraph, type BaseNode } from '@repo/engine/nodes';
import { WorkspaceTesting } from '../../src/testing';

function frame(
  id: string,
  parentId: string | null,
  components: Partial<BaseNode['components']> = {},
): BaseNode {
  return {
    id,
    type: 'frame',
    name: id,
    parentId,
    components: {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      appearance: {
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
      children: { clipContent: false },
      ...components,
    },
  };
}

/** A component set with one variant, as `[set, variant]`. */
function componentSet(id: string): [BaseNode, BaseNode] {
  return [
    frame(id, null, {
      componentSet: { defaultVariantId: `${id}-v`, variantAxes: [] },
    }),
    frame(`${id}-v`, id, { componentVariant: { coordinates: {} } }),
  ];
}

function instance(
  id: string,
  componentSetId: string,
  parentId: string | null,
): BaseNode {
  return frame(id, parentId, {
    instance: { componentSetId, variantId: `${componentSetId}-v` },
  });
}

describe('component cycle placement across pages', () => {
  it('refuses a component whose set on another page already holds the target', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'component-cycle-across-pages',
    });
    // Page A: "Card" holds an instance of "Button". "Tag" holds nothing.
    const pageA = doc.getPages()[0]!;
    for (const node of [
      ...componentSet('card'),
      instance('button-in-card', 'button', 'card-v'),
      ...componentSet('tag'),
    ])
      pageA.sceneGraph.addNode(node, node.parentId);
    // Page B: "Button" with an empty "Icon slot".
    const pageB = doc.getPage(doc.addPage('Library'))!;
    for (const node of [
      ...componentSet('button'),
      frame('icon-slot', 'button-v'),
    ])
      pageB.sceneGraph.addNode(node, node.parentId);

    const graph = pageB.sceneGraph;
    const slot = graph.getNode('icon-slot')!;
    expect(
      canAcceptChildInGraph(graph, slot, instance('card-1', 'card', null)),
    ).toBe(false);
    expect(
      canAcceptChildInGraph(graph, slot, instance('tag-1', 'tag', null)),
    ).toBe(true);

    await doc.destroy();
  });
});
