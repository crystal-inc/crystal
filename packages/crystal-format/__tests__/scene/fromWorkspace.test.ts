import { afterEach, describe, expect, it } from 'vitest';
import { createNode, setPlainTextOnYFragment } from '@repo/engine/nodes';
import { solidFill } from '@repo/paint';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { WorkspaceDoc } from '@repo/workspace';
import { decodeCompactWorkspaceCapture } from '@repo/workspace/migrations';
import {
  childrenOf,
  emptyDocument,
  restrictToRenderScope,
} from '../../src/model/document';
import {
  fromSceneGraph,
  fromWorkspace,
  fromWorkspaceRenderScope,
} from '../../src/scene/fromWorkspace';
import {
  baseNodeFromCrystalNode,
  crystalNodeFromBaseNode,
} from '../../src/scene/nodeConversion';
import { print } from '../../src/text/print';
import { preservesPrintedNode } from '../../src/scene/preservesPrintedNode';

let doc: WorkspaceDoc;
afterEach(async () => {
  await doc?.destroy();
});

describe('fromWorkspace', () => {
  it('reports rounding only for the canonical copy of a colliding legacy ID', async () => {
    doc = await WorkspaceTesting.open({
      workspaceId: 'colliding-precision',
      backend: 'yjs',
    });
    const first = doc.getPages()[0]!;
    const second = doc.getPage(doc.addPage('Second'))!;
    const scoped = (id: string) => {
      let rounded = false;
      fromWorkspaceRenderScope(doc, { rootIds: [id] }, () => {
        rounded = true;
      });
      return rounded;
    };
    await doc.atomic('seed', () => {
      for (const [id, precisePage] of [
        ['rounded', first],
        ['exact', second],
      ] as const) {
        for (const page of [first, second]) {
          page.sceneGraph.addNode({ ...createTestNode('rect'), id }, null);
          if (page === precisePage) {
            page.sceneGraph.updateComponent(
              id,
              'transform',
              { width: 10.1234567 },
              { preserveFractionalTransform: true },
            );
          }
        }
      }
    });
    expect(scoped('rounded')).toBe(true);
    expect(scoped('exact')).toBe(false);
  });

  it('judges rounding for geometry by what the attribute table says reaches geometry', async () => {
    doc = await WorkspaceTesting.open({ workspaceId: 'geometry-precision' });
    const graph = doc.getPages()[0]!.sceneGraph;
    graph.addNode({ ...createTestNode('rect'), id: 'paint' }, null);
    graph.addNode({ ...createTestNode('rect'), id: 'box' }, null);
    graph.updateComponent('paint', 'appearance', { opacity: 0.123456 });
    graph.updateComponent('paint', 'cornerRadius', {
      cornerRadius: { kind: 'uniform', value: 2.123456 },
    });
    graph.updateComponent(
      'box',
      'transform',
      { width: 10.1234567 },
      { preserveFractionalTransform: true },
    );
    const rounded = (id: string, precision: 'exact' | 'geometry') => {
      let loss = false;
      fromWorkspaceRenderScope(
        doc,
        { rootIds: [id] },
        () => {
          loss = true;
        },
        precision,
      );
      return loss;
    };
    expect(rounded('paint', 'exact')).toBe(true);
    expect(rounded('paint', 'geometry')).toBe(false);
    expect(rounded('box', 'geometry')).toBe(true);
  });

  it('invalidates a live precision check when a text body is edited in place', async () => {
    doc = await WorkspaceTesting.open({
      workspaceId: 'text-precision',
      backend: 'yjs',
    });
    const page = doc.getPages()[0]!;
    const graph = page.sceneGraph;
    graph.addNode({ ...createNode('text'), id: 'label' }, null);
    const node = graph.getNode('label')!;
    setPlainTextOnYFragment(node.components.text!.doc, 'Hello');
    expect(preservesPrintedNode(node, page.id, 'geometry')).toBe(true);
    graph.editTextBody('label', (body) =>
      body.applyMark('fontSize', 17.123456),
    );
    expect(preservesPrintedNode(node, page.id, 'geometry')).toBe(false);
    graph.editTextBody('label', (body) => body.applyMark('fontSize', 17));
    expect(preservesPrintedNode(node, page.id, 'geometry')).toBe(true);
  });

  it('reuses the Token projection and preserves the ordered selection after an edit', async () => {
    doc = await WorkspaceTesting.open({ workspaceId: 'scoped-projection' });
    const firstProjection = fromWorkspaceRenderScope(doc, { rootIds: [] });
    expect(fromWorkspaceRenderScope(doc, { rootIds: [] }).tokenSets).toBe(
      firstProjection.tokenSets,
    );
    doc.tokenStore.addSet({ id: 'set', name: 'Set', tokens: {} });
    const changed = fromWorkspaceRenderScope(doc, { rootIds: [] });
    expect(changed.tokenSets).not.toBe(firstProjection.tokenSets);
    expect(changed.tokenSets).toEqual(fromWorkspace(doc).tokenSets);

    const first = doc.getPages()[0]!;
    const second = doc.getPage(doc.addPage('Second'))!;
    await doc.atomic('seed', () => {
      for (const page of [first, second]) {
        page.sceneGraph.addNode(
          { ...createNode('frame'), id: 'shared', name: page.name },
          null,
        );
        page.sceneGraph.addNode(
          { ...createNode('rect'), id: page.id + '-child' },
          'shared',
        );
      }
      second.sceneGraph.addNode({ ...createNode('frame'), id: 'unique' }, null);
    });
    const full = fromWorkspace(doc);
    for (const scope of [
      { rootIds: ['unique'] },
      { rootIds: ['shared'] },
      { rootIds: [first.id + '-child'] },
      { rootIds: [], pageId: second.id },
      { rootIds: ['missing'] },
    ]) {
      expect(fromWorkspaceRenderScope(doc, scope)).toEqual(
        restrictToRenderScope(full, scope),
      );
    }
  });

  it('reads only the requested Compact pages and their component dependencies after a lazy reopen', async () => {
    const seed = await WorkspaceTesting.openCompact({
      workspaceId: 'lazy-source',
    });
    const active = seed.getPages()[0]!.id;
    const other = seed.addPage('Unrelated');
    const library = seed.addPage('Components');
    const scope = { rootIds: ['instance'] };
    try {
      await seed.atomic('seed', () => {
        const scene = seed.getPage(active)!.sceneGraph;
        scene.addNode({ ...createNode('rect'), id: 'plain' }, null);
        scene.addNode(
          {
            ...createNode('frame', {
              instance: { componentSetId: 'set', variantId: 'v' },
            }),
            id: 'instance',
          },
          null,
        );
        // An instance on this cold page names both source rows without owning either.
        seed.getPage(other)!.sceneGraph.addNode(
          {
            ...createNode('frame', {
              instance: { componentSetId: 'set', variantId: 'v' },
            }),
            id: 'unrelated',
          },
          null,
        );
        const components = seed.getPage(library)!.sceneGraph;
        components.addNode(
          {
            ...createNode('frame', {
              componentSet: { defaultVariantId: 'v', variantAxes: [] },
            }),
            id: 'set',
          },
          null,
        );
        components.addNode(
          {
            ...createNode('frame', { componentVariant: { coordinates: {} } }),
            id: 'v',
          },
          'set',
        );
      });
      const expected = restrictToRenderScope(fromWorkspace(seed), scope);
      const { committed } = decodeCompactWorkspaceCapture(
        seed.captureSnapshot().update,
      );
      doc = await WorkspaceDoc.createEphemeral({
        workspaceId: seed.id,
        backend: 'compact',
        compact: {
          snapshot: committed,
          eagerPages: false,
          firstPageId: active,
        },
      });
      const isCold = (pageId: string) =>
        !doc.getPage(pageId)!.isSceneGraphLoaded &&
        !doc.compactDocument!.isPageLoaded(pageId);
      expect(isCold(other) && isCold(library)).toBe(true);
      expect([
        ...fromWorkspaceRenderScope(doc, { rootIds: ['plain'] }).nodes.keys(),
      ]).toEqual(['plain']);
      expect(
        fromWorkspaceRenderScope(doc, { rootIds: ['absent'] }).nodes.size,
      ).toBe(0);
      expect(isCold(other) && isCold(library)).toBe(true);
      expect(fromWorkspaceRenderScope(doc, scope)).toEqual(expected);
      expect(doc.getPage(library)!.isSceneGraphLoaded).toBe(true);
      expect(isCold(other)).toBe(true);
    } finally {
      await seed.destroy();
    }
  });

  it('projects and prints a deeply nested frame without losing its innermost content', () => {
    const graph = createStandaloneSceneGraph();
    const pageId = 'deep';
    const depth = 6000;
    graph.batchUpdate(() => {
      for (let i = 0; i < depth; i++) {
        const node = createTestNode('frame');
        node.id = String(i);
        graph.addNode(node, i ? String(i - 1) : null);
      }
    });
    const source = fromSceneGraph(graph, pageId, {
      ...emptyDocument(),
      pages: [{ id: pageId, name: pageId }],
    });
    expect(source.nodes.size).toBe(depth);
    const text = print(source);
    expect(text).toContain(`id="${depth - 1}"`);
    expect(text.match(/<\/Frame>/g)).toHaveLength(depth - 1);
    graph.destroy();
  });

  it('projects pages, ordered nodes, text and tokens', async () => {
    doc = await WorkspaceTesting.open({ workspaceId: 'w1' });
    const page = doc.getPages()[0]!;
    const graph = page.sceneGraph;
    await doc.atomic('seed', () => {
      const hero = createNode('frame', {
        transform: { x: 0, y: 0, width: 1440, height: 720 },
      });
      hero.id = 'hero';
      hero.name = 'Hero';
      graph.addNode(hero, null);
      const title = createNode('text', {
        transform: { x: 48, y: 48, width: 800, height: 64 },
      });
      title.id = 'title';
      title.name = 'Title';
      graph.addNode(title, 'hero');
      setPlainTextOnYFragment(
        graph.getNode('title')!.components.text!.doc,
        'Hello',
      );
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
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] },
      ],
    });
    expect(model.tokenSets).toEqual([
      {
        id: 'core',
        name: 'Core',
        status: 'enabled',
        tokens: [
          {
            path: 'color.brand',
            type: 'color',
            value: { type: 'color', source: '#5b6cff' },
          },
        ],
      },
    ]);
    expect(model.baseFontSize).toBe(doc.tokenStore.getBaseFontSize());
    expect(print(model)).toContain(
      '<Text id="title" name="Title" x={48} y={48} w={800} h={64} fill="#000000">Hello</Text>',
    );
  });

  it('fromSceneGraph builds one page in one pass, in getChildIds order, without mutating `into`', async () => {
    doc = await WorkspaceTesting.open({ workspaceId: 'w2' });
    const page = doc.getPages()[0]!;
    const graph = page.sceneGraph;
    await doc.atomic('seed', () => {
      const frame = createNode('frame', {
        transform: { x: 0, y: 0, width: 400, height: 400 },
      });
      frame.id = 'frame';
      frame.name = 'Frame';
      graph.addNode(frame, null);
      const child1 = createNode('rect', {
        transform: { x: 0, y: 0, width: 10, height: 10 },
      });
      child1.id = 'child1';
      child1.name = 'Child1';
      graph.addNode(child1, 'frame');
      const child2 = createNode('rect', {
        transform: { x: 0, y: 0, width: 10, height: 10 },
      });
      child2.id = 'child2';
      child2.name = 'Child2';
      graph.addNode(child2, 'frame');
      const child3 = createNode('rect', {
        transform: { x: 0, y: 0, width: 10, height: 10 },
      });
      child3.id = 'child3';
      child3.name = 'Child3';
      graph.addNode(child3, 'frame');
      const sibling = createNode('rect', {
        transform: { x: 0, y: 0, width: 10, height: 10 },
      });
      sibling.id = 'sibling';
      sibling.name = 'Sibling';
      graph.addNode(sibling, null);
    });

    const into = emptyDocument();
    const out = fromSceneGraph(graph, page.id, into);

    expect(childrenOf(out, `page:${page.id}`)).toEqual(graph.getChildIds(null));
    expect(childrenOf(out, 'node:frame')).toEqual(graph.getChildIds('frame'));
    expect(out.nodes.size).toBe(5);
    expect(into.nodes.size).toBe(0);
    expect(into.childOrder.size).toBe(0);
  });

  it('node conversion round-trips through the engine', () => {
    const source = createNode('rect', {
      transform: { x: 1, y: 2, width: 3, height: 4, rotation: 10 },
    });
    source.id = 'r';
    source.name = 'R';
    const crystal = crystalNodeFromBaseNode(source, 'p');
    const { node, diagnostics } = baseNodeFromCrystalNode(crystal);
    expect(diagnostics).toEqual([]);
    expect(node).toMatchObject({
      id: 'r',
      name: 'R',
      type: 'rect',
      parentId: null,
    });
    expect(crystalNodeFromBaseNode(node, 'p')).toEqual(crystal);
  });
});
