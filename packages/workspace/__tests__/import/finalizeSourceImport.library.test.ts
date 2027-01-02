import { describe, expect, it } from 'vitest';
import { createNode, type BaseNode } from '@repo/engine/nodes';
import type { SourceImportIR } from '@repo/engine/import';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { finalizeSourceImport } from '../../src/import/finalizeSourceImport';

function frame(id: string): BaseNode {
  const node = createNode('frame', {
    transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
  });
  node.id = id;
  node.name = id;
  node.parentId = null;
  return node;
}

function ir(user: string, library: string): SourceImportIR {
  const page = (name: string, id: string, role?: 'library') => ({
    meta: role ? { name, role } : { name },
    nodes: [frame(id)],
    rootIds: [id],
    imageNodeAssets: new Map<string, string>(),
  });
  return {
    pages: [page('Design', user), page('Internal', library, 'library')],
    assets: new Map(),
    warnings: [],
  };
}

it('writes the shaders an import brings with its nodes, in one step', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'finalize-programs' });
  const program = {
    id: 'shader-1',
    name: 'Sky',
    role: 'fill' as const,
    source: 'half4 main(float2 p) { return half4(1); }',
    inputs: [],
  };
  await finalizeSourceImport(
    doc,
    { ...ir('a', 'lib-a'), programs: [program] },
    { label: 'Import' },
  );
  expect(doc.programs.get('shader-1')).toEqual(program);
  doc.undo.undo();
  expect(doc.getUserPages()[0]!.sceneGraph.getNode('a')).toBeUndefined();
  await doc.destroy();
});

it('writes the tokens an import brings and binds its nodes to them, in one step', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'finalize-tokens' });
  const width = { kind: 'transform', field: 'width' } as const;
  await finalizeSourceImport(
    doc,
    {
      ...ir('a', 'lib-a'),
      tokens: {
        set: 'Paper',
        tokens: [{ path: 'card', type: 'sizing', source: '50px' }],
        bindings: [
          { nodeId: 'a', target: width, path: 'card' },
          { nodeId: 'gone', target: width, path: 'card' },
        ],
      },
    },
    { label: 'Import' },
  );
  const node = () => doc.getUserPages()[0]!.sceneGraph.getNode('a');
  expect([...doc.tokenStore.getSets().values()]).toMatchObject([
    { name: 'Paper' },
  ]);
  expect(node()!.components.valueSources?.sources).toEqual({
    'transform:width': { source: '{card}' },
  });
  doc.undo.undo();
  expect(node()).toBeUndefined();
  expect(doc.tokenStore.getSets().size).toBe(0);
  await doc.destroy();
});

it('uses the tokens it finds, and adds beside those that stand for another value', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'finalize-again' });
  const store = doc.tokenStore;
  const bring = (node: string, source: string) =>
    finalizeSourceImport(
      doc,
      {
        ...ir(node, `lib-${node}`),
        tokens: {
          set: 'Paper',
          tokens: [{ path: 'card', type: 'sizing', source }],
          bindings: [
            {
              nodeId: node,
              target: { kind: 'transform', field: 'width' },
              path: 'card',
            },
          ],
        },
      },
      { label: 'Import' },
    );
  const tokens = () =>
    [...store.getSets().values()].map(({ name, tokens: held }) => [
      name,
      [...held.values()].map(({ path, value }) => [path, value]),
    ]);
  const boundTo = (node: string) =>
    doc.getPages().flatMap((page) => {
      const sources =
        page.sceneGraph.getNode(node)?.components.valueSources?.sources;
      return Object.values(sources ?? {}).map(({ source }) => source);
    });
  const sized = (source: string) => ({ type: 'sizing', source });

  await bring('a', '50px');
  await bring('b', '50px');
  expect(tokens()).toEqual([['Paper', [['card', sized('50px')]]]]);
  expect(boundTo('b')).toEqual(['{card}']);

  await bring('c', '60px');
  await bring('d', '60px');
  expect(tokens()).toEqual([
    [
      'Paper',
      [
        ['card', sized('50px')],
        ['card-2', sized('60px')],
      ],
    ],
  ]);
  expect([boundTo('a'), boundTo('c'), boundTo('d')]).toEqual([
    ['{card}'],
    ['{card-2}'],
    ['{card-2}'],
  ]);
  doc.undo.undo();
  doc.undo.undo();
  expect(tokens()).toEqual([['Paper', [['card', sized('50px')]]]]);
  await doc.destroy();
});

describe('finalizeSourceImport library pages', () => {
  it("writes a library IR page to the document's library page and never onto a user page", async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'finalize-lib' });
    const first = doc.getUserPages()[0]!.id;
    const result = await finalizeSourceImport(doc, ir('a', 'lib-a'), {
      label: 'Import',
    });
    const library = doc.getLibraryPage()!;
    expect(library.name).toBe('Library components');
    expect(result.rootIdsByPage.get(first)).toEqual(['a']);
    expect(result.rootIdsByPage.get(library.id)).toEqual(['lib-a']);
    expect(doc.getUserPages().map((p) => p.id)).toEqual([first]);
    expect(doc.getUserPages()[0]!.sceneGraph.getNode('lib-a')).toBeUndefined();
    await doc.destroy();
  });

  it('adds a second import to the same library page', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'finalize-lib-2' });
    await finalizeSourceImport(doc, ir('a', 'lib-a'), { label: 'Import' });
    await finalizeSourceImport(doc, ir('b', 'lib-b'), { label: 'Import' });
    const libraries = doc.getPages().filter((p) => p.role === 'library');
    expect(libraries).toHaveLength(1);
    expect(libraries[0]!.sceneGraph.getRootIds()).toEqual(
      expect.arrayContaining(['lib-a', 'lib-b']),
    );
    expect(libraries[0]!.name).toBe('Library components');
    await doc.destroy();
  });

  it('undoes an import that created the library page in one step', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'finalize-lib-one-undo',
    });
    await finalizeSourceImport(doc, ir('a', 'lib-a'), { label: 'Import' });
    expect(doc.undo.peekUndoLabel()).toBe('Import');
    doc.undo.undo();
    expect(doc.getUserPages()[0]!.sceneGraph.getNode('a')).toBeUndefined();
    expect(doc.getLibraryPage()?.sceneGraph.getNode('lib-a')).toBeUndefined();
    expect(doc.undo.undoStackLength).toBe(0);
    await doc.destroy();
  });

  it('takes the library content back with an undone import', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'finalize-lib-undo',
    });
    await finalizeSourceImport(doc, ir('a', 'lib-a'), { label: 'Import' });
    const library = doc.getLibraryPage()!;
    doc.undo.undo();
    expect(library.sceneGraph.getNode('lib-a')).toBeUndefined();
    doc.undo.redo();
    expect(library.sceneGraph.getNode('lib-a')).toBeDefined();
    await doc.destroy();
  });
});
