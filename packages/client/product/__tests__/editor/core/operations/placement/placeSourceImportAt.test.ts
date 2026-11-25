import { afterEach, describe, expect, it } from 'vitest';
import { createNode, type BaseNode } from '@repo/engine/nodes';
import type { SourceImportIR } from '@repo/engine/import';
import type { SceneGraph } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import { finalizeSourceImport } from '@repo/workspace/operations';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { convertWebLayersToSourceIR } from '@repo/workspace/web-import';
import { sampleTree } from '@repo/workspace/web-import/testing';
import { holdImportPlace } from '@/features/editor/core/operations/landing/holdImportPlace';
import { placeRightOfContent } from '@/features/editor/core/operations/placement/placeRightOfContent';
import { placeSourceImportAt } from '@/features/editor/core/operations/placement/placeSourceImportAt';

const docs: WorkspaceDoc[] = [];
afterEach(async () => {
  for (const doc of docs.splice(0)) await doc.destroy();
});

const open = async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  docs.push(doc);
  return doc;
};

/** A converted page with a second root beside it, as a scroll scene's set is. */
async function pageWithSet(): Promise<SourceImportIR> {
  const ir = await convertWebLayersToSourceIR(sampleTree);
  const page = ir.pages[0]!;
  const set = createNode('frame', {
    transform: { x: 1600, y: 40, width: 400, height: 300 },
  });
  set.name = 'Scroll scenes';
  return {
    ...ir,
    pages: [{ ...page, nodes: [...page.nodes, set] }],
  };
}

/** Everything a page shows, without ids: the tree, each node's components and text. */
function snapshot(graph: SceneGraph): unknown {
  const read = (id: string): unknown => {
    const node: BaseNode = graph.getNode(id)!;
    const { text, ...components } = node.components;
    return {
      type: node.type,
      name: node.name,
      components: JSON.parse(JSON.stringify(components)),
      text: text
        ? { ...text, doc: undefined, body: graph.readTextBody(id) }
        : undefined,
      children: graph.getChildIds(id).map(read),
    };
  };
  return graph.getRootIds().map(read);
}

describe('placeSourceImportAt', () => {
  it('writes the same page the held import landed, named after the host', async () => {
    const irBefore = await pageWithSet();
    const before = await open();
    const beforePage = before.getPages()[0]!;
    const held = await holdImportPlace({
      doc: before,
      pageId: beforePage.id,
      label: 'Import web page',
      engine: null,
      frame: {
        ...placeRightOfContent(beforePage.sceneGraph),
        width: 1440,
        height: 3600,
        name: 'example.com',
      },
    });
    await held.fill(irBefore);

    const after = await open();
    const afterPage = after.getPages()[0]!;
    await finalizeSourceImport(
      after,
      placeSourceImportAt(
        await pageWithSet(),
        placeRightOfContent(afterPage.sceneGraph),
        'example.com',
      ),
      { label: 'Import web page', renamePages: false },
    );

    const shown = snapshot(afterPage.sceneGraph) as { name: string }[];
    expect(shown.map((root) => root.name)).toEqual([
      'example.com',
      'Scroll scenes',
    ]);
    expect(shown).toEqual(snapshot(beforePage.sceneGraph));
    // The comparison covers text and images, not only frames.
    expect(JSON.stringify(shown)).toContain('Hello world');
    expect(JSON.stringify(shown)).toContain('"image"');
    expect(after.getPages()[0]!.name).toBe(before.getPages()[0]!.name);
    // One undo takes the whole import back.
    await after.undo.undo();
    expect(afterPage.sceneGraph.getRootIds()).toEqual([]);
  });

  it('puts the lead root at the place, every other root at its offset', async () => {
    const ir = await pageWithSet();
    const placed = placeSourceImportAt(ir, { x: 500, y: -20 }, 'site.dev');
    const page = placed.pages[0]!;
    const roots = page.nodes.filter((node) => node.parentId === null);
    expect(roots[0]!).toMatchObject({
      name: 'site.dev',
      components: { transform: { x: 500, y: -20 } },
    });
    expect(roots[1]!.components.transform).toMatchObject({ x: 2100, y: 20 });
    // Nothing below the top level moves.
    const inner = page.nodes.filter((node) => node.parentId !== null);
    expect(inner).toEqual(
      ir.pages[0]!.nodes.filter((node) => node.parentId !== null),
    );
  });
});
