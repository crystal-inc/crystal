import { describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { createTestNode } from '@repo/engine/testing';
import type { BaseNode, NodeComponents } from '@repo/engine/nodes';
import { collectReferencedComponentPages } from '@/features/focus-mode/core/collectReferencedComponentPages';

function node(id: string, components: Partial<NodeComponents> = {}): BaseNode {
  return { ...createTestNode('frame', components), id };
}

function set(id: string, variantId: string): BaseNode {
  return node(id, { componentSet: { defaultVariantId: variantId, variantAxes: [] } });
}

function variant(id: string): BaseNode {
  return node(id, { componentVariant: { coordinates: {} } });
}

function instance(id: string, setId: string, variantId: string): BaseNode {
  return node(id, { instance: { componentSetId: setId, variantId } });
}

async function fixture(): Promise<WorkspaceDoc> {
  const doc = await WorkspaceTesting.open({ workspaceId: `refs-${Math.random()}` });
  const p1 = doc.getPages()[0]!;
  const p2 = doc.getPage(doc.addPage('P2', { id: 'P2' }))!;
  const p3 = doc.getPage(doc.addPage('P3', { id: 'P3' }))!;
  await doc.atomic('seed', () => {
    p3.sceneGraph.addNode(set('T', 'tv'));
    p3.sceneGraph.addNode(variant('tv'), 'T');
    p2.sceneGraph.addNode(set('S', 'sv'));
    p2.sceneGraph.addNode(variant('sv'), 'S');
    p2.sceneGraph.addNode(instance('t-inst', 'T', 'tv'), 'sv');
    p1.sceneGraph.addNode(node('f'));
    p1.sceneGraph.addNode(instance('s-inst', 'S', 'sv'), 'f');
  });
  return doc;
}

describe('collectReferencedComponentPages', () => {
  it('returns every other page that hosts a set the frame references, transitively', async () => {
    const doc = await fixture();
    const p1 = doc.getPages()[0]!;
    expect(
      [
        ...collectReferencedComponentPages({
          pageId: p1.id,
          graph: p1.sceneGraph,
          components: doc.componentIndex,
          rootId: 'f',
        }).pages,
      ].sort(),
    ).toEqual(['P2', 'P3']);
  });

  it('reports a set on the frame’s own page by its root, not as a page', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: `refs-own-${Math.random()}` });
    const p1 = doc.getPages()[0]!;
    await doc.atomic('seed', () => {
      p1.sceneGraph.addNode(set('S', 'sv'));
      p1.sceneGraph.addNode(variant('sv'), 'S');
      p1.sceneGraph.addNode(node('f'));
      p1.sceneGraph.addNode(instance('i', 'S', 'sv'), 'f');
    });
    expect(
      collectReferencedComponentPages({
        pageId: p1.id,
        graph: p1.sceneGraph,
        components: doc.componentIndex,
        rootId: 'f',
      }),
    ).toEqual({ pages: new Set(), localSetIds: new Set(['S']) });
  });

  it('terminates on a set that references itself through nesting', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: `refs-cycle-${Math.random()}` });
    const p1 = doc.getPages()[0]!;
    const p2 = doc.getPage(doc.addPage('P2', { id: 'P2' }))!;
    await doc.atomic('seed', () => {
      p2.sceneGraph.addNode(set('S', 'sv'));
      p2.sceneGraph.addNode(variant('sv'), 'S');
      // A cycle the placement rules would refuse, written straight to the graph.
      p2.sceneGraph.addNode(instance('self', 'S', 'sv'), 'sv');
      p1.sceneGraph.addNode(node('f'));
      p1.sceneGraph.addNode(instance('i', 'S', 'sv'), 'f');
    });
    const result = collectReferencedComponentPages({
      pageId: p1.id,
      graph: p1.sceneGraph,
      components: doc.componentIndex,
      rootId: 'f',
    });
    expect(result.pages).toEqual(new Set(['P2']));
  });
});
