import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNode, MAX_NODE_NAME_LENGTH } from '@repo/engine/nodes';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { unpack } from '../../src/container/container';
import { diff } from '../../src/diff/diff';
import {
  childrenOf,
  documentEquals,
  emptyDocument,
  withNode,
} from '../../src/model/document';
import type {
  CrystalAttrValue,
  CrystalDocument,
  CrystalNode,
} from '../../src/model/types';
import { applyPatch } from '../../src/scene/applyPatch';
import { fromWorkspace } from '../../src/scene/fromWorkspace';
import { packWorkspaceDocument } from '../../src/scene/packWorkspaceDocument';
import { parse } from '../../src/text/parse';
import { print } from '../../src/text/print';

let doc: WorkspaceDoc;
afterEach(async () => {
  await doc?.destroy();
});

describe('agent authority over the whole document', () => {
  it('lets an agent edit any existing subtree', async () => {
    const { page, model } = await open('ap-whole-1');
    await applyPatch(
      doc,
      diff(model, withNode(model, node('theirs', page, null, 'frame'))),
      { label: 'user' },
    );
    const base = fromWorkspace(doc);
    const target = withNode(base, node('child', page, 'theirs'));
    const result = await applyPatch(doc, diff(base, target), {
      label: 'Agent',
      authority: { kind: 'agent' },
    });
    expect(result.rejected).toEqual([]);
    expect(fromWorkspace(doc).nodes.get('child')?.parentId).toBe('theirs');
  });

  it('still refuses a page removal by an agent, applying the rest', async () => {
    const { page, model } = await open('ap-whole-2');
    const result = await applyPatch(
      doc,
      [
        { op: 'page', action: 'remove', id: page },
        { op: 'add', node: node('kept', page, null), index: 0 },
      ],
      { label: 'Agent', authority: { kind: 'agent' } },
    );
    expect(result.rejected.map((r) => [r.id, r.reason])).toEqual([
      [page, 'not-allowed'],
    ]);
    expect(result.applied).toBe(1);
    expect(doc.getPage(page)).toBeDefined();
    void model;
  });
});

const node = (
  id: string,
  pageId: string,
  parentId: string | null,
  type: CrystalNode['type'] = 'rect',
  extra: Record<string, unknown> = {},
): CrystalNode => ({
  id,
  type,
  pageId,
  parentId,
  attrs: { name: id, x: 0, y: 0, w: 10, h: 10, ...extra },
  text: null,
});

async function open(
  id: string,
): Promise<{ page: string; model: CrystalDocument }> {
  doc = await WorkspaceTesting.open({ workspaceId: id });
  const page = doc.getPages()[0]!.id;
  return { page, model: fromWorkspace(doc) };
}

