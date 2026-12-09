import { afterEach, describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { applyPatch } from '../../src/scene/applyPatch';
import { fromWorkspace } from '../../src/scene/fromWorkspace';
import type { CrystalNode } from '../../src/model/types';
import { createNode } from '@repo/engine/nodes';

let doc: WorkspaceDoc;
afterEach(async () => {
  await doc?.destroy();
});

const node = (
  id: string,
  pageId: string,
  parentId: string | null,
  type: CrystalNode['type'] = 'frame',
  extra: Record<string, unknown> = {},
): CrystalNode => ({
  id,
  type,
  pageId,
  parentId,
  attrs: { name: id, x: 0, y: 0, w: 10, h: 10, ...extra },
  text: null,
});
const agent = { label: 'Agent', authority: { kind: 'agent' as const } };

async function withLibrary(id: string) {
  doc = await WorkspaceTesting.open({ workspaceId: id });
  const library = await doc.atomic('Library', () => doc.ensureLibraryPage());
  return { user: doc.getUserPages()[0]!.id, library };
}

describe('library pages through applyPatch', () => {
  it('reads the role into the model', async () => {
    const { library } = await withLibrary('lib-read');
    expect(fromWorkspace(doc).pages.find((p) => p.id === library)?.role).toBe(
      'library',
    );
  });

  it('creates a library page from a non-agent patch', async () => {
    doc = await WorkspaceTesting.open({ workspaceId: 'lib-create' });
    const result = await applyPatch(
      doc,
      [
        {
          op: 'page',
          action: 'add',
          id: 'lib',
          name: 'Library components',
          index: 1,
          role: 'library',
        },
      ],
      { label: 'Import' },
    );
    expect(result.rejected).toEqual([]);
    expect(doc.getPage('lib')?.role).toBe('library');
  });

  it("puts an added library page's content on the document's library page", async () => {
    const { library } = await withLibrary('lib-merge');
    const result = await applyPatch(
      doc,
      [
        {
          op: 'page',
          action: 'add',
          id: 'lib-2',
          name: 'Library components',
          index: 2,
          role: 'library',
        },
        { op: 'add', node: node('incoming', 'lib-2', null), index: 0 },
      ],
      { label: 'Import' },
    );
    expect(result.rejected).toEqual([]);
    expect(
      doc
        .getPages()
        .filter((p) => p.role === 'library')
        .map((p) => p.id),
    ).toEqual([library]);
    expect(doc.getPage(library)!.sceneGraph.getNode('incoming')).toBeDefined();
  });

  it('refuses an agent adding a library page', async () => {
    doc = await WorkspaceTesting.open({ workspaceId: 'lib-agent-page' });
    const result = await applyPatch(
      doc,
      [
        {
          op: 'page',
          action: 'add',
          id: 'lib',
          name: 'L',
          index: 1,
          role: 'library',
        },
      ],
      agent,
    );
    expect(result.rejected.map((r) => r.reason)).toEqual(['not-allowed']);
    expect(doc.getPage('lib')).toBeUndefined();
  });

  it('refuses an agent placing a plain root on the library page, adding or moving', async () => {
    const { user, library } = await withLibrary('lib-agent-root');
    await applyPatch(
      doc,
      [{ op: 'add', node: node('mine', user, null), index: 0 }],
      { label: 'user' },
    );
    const result = await applyPatch(
      doc,
      [
        { op: 'add', node: node('plain', library, null), index: 0 },
        { op: 'move', id: 'mine', pageId: library, parentId: null, index: 0 },
      ],
      agent,
    );
    expect(result.rejected.map((r) => [r.id, r.reason])).toEqual([
      ['plain', 'not-allowed'],
      ['mine', 'not-allowed'],
    ]);
    expect(doc.getPage(library)!.sceneGraph.getRootIds()).toEqual([]);
  });

  it('lets an agent edit inside a component on the library page', async () => {
    const { library } = await withLibrary('lib-agent-edit');
    const graph = doc.getPage(library)!.sceneGraph;
    await doc.atomic('Import', () => {
      const set = createNode('frame', {
        componentSet: { defaultVariantId: 'v', variantAxes: [] },
      });
      set.id = 'set';
      const variant = createNode('frame', {
        componentVariant: { coordinates: {} },
      });
      variant.id = 'v';
      graph.addNode(set, null);
      graph.addNode(variant, 'set');
    });
    const result = await applyPatch(
      doc,
      [{ op: 'add', node: node('dot', library, 'v', 'rect'), index: 0 }],
      agent,
    );
    expect(result.rejected).toEqual([]);
  });

  it('refuses an agent turning a component set root on the library page into plain content', async () => {
    const { library } = await withLibrary('lib-agent-unset');
    const graph = doc.getPage(library)!.sceneGraph;
    await doc.atomic('Import', () => {
      const set = createNode('frame', {
        componentSet: { defaultVariantId: 'v', variantAxes: [] },
      });
      set.id = 'set';
      graph.addNode(set, null);
    });
    const attrs = fromWorkspace(doc).nodes.get('set')!.attrs;
    const markers = Object.keys(attrs).filter(
      (key) => key === 'axes' || key === 'defaultVariant',
    );
    expect(markers.length).toBeGreaterThan(0);
    const result = await applyPatch(
      doc,
      [{ op: 'set', id: 'set', attrs: {}, unset: markers }],
      agent,
    );
    expect(result.rejected.map((r) => r.reason)).toEqual(['not-allowed']);
    expect(graph.getNode('set')?.components.componentSet).toBeDefined();
  });
});
