import { afterEach, describe, expect, it } from 'vitest';
import { createNode, setPlainTextOnYFragment } from '@repo/engine/nodes';
import { solidFill } from '@repo/paint';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { childrenOf } from '../../src/model/document';
import { fromWorkspace } from '../../src/scene/fromWorkspace';
import { baseNodeFromCrystalNode, crystalNodeFromBaseNode } from '../../src/scene/nodeConversion';
import { print } from '../../src/text/print';

let doc: WorkspaceDoc;
afterEach(async () => {
  await doc?.destroy();
});

describe('fromWorkspace', () => {
  it('projects pages, ordered nodes, text and tokens', async () => {
    doc = await WorkspaceTesting.open({ workspaceId: 'w1' });
    const page = doc.getPages()[0]!;
    const graph = page.sceneGraph;
    await doc.atomic('seed', () => {
      const hero = createNode('frame', { transform: { x: 0, y: 0, width: 1440, height: 720 } });
      hero.id = 'hero';
      hero.name = 'Hero';
      graph.addNode(hero, null);
      const title = createNode('text', { transform: { x: 48, y: 48, width: 800, height: 64 } });
      title.id = 'title';
      title.name = 'Title';
      graph.addNode(title, 'hero');
      setPlainTextOnYFragment(graph.getNode('title')!.components.text!.doc, 'Hello');
      const box = createNode('rect', {
        transform: { x: 1, y: 2, width: 3, height: 4 },
        fills: { fills: [solidFill({ r: 1, g: 0, b: 0, a: 1 })] },
      });
      box.id = 'box';
      box.name = 'Box';
      graph.addNode(box, 'hero', 0);
      doc.tokenStore.addSet({ id: 'core', name: 'Core', tokens: {} });
      const [tokenId] = doc.tokenStore.allocateTokenIdentities(1);
      doc.tokenStore.setToken('core', tokenId!, {
        path: 'color.brand',
        name: 'brand',
        type: 'color',
        value: { type: 'color', source: '#5b6cff' },
      });
    });

    const model = fromWorkspace(doc);
    expect(model.pages).toEqual([{ id: page.id, name: 'Page 1' }]);
    expect(childrenOf(model, `page:${page.id}`)).toEqual(['hero']);
    expect(childrenOf(model, 'node:hero')).toEqual(['box', 'title']);
    expect(model.nodes.get('box')).toMatchObject({
      type: 'rect',
      pageId: page.id,
      parentId: 'hero',
      attrs: { name: 'Box', x: 1, y: 2, w: 3, h: 4, fill: '#ff0000' },
    });
    expect(model.nodes.get('title')?.text).toMatchObject({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] }],
    });
    expect(model.tokenSets).toEqual([
      {
        id: 'core',
        name: 'Core',
        status: 'enabled',
        tokens: [{ path: 'color.brand', type: 'color', value: { type: 'color', source: '#5b6cff' } }],
      },
    ]);
    expect(model.baseFontSize).toBe(doc.tokenStore.getBaseFontSize());
    expect(print(model)).toContain(
      '<Text id="title" name="Title" x={48} y={48} w={800} h={64}>Hello</Text>',
    );
  });

  it('node conversion round-trips through the engine', () => {
    const source = createNode('rect', { transform: { x: 1, y: 2, width: 3, height: 4, rotation: 10 } });
    source.id = 'r';
    source.name = 'R';
    const crystal = crystalNodeFromBaseNode(source, 'p');
    const { node, diagnostics } = baseNodeFromCrystalNode(crystal);
    expect(diagnostics).toEqual([]);
    expect(node).toMatchObject({ id: 'r', name: 'R', type: 'rect', parentId: null });
    expect(crystalNodeFromBaseNode(node, 'p')).toEqual(crystal);
  });
});