describe('applyPatch', () => {
  it.each([undefined, 'agent'] as const)(
    'stores a grid written without a colour as a complete one (dialect: %s)',
    async (dialect) => {
      const { page, model } = await open(`ap-grid-${dialect}`);
      const written = withNode(
        model,
        node('framed', page, null, 'frame', {
          grids: [{ pattern: 'columns', visible: true, count: 12, gutter: 20 }],
        }),
      );
      const parsed = parse(print(written), { mode: 'strict', dialect });
      expect(parsed.diagnostics).toEqual([]);
      const result = await applyPatch(doc, diff(model, parsed.doc), {
        label: 'write',
      });
      expect(result.rejected).toEqual([]);
      expect(
        doc.getPage(page)?.sceneGraph.getNode('framed')?.components.layoutGrids,
      ).toEqual({
        grids: [
          {
            pattern: 'columns',
            visible: true,
            color: { r: 1, g: 0, b: 0, a: 0.1 },
            count: 12,
            size: 0,
            gutter: 20,
            margin: 0,
            alignment: 'stretch',
          },
        ],
      });
    },
  );

  it.each(['strict', 'lenient'] as const)(
    'round-trips an existing long layer name through a file and a %s import into Yjs',
    async (mode) => {
      doc = await WorkspaceTesting.open({
        workspaceId: `legacy-layer-name-${mode}`,
        backend: 'yjs',
      });
      const graph = doc.getPages()[0]!.sceneGraph;
      const legacy = createNode('rect');
      const name = 'x'.repeat(MAX_NODE_NAME_LENGTH + 1);
      graph.addNode(legacy, null);
      graph.updateNode(legacy.id, { name });

      const unpacked = unpack(
        await packWorkspaceDocument(doc, fromWorkspace(doc)),
      );
      expect(unpacked.ok).toBe(true);
      if (!unpacked.ok) throw new Error(unpacked.error);
      const parsed = parse(unpacked.bundle.text, { mode });
      expect(parsed.diagnostics).toEqual([]);
      expect(parsed.doc.nodes.get(legacy.id)?.attrs.name).toBe(name);

      graph.removeNode(legacy.id);
      const imported = await applyPatch(
        doc,
        diff(fromWorkspace(doc), parsed.doc),
        { label: 'Import .crystal' },
      );
      expect(imported.rejected).toEqual([]);
      expect(graph.getNode(legacy.id)?.name).toBe(name);

      const edited = await applyPatch(
        doc,
        [{ op: 'set', id: legacy.id, attrs: { x: 20 }, unset: [] }],
        { label: 'Move legacy layer', authority: { kind: 'agent' } },
      );
      expect(edited.rejected).toEqual([]);
      expect(graph.getNode(legacy.id)?.name).toBe(name);
      expect(graph.getNode(legacy.id)?.components.transform.x).toBe(20);
    },
  );

  it.each([
    { backend: 'compact', kind: 'user' },
    { backend: 'yjs', kind: 'agent' },
  ] as const)(
    'refuses long names authored by $kind on $backend storage',
    async ({ backend, kind }) => {
      doc = await WorkspaceTesting.open({
        workspaceId: `bounded-names-${backend}`,
        backend,
      });
      const { id: page, sceneGraph } = doc.getPages()[0]!;
      const existing = createNode('rect');
      sceneGraph.addNode(existing, null);
      const name = 'x'.repeat(MAX_NODE_NAME_LENGTH + 1);
      const result = await applyPatch(
        doc,
        [
          {
            op: 'add',
            node: node('new', page, null, 'rect', { name }),
            index: 0,
          },
          { op: 'set', id: existing.id, attrs: { name }, unset: [] },
        ],
        { label: 'Write names', authority: { kind } },
      );

      expect(result.rejected).toEqual([
        expect.objectContaining({
          id: 'new',
          reason: 'invalid-attrs',
          message: expect.stringContaining(String(MAX_NODE_NAME_LENGTH)),
        }),
        expect.objectContaining({
          id: existing.id,
          reason: 'invalid-attrs',
          message: expect.stringContaining(String(MAX_NODE_NAME_LENGTH)),
        }),
      ]);
      expect(sceneGraph.getNode('new')).toBeUndefined();
      expect(sceneGraph.getNode(existing.id)?.name).toBe(existing.name);
    },
  );

  it('applies a diff so that fromWorkspace matches the target, including pages and tokens', async () => {
    const { model } = await open('ap-1');
    let target: CrystalDocument = {
      ...emptyDocument(),
      pages: [
        { id: 'home', name: 'Home' },
        { id: 'two', name: 'Two' },
      ],
      tokenSets: [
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
      ],
    };
    target = withNode(
      target,
      node('f1', 'home', null, 'frame', { fill: '#0b1020' }),
    );
    target = withNode(
      target,
      node('a', 'home', 'f1', 'rect', { fill: '#00ff00' }),
    );
    target = withNode(
      target,
      node('t', 'two', null, 'text', { fill: '#000000' }),
    );
    target = {
      ...target,
      nodes: new Map(target.nodes).set('t', {
        ...target.nodes.get('t')!,
        text: parse(
          '<Text id="t" x={0} y={0} w={1} h={1}>Hi <b>there</b></Text>',
          { mode: 'lenient', fragment: { pageId: 'two', parentId: null } },
        ).doc.nodes.get('t')!.text,
      }),
    };
    const result = await applyPatch(doc, diff(model, target), {
      label: 'Import',
    });
    expect(result.rejected).toEqual([]);
    expect(documentEquals(fromWorkspace(doc), target)).toBe(true);
    expect(doc.undo.peekUndoLabel()).toBe('Import');
  });

  it('rejects an add the parent cannot accept, and every add beneath it, leaving the rest applied', async () => {
    const { page, model } = await open('ap-2');
    let target = withNode(model, node('frame', page, null, 'frame'));
    target = withNode(target, node('sec', page, 'frame', 'section'));
    target = withNode(target, node('inner', page, 'sec'));
    target = withNode(target, node('ok', page, null));
    const result = await applyPatch(doc, diff(model, target), { label: 'Add' });
    expect(result.rejected.map((r) => [r.id, r.reason])).toEqual([
      ['sec', 'cannot-accept-child'],
      ['inner', 'missing-parent'],
    ]);
    const after = fromWorkspace(doc);
    expect(childrenOf(after, `page:${page}`)).toEqual(['frame', 'ok']);
    expect(after.nodes.has('sec')).toBe(false);
  });

  it('clamps out-of-range indices and moves a subtree across pages', async () => {
    const { page, model } = await open('ap-4');
    let target: CrystalDocument = {
      ...model,
      pages: [...model.pages, { id: 'two', name: 'Two' }],
    };
    target = withNode(target, node('f', page, null, 'frame'));
    target = withNode(target, node('c', page, 'f'));
    await applyPatch(doc, diff(model, target), { label: 'seed' });
    const base = fromWorkspace(doc);
    const result = await applyPatch(
      doc,
      [
        { op: 'move', id: 'f', pageId: 'two', parentId: null, index: 42 },
        { op: 'reorder', pageId: 'two', parentId: 'f', order: ['ghost', 'c'] },
      ],
      { label: 'move' },
    );
    expect(result.rejected).toEqual([]);
    const after = fromWorkspace(doc);
    expect(childrenOf(after, `page:${page}`)).toEqual([]);
    expect(childrenOf(after, 'page:two')).toEqual(['f']);
    expect(after.nodes.get('c')).toMatchObject({
      pageId: 'two',
      parentId: 'f',
    });
    expect(base.nodes.get('c')?.attrs).toEqual(after.nodes.get('c')?.attrs);
  });

  it('writes only the components whose attributes changed', async () => {
    const { page, model } = await open('ap-5');
    const seeded = withNode(
      model,
      node('r', page, null, 'rect', { fill: '#ff0000' }),
    );
    await applyPatch(doc, diff(model, seeded), { label: 'seed' });
    const graph = doc.getPages()[0]!.sceneGraph;
    const before = graph.getNode('r')!;
    await applyPatch(
      doc,
      [{ op: 'set', id: 'r', attrs: { x: 5 }, unset: [] }],
      { label: 'nudge' },
    );
    const after = graph.getNode('r')!;
    expect(after.components.transform.x).toBe(5);
    expect(after.components.fills).toBe(before.components.fills); // untouched slot keeps its reference (structural sharing)
  });

  it('rejects an add whose page does not exist, an add with a colliding id, and a set on a missing node', async () => {
    const { model } = await open('ap-6');
    const result = await applyPatch(
      doc,
      [
        { op: 'add', node: node('orphan', 'nope', null), index: 0 },
        { op: 'set', id: 'ghost', attrs: { x: 1 }, unset: [] },
      ],
      { label: 'bad' },
    );
    expect(result.rejected.map((r) => [r.id, r.reason])).toEqual([
      ['orphan', 'missing-page'],
      ['ghost', 'missing-node'],
    ]);
    expect(fromWorkspace(doc).nodes.has('orphan')).toBe(false);
    void model;
  });

  it('rejects an add whose id already exists and reports invalid attrs', async () => {
    const { page, model } = await open('ap-7');
    const seeded = withNode(model, node('dup', page, null));
    await applyPatch(doc, diff(model, seeded), { label: 'seed' });
    const result = await applyPatch(
      doc,
      [
        { op: 'add', node: node('dup', page, null), index: 0 },
        { op: 'set', id: 'dup', attrs: { w: -5 }, unset: [] },
      ],
      { label: 'bad' },
    );
    expect(result.rejected.map((r) => [r.id, r.reason])).toEqual([
      ['dup', 'id-collision'],
      ['dup', 'invalid-attrs'],
    ]);
  });

  it('rejects a page removal by an agent, and reports an unknown page rename', async () => {
    const { page } = await open('ap-8');
    const result = await applyPatch(
      doc,
      [{ op: 'page', action: 'remove', id: page }],
      { label: 'agent removes page', authority: { kind: 'agent' } },
    );
    expect(result.rejected.map((r) => [r.id, r.reason])).toEqual([
      [page, 'not-allowed'],
    ]);
    expect(doc.getPage(page)).toBeDefined();

    const result2 = await applyPatch(
      doc,
      [{ op: 'page', action: 'rename', id: 'nope', name: 'X' }],
      { label: 'rename missing' },
    );
    expect(result2.rejected.map((r) => [r.id, r.reason])).toEqual([
      ['nope', 'missing-page'],
    ]);
  });

  it('reports an engine error adding a token set whose name conflicts with an existing one', async () => {
    const { model } = await open('ap-9');
    void model;
    doc.tokenStore.addSet({ id: 'core', name: 'Core', tokens: {} });
    const result = await applyPatch(
      doc,
      [
        {
          op: 'tokenSet',
          action: 'add',
          set: { id: 'other', name: 'Core', status: 'enabled', tokens: [] },
          index: 0,
        },
      ],
      { label: 'dup name' },
    );
    expect(result.rejected).toHaveLength(1);
    expect(result.rejected[0]!.reason).toBe('engine-error');
  });

  it('reorders token sets, and reports an engine error for an incomplete permutation', async () => {
    const { model } = await open('ap-10');
    void model;
    doc.tokenStore.addSet({ id: 'a', name: 'A', tokens: {} });
    doc.tokenStore.addSet({ id: 'b', name: 'B', tokens: {} });
    const result = await applyPatch(
      doc,
      [{ op: 'tokenSet', action: 'reorder', order: ['b', 'a'] }],
      { label: 'reorder' },
    );
    expect(result.rejected).toEqual([]);
    expect(doc.tokenStore.getSetOrder()).toEqual(['b', 'a']);

    const bad = await applyPatch(
      doc,
      [{ op: 'tokenSet', action: 'reorder', order: ['b'] }],
      { label: 'bad reorder' },
    );
    expect(bad.rejected).toHaveLength(1);
    expect(bad.rejected[0]!.reason).toBe('engine-error');
  });

  it('reports a failed cross-page transfer without changing either page', async () => {
    const { page, model } = await open('ap-11');
    let target: CrystalDocument = {
      ...model,
      pages: [...model.pages, { id: 'two', name: 'Two' }],
    };
    target = withNode(target, node('f', page, null, 'frame'));
    target = withNode(target, node('a', page, 'f'));
    target = withNode(target, node('b', page, 'f'));
    await applyPatch(doc, diff(model, target), { label: 'seed' });
    const before = fromWorkspace(doc);

    const targetGraph = doc.getPage('two')!.sceneGraph;
    const spy = vi
      .spyOn(targetGraph, 'transferSubtreeFrom')
      .mockImplementation(() => {
        throw new Error('boom');
      });
    try {
      const result = await applyPatch(
        doc,
        [{ op: 'move', id: 'f', pageId: 'two', parentId: null, index: 0 }],
        { label: 'move' },
      );
      expect(result.rejected.map((r) => [r.id, r.reason])).toEqual([
        ['f', 'engine-error'],
      ]);
    } finally {
      spy.mockRestore();
    }
    // Nothing landed on the target and nothing left the source: the atomic never commits
    // a half-moved subtree.
    expect(documentEquals(fromWorkspace(doc), before)).toBe(true);
  });

  it('does not misreport an add under a node whose own `set` was rejected as missing-parent', async () => {
    const { page, model } = await open('ap-12');
    const seeded = withNode(model, node('user', page, null, 'frame'));
    await applyPatch(doc, diff(model, seeded), { label: 'seed' });
    const result = await applyPatch(
      doc,
      [
        { op: 'set', id: 'user', attrs: { w: -1 }, unset: [] }, // rejected: 'user' still exists afterward
        { op: 'add', node: node('child', page, 'user'), index: 0 }, // 'user' is a real, existing parent
      ],
      { label: 'mixed' },
    );
    expect(result.rejected.map((r) => [r.id, r.reason])).toEqual([
      ['user', 'invalid-attrs'],
    ]);
    const after = fromWorkspace(doc);
    expect(childrenOf(after, 'node:user')).toEqual(['child']);
  });

  it('swaps two token set names without any rejection', async () => {
    const { model } = await open('ap-13');
    void model;
    await applyPatch(
      doc,
      [
        {
          op: 'tokenSet',
          action: 'add',
          set: { id: 'a', name: 'A', status: 'enabled', tokens: [] },
          index: 0,
        },
        {
          op: 'tokenSet',
          action: 'add',
          set: { id: 'b', name: 'B', status: 'enabled', tokens: [] },
          index: 1,
        },
      ],
      { label: 'seed' },
    );
    const result = await applyPatch(
      doc,
      [
        { op: 'tokenSet', action: 'update', id: 'a', name: 'B' },
        { op: 'tokenSet', action: 'update', id: 'b', name: 'A' },
      ],
      { label: 'swap' },
    );
    expect(result.rejected).toEqual([]);
    expect(doc.tokenStore.getSet('a')?.name).toBe('B');
    expect(doc.tokenStore.getSet('b')?.name).toBe('A');
  });

  it("updates one token set's status without clearing the active theme or disturbing another set's status", async () => {
    const { model } = await open('ap-14');
    const seeded: CrystalDocument = {
      ...model,
      tokenSets: [
        { id: 'core', name: 'Core', status: 'enabled', tokens: [] },
        { id: 'brand', name: 'Brand', status: 'disabled', tokens: [] },
      ],
      themeGroups: [
        {
          id: 'g',
          name: 'G',
          activeThemeId: 'light',
          themes: [
            {
              id: 'light',
              name: 'Light',
              sets: { core: 'enabled', brand: 'disabled' },
            },
          ],
        },
      ],
    };
    await applyPatch(doc, diff(model, seeded), { label: 'seed' });
    const base = fromWorkspace(doc);
    const target: CrystalDocument = {
      ...base,
      tokenSets: base.tokenSets.map((s) =>
        s.id === 'core' ? { ...s, status: 'reference-only' } : s,
      ),
    };
    const result = await applyPatch(doc, diff(base, target), {
      label: 'status',
    });
    expect(result.rejected).toEqual([]);
    expect(documentEquals(fromWorkspace(doc), target)).toBe(true);
  });

  it('clamps a negative index to zero for add and for a cross-page move', async () => {
    const { page, model } = await open('ap-15');
    let target: CrystalDocument = {
      ...model,
      pages: [...model.pages, { id: 'two', name: 'Two' }],
    };
    target = withNode(target, node('x', page, null));
    target = withNode(target, node('y', 'two', null));
    await applyPatch(doc, diff(model, target), { label: 'seed' });

    const addResult = await applyPatch(
      doc,
      [{ op: 'add', node: node('neg', page, null), index: -5 }],
      { label: 'neg-add' },
    );
    expect(addResult.rejected).toEqual([]);
    expect(childrenOf(fromWorkspace(doc), `page:${page}`)).toEqual([
      'neg',
      'x',
    ]);

    const moveResult = await applyPatch(
      doc,
      [{ op: 'move', id: 'x', pageId: 'two', parentId: null, index: -9 }],
      { label: 'neg-move' },
    );
    expect(moveResult.rejected).toEqual([]);
    expect(childrenOf(fromWorkspace(doc), 'page:two')).toEqual(['x', 'y']);
  });

  it('lets an agent add to a node moved to become a page root', async () => {
    const { page, model } = await open('ap-16');
    let seeded = withNode(model, node('mine', page, null, 'frame'));
    seeded = withNode(seeded, node('child', page, 'mine', 'frame'));
    await applyPatch(doc, diff(model, seeded), { label: 'seed' });
    const result = await applyPatch(
      doc,
      [
        { op: 'move', id: 'child', pageId: page, parentId: null, index: 0 },
        { op: 'add', node: node('grandchild', page, 'child'), index: 0 },
      ],
      { label: 'agent', authority: { kind: 'agent' } },
    );
    expect(result.rejected).toEqual([]);
    const after = fromWorkspace(doc);
    expect(childrenOf(after, 'node:child')).toEqual(['grandchild']);
  });

  it('restores the original name when a rejected token-set rename would otherwise commit the temporary name', async () => {
    const { model } = await open('ap-21');
    void model;
    await applyPatch(
      doc,
      [
        {
          op: 'tokenSet',
          action: 'add',
          set: { id: 'a', name: 'A', status: 'enabled', tokens: [] },
          index: 0,
        },
        {
          op: 'tokenSet',
          action: 'add',
          set: { id: 'c', name: 'C', status: 'enabled', tokens: [] },
          index: 1,
        },
      ],
      { label: 'seed' },
    );
    const result = await applyPatch(
      doc,
      [{ op: 'tokenSet', action: 'update', id: 'a', name: 'C' }],
      { label: 'bad rename' },
    );
    expect(result.rejected).toHaveLength(1);
    expect(result.rejected[0]!.reason).toBe('engine-error');
    expect(doc.tokenStore.getSet('a')?.name).toBe('A');
  });

  it('picks a temp name unique against a pre-existing crystal-tmp- collision, so a swap still lands cleanly', async () => {
    const { model } = await open('ap-22');
    void model;
    await applyPatch(
      doc,
      [
        {
          op: 'tokenSet',
          action: 'add',
          set: {
            id: 'other',
            name: 'crystal-tmp-a',
            status: 'enabled',
            tokens: [],
          },
          index: 0,
        },
        {
          op: 'tokenSet',
          action: 'add',
          set: { id: 'a', name: 'A', status: 'enabled', tokens: [] },
          index: 1,
        },
        {
          op: 'tokenSet',
          action: 'add',
          set: { id: 'b', name: 'B', status: 'enabled', tokens: [] },
          index: 2,
        },
      ],
      { label: 'seed' },
    );
    const result = await applyPatch(
      doc,
      [
        { op: 'tokenSet', action: 'update', id: 'a', name: 'B' },
        { op: 'tokenSet', action: 'update', id: 'b', name: 'A' },
      ],
      { label: 'swap' },
    );
    expect(result.rejected).toEqual([]);
    expect(doc.tokenStore.getSet('other')?.name).toBe('crystal-tmp-a'); // untouched
    expect(doc.tokenStore.getSet('a')?.name).toBe('B');
    expect(doc.tokenStore.getSet('b')?.name).toBe('A');
  });

  it('reports an engine-error rejection instead of aborting the whole patch when a same-page moveNode throws', async () => {
    const { page, model } = await open('ap-23');
    let target = withNode(model, node('f', page, null, 'frame'));
    target = withNode(target, node('c', page, 'f'));
    target = withNode(target, node('ok', page, null));
    await applyPatch(doc, diff(model, target), { label: 'seed' });
    const graph = doc.getPages()[0]!.sceneGraph;
    const spy = vi.spyOn(graph, 'moveNode').mockImplementation(() => {
      throw new Error('boom');
    });
    let result: Awaited<ReturnType<typeof applyPatch>>;
    try {
      result = await applyPatch(
        doc,
        [
          { op: 'move', id: 'c', pageId: page, parentId: null, index: 0 },
          { op: 'set', id: 'ok', attrs: { x: 5 }, unset: [] },
        ],
        { label: 'move' },
      );
    } finally {
      spy.mockRestore();
    }
    expect(result.rejected.map((r) => [r.id, r.reason])).toEqual([
      ['c', 'engine-error'],
    ]);
    // the rest of the patch still applied: the throw did not abort the whole atomic
    expect(fromWorkspace(doc).nodes.get('ok')?.attrs.x).toBe(5);
  });

  it('continues applying remaining theme groups after one fails, and counts the op applied only when nothing failed', async () => {
    const { model } = await open('ap-24');
    const target: CrystalDocument = {
      ...model,
      themeGroups: [
        { id: 'bad', name: 'Bad{Name}', activeThemeId: null, themes: [] },
        {
          id: 'good',
          name: 'Good',
          activeThemeId: 'y',
          themes: [{ id: 'y', name: 'Y', sets: {} }],
        },
      ],
    };
    const result = await applyPatch(
      doc,
      [{ op: 'themes', groups: target.themeGroups }],
      { label: 'themes' },
    );
    expect(result.rejected.map((r) => [r.id, r.reason])).toEqual([
      ['bad', 'engine-error'],
    ]);
    expect(result.applied).toBe(0);
    expect(doc.tokenStore.getTokenThemeGroup('good')).toBeDefined();
    expect(doc.tokenStore.getActiveTokenThemes().get('good')).toBe('y');
  });

  it('reports an engine-error rejection when restoring an active theme fails after a status update', async () => {
    const { model } = await open('ap-25');
    const seeded: CrystalDocument = {
      ...model,
      tokenSets: [
        { id: 'core', name: 'Core', status: 'enabled', tokens: [] },
        { id: 'brand', name: 'Brand', status: 'disabled', tokens: [] },
      ],
      themeGroups: [
        {
          id: 'g',
          name: 'G',
          activeThemeId: 'light',
          themes: [
            {
              id: 'light',
              name: 'Light',
              sets: { core: 'enabled', brand: 'disabled' },
            },
          ],
        },
      ],
    };
    await applyPatch(doc, diff(model, seeded), { label: 'seed' });
    const spy = vi
      .spyOn(doc.tokenStore, 'setActiveTokenTheme')
      .mockImplementation(() => {
        throw new Error('boom');
      });
    let result: Awaited<ReturnType<typeof applyPatch>>;
    try {
      result = await applyPatch(
        doc,
        [
          {
            op: 'tokenSet',
            action: 'update',
            id: 'core',
            status: 'reference-only',
          },
        ],
        { label: 'status' },
      );
    } finally {
      spy.mockRestore();
    }
    expect(result.rejected.map((r) => [r.id, r.reason])).toEqual([
      ['g', 'engine-error'],
    ]);
  });

  it('applies a lenient parse whose node lost only a bad companion, with zero rejections', async () => {
    const { page, model } = await open('ap-lenient-companion');
    const text = `<Crystal version="1" baseFontSize={16}>\n  <Page id="${page}" name="Page 1">\n    <Frame id="f" x={0} y={0} w={100} h={100} layout="column" gap="big">\n      <Rect id="c" x={0} y={0} w={10} h={10} />\n    </Frame>\n  </Page>\n</Crystal>\n`;
    const parsed = parse(text, { mode: 'lenient' });
    const result = await applyPatch(doc, diff(model, parsed.doc), {
      label: 'lenient',
    });
    expect(result.rejected).toEqual([]);
    expect(childrenOf(fromWorkspace(doc), 'node:f')).toEqual(['c']);
    expect(fromWorkspace(doc).nodes.get('f')?.attrs.layout).toBe('column');
  });

  it('rejects a set whose paint or blend mode is malformed', async () => {
    const { page, model } = await open('ap-bad-paint');
    await applyPatch(
      doc,
      diff(model, withNode({ ...model }, node('r', page, null))),
      { label: 'seed' },
    );
    const result = await applyPatch(
      doc,
      [
        {
          op: 'set',
          id: 'r',
          attrs: { fill: [{ foo: 1 }], blend: 'nope' },
          unset: [],
        },
      ],
      { label: 'bad' },
    );
    expect(result.rejected.map((r) => r.reason)).toEqual(['invalid-attrs']);
    expect(fromWorkspace(doc).nodes.get('r')?.attrs).not.toHaveProperty(
      'blend',
    );
  });

  it('moves only the one sibling a reorder displaces, out of 1000', async () => {
    const { page, model } = await open('ap-reorder-1000');
    let seeded: CrystalDocument = model;
    for (let i = 0; i < 1000; i += 1)
      seeded = withNode(seeded, node(`n${i}`, page, null));
    await applyPatch(doc, diff(model, seeded), { label: 'seed' });
    const ids = childrenOf(fromWorkspace(doc), `page:${page}`);
    const order = [ids[999]!, ...ids.slice(0, 999)];
    const graph = doc.getPage(page)!.sceneGraph;
    const moveNode = vi.spyOn(graph, 'moveNode');
    const result = await applyPatch(
      doc,
      [{ op: 'reorder', pageId: page, parentId: null, order }],
      { label: 'reorder' },
    );
    expect(result.rejected).toEqual([]);
    expect(moveNode).toHaveBeenCalledTimes(1);
    expect(childrenOf(fromWorkspace(doc), `page:${page}`)).toEqual(order);
  });

  it('rejects a theme group whose active theme is not one of its themes, and applies every other op', async () => {
    const { page } = await open('ap-bad-active-theme');
    const result = await applyPatch(
      doc,
      [
        { op: 'add', node: node('before', page, null), index: 0 },
        {
          op: 'themes',
          groups: [
            {
              id: 'mode',
              name: 'Mode',
              activeThemeId: 'nope',
              themes: [{ id: 'light', name: 'Light', sets: {} }],
            },
          ],
        },
        { op: 'add', node: node('after', page, null), index: 1 },
      ],
      { label: 'bad active' },
    );
    expect(result.rejected.map((r) => [r.op.op, r.reason])).toEqual([
      ['themes', 'engine-error'],
    ]);
    const model = fromWorkspace(doc);
    expect(childrenOf(model, `page:${page}`)).toEqual(['before', 'after']);
    expect(model.themeGroups).toMatchObject([
      { id: 'mode', activeThemeId: null, themes: [{ id: 'light' }] },
    ]);
  });

  it('turns an unexpected engine throw into that op engine-error and keeps going', async () => {
    const { page } = await open('ap-op-guard');
    vi.spyOn(doc, 'renamePage').mockImplementation(() => {
      throw new Error('boom');
    });
    const result = await applyPatch(
      doc,
      [
        { op: 'page', action: 'rename', id: page, name: 'Renamed' },
        { op: 'add', node: node('kept', page, null), index: 0 },
      ],
      { label: 'guard' },
    );
    expect(result.rejected).toMatchObject([
      { reason: 'engine-error', message: 'boom' },
    ]);
    expect(fromWorkspace(doc).nodes.has('kept')).toBe(true);
  });

  it('rejects a set that would turn a frame with children into an Instance', async () => {
    const { page, model } = await open('ap-set-instance');
    const target = withNode(
      withNode(model, node('f', page, null, 'frame')),
      node('c', page, 'f'),
    );
    expect(
      (await applyPatch(doc, diff(model, target), { label: 'seed' })).rejected,
    ).toEqual([]);
    const result = await applyPatch(
      doc,
      [{ op: 'set', id: 'f', attrs: { of: 'v1', ofSet: 's1' }, unset: [] }],
      { label: 'to instance' },
    );
    expect(result.rejected.map((r) => r.reason)).toEqual([
      'cannot-accept-child',
    ]);
    const after = fromWorkspace(doc);
    expect(after.nodes.get('f')?.attrs).not.toHaveProperty('of');
    expect(childrenOf(after, 'node:f')).toEqual(['c']);
  });

  // Shrunk from the applyPatch invariant (seed -1045144910): the instance's empty
  // `overrides` stayed on the frame it became and printed as `overrides=[]`.
  it.each([
    ['an Instance back into a frame', { of: 'v1', ofSet: 's1' }, {}],
    ['a frame into an Instance', {}, { of: 'v1', ofSet: 's1' }],
  ] as const)('reaches the target when a set turns %s', async (_, from, to) => {
    const { page, model } = await open(`ap-retype-${Object.keys(to).length}`);
    // A frame always prints its fill, so both sides carry one.
    const fill = { fill: '#ffffff' };
    const first = withNode(
      model,
      node('s', page, null, 'frame', { ...fill, ...from }),
    );
    expect(
      (await applyPatch(doc, diff(model, first), { label: 'first' })).rejected,
    ).toEqual([]);
    const base = fromWorkspace(doc);
    const target = withNode(
      base,
      node('s', page, null, 'frame', { ...fill, ...to }),
    );
    const result = await applyPatch(doc, diff(base, target), {
      label: 'retype',
    });
    expect(result.rejected).toEqual([]);
    expect(fromWorkspace(doc).nodes.get('s')).toEqual(target.nodes.get('s'));
    expect(documentEquals(fromWorkspace(doc), target)).toBe(true);
  });

  // The same seed's next counterexample: the children landed while "s" was still an Instance.
  it.each([
    ['an Instance into a frame that gains children', true],
    ['a frame with children into an Instance', false],
  ] as const)('reaches the target when a diff turns %s', async (_, gains) => {
    const { page, model } = await open(`ap-retype-children-${gains}`);
    const fill = { fill: '#ffffff' };
    const instance = node('s', page, null, 'frame', {
      ...fill,
      of: 'v1',
      ofSet: 's1',
    });
    const frame = withNode(
      withNode(model, node('s', page, null, 'frame', fill)),
      node('c', page, 's', 'frame', fill),
    );
    const [from, to] = gains
      ? [withNode(model, instance), frame]
      : [frame, withNode(model, instance)];
    expect(
      (await applyPatch(doc, diff(model, from), { label: 'first' })).rejected,
    ).toEqual([]);
    const base = fromWorkspace(doc);
    const result = await applyPatch(doc, diff(base, to), { label: 'retype' });
    expect(result.rejected).toEqual([]);
    expect(documentEquals(fromWorkspace(doc), to)).toBe(true);
  });

  it('places an added page at its index', async () => {
    const { page } = await open('ap-page-index');
    const result = await applyPatch(
      doc,
      [
        { op: 'page', action: 'add', id: 'first', name: 'First', index: 0 },
        { op: 'page', action: 'add', id: 'last', name: 'Last', index: 2 },
        { op: 'page', action: 'add', id: 'middle', name: 'Middle', index: 1 },
      ],
      { label: 'pages' },
    );
    expect(result.rejected).toEqual([]);
    expect(fromWorkspace(doc).pages.map((p) => p.id)).toEqual([
      'first',
      'middle',
      page,
      'last',
    ]);
  });

  it('places an added token set at its index', async () => {
    await open('ap-token-set-index');
    await applyPatch(
      doc,
      [
        {
          op: 'tokenSet',
          action: 'add',
          set: { id: 'a', name: 'A', status: 'enabled', tokens: [] },
          index: 0,
        },
        {
          op: 'tokenSet',
          action: 'add',
          set: { id: 'b', name: 'B', status: 'enabled', tokens: [] },
          index: 1,
        },
      ],
      { label: 'seed' },
    );
    const result = await applyPatch(
      doc,
      [
        {
          op: 'tokenSet',
          action: 'add',
          set: { id: 'first', name: 'First', status: 'enabled', tokens: [] },
          index: 0,
        },
      ],
      { label: 'add first' },
    );
    expect(result.rejected).toEqual([]);
    expect(fromWorkspace(doc).tokenSets.map((s) => s.id)).toEqual([
      'first',
      'a',
      'b',
    ]);
  });

  it('reports a root an agent creates and permits edits inside it', async () => {
    const { page } = await open('ap-agent-created-root');
    const result = await applyPatch(
      doc,
      [
        {
          op: 'add',
          node: {
            id: 'hero',
            type: 'frame',
            pageId: page,
            parentId: null,
            attrs: { name: 'Hero', x: 0, y: 0, w: 100, h: 100 },
            text: null,
          },
          index: 0,
        },
        {
          op: 'add',
          node: {
            id: 'title',
            type: 'rect',
            pageId: page,
            parentId: 'hero',
            attrs: { name: 'T', x: 0, y: 0, w: 10, h: 10 },
            text: null,
          },
          index: 0,
        },
        { op: 'set', id: 'title', attrs: { x: 5 }, unset: [] },
      ],
      { label: 'Agent', authority: { kind: 'agent' } },
    );
    expect(result.rejected).toEqual([]);
    expect(result.createdRootIds).toEqual(['hero']);
    expect(
      doc.getPage(page)?.sceneGraph.getNode('title')?.components.transform.x,
    ).toBe(5);
  });
});

describe('collection item identity through the text', () => {
  it('prints no id for an unbound item, prints a bound one, and keeps both ids across a text edit', async () => {
    const { page, model } = await open('ap-item-identity');
    const fills = JSON.parse(
      '[{"paint":{"type":"solid","color":{"r":1,"g":0,"b":0,"a":1}},"opacity":1,"visible":true},{"paint":{"type":"solid","color":{"r":0,"g":0,"b":1,"a":1}},"opacity":0.5,"visible":true}]',
    );
    await applyPatch(
      doc,
      diff(
        model,
        withNode(model, node('box', page, null, 'rect', { fill: fills })),
      ),
      { label: 'seed' },
    );
    const graph = doc.getPage(page)!.sceneGraph;
    const stored = graph
      .getNode('box')!
      .components.fills!.fills.map((f) => f.referenceId!);
    expect(stored.every((id) => typeof id === 'string')).toBe(true);
    // The text shows what it showed before ids were mandatory: no ids.
    expect(
      JSON.stringify(fromWorkspace(doc).nodes.get('box')!.attrs.fill),
    ).not.toContain('referenceId');

    // Bind the second fill: its id is now printed.
    const bound = fromWorkspace(doc);
    const bind = { [`fill:${stored[1]}:paint`]: { source: '{brand}' } };
    await applyPatch(
      doc,
      diff(
        bound,
        withNode(bound, {
          ...bound.nodes.get('box')!,
          attrs: { ...bound.nodes.get('box')!.attrs, bind },
        }),
      ),
      { label: 'bind' },
    );
    expect(
      JSON.stringify(fromWorkspace(doc).nodes.get('box')!.attrs.fill),
    ).toContain(stored[1]);

    // An agent edits the first fill's opacity through the text: both items keep their ids.
    const before = fromWorkspace(doc);
    const box = before.nodes.get('box')!;
    const edited = (box.attrs.fill as Array<Record<string, unknown>>).map(
      (f, i) => (i === 0 ? { ...f, opacity: 0.25 } : f),
    );
    const result = await applyPatch(
      doc,
      diff(
        before,
        withNode(before, {
          ...box,
          attrs: { ...box.attrs, fill: edited as unknown as CrystalAttrValue },
        }),
      ),
      { label: 'Agent', authority: { kind: 'agent' } },
    );
    expect(result.rejected).toEqual([]);
    const after = graph.getNode('box')!.components.fills!.fills;
    expect(after.map((f) => f.referenceId)).toEqual(stored);
    expect(after[0]!.opacity).toBe(0.25);
  });
});
