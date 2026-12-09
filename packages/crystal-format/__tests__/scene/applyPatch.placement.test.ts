import { afterEach, describe, expect, it } from 'vitest';
import { PLACE_RIGHT_GAP } from '@repo/engine/geometry';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { applyPatch } from '../../src/scene/applyPatch';
import type { CrystalNode } from '../../src/model/types';

let doc: WorkspaceDoc;
afterEach(async () => {
  await doc?.destroy();
});

const frame = (
  id: string,
  pageId: string,
  attrs: Record<string, unknown>,
  parentId: string | null = null,
): CrystalNode => ({
  id,
  type: 'frame',
  pageId,
  parentId,
  attrs: { name: id, w: 200, h: 100, ...attrs },
  text: null,
});
const agent = { label: 'Agent', authority: { kind: 'agent' as const } };

async function page(id: string) {
  doc = await WorkspaceTesting.open({ workspaceId: id });
  const pageId = doc.getUserPages()[0]!.id;
  return { pageId, graph: doc.getPage(pageId)!.sceneGraph };
}

const position = (
  graph: {
    getNode(
      id: string,
    ): { components: { transform: { x: number; y: number } } } | undefined;
  },
  id: string,
) => {
  const { x, y } = graph.getNode(id)!.components.transform;
  return { x, y };
};

describe('placing agent roots that carry no position', () => {
  it('centres the first one on the origin of an empty page', async () => {
    const { pageId, graph } = await page('place-empty');
    const result = await applyPatch(
      doc,
      [{ op: 'add', node: frame('a', pageId, {}), index: 0 }],
      agent,
    );
    expect(result.rejected).toEqual([]);
    expect(position(graph, 'a')).toEqual({ x: -100, y: -50 });
  });

  it('puts each one right of the content, explicitly placed roots included', async () => {
    const { pageId, graph } = await page('place-beside');
    const result = await applyPatch(
      doc,
      [
        { op: 'add', node: frame('a', pageId, {}), index: 0 },
        {
          op: 'add',
          node: frame('fixed', pageId, { x: 1000, y: 40 }),
          index: 1,
        },
        { op: 'add', node: frame('b', pageId, {}), index: 2 },
      ],
      agent,
    );
    expect(result.rejected).toEqual([]);
    expect(position(graph, 'fixed')).toEqual({ x: 1000, y: 40 });
    expect(position(graph, 'a')).toEqual({ x: 1200 + PLACE_RIGHT_GAP, y: 40 });
    expect(position(graph, 'b')).toEqual({
      x: 1200 + PLACE_RIGHT_GAP + 200 + PLACE_RIGHT_GAP,
      y: 40,
    });
  });

  it('leaves children, explicit positions and non-agent patches where they say', async () => {
    const { pageId, graph } = await page('place-keep');
    await applyPatch(
      doc,
      [
        { op: 'add', node: frame('user', pageId, {}), index: 0 },
        { op: 'add', node: frame('child', pageId, {}, 'user'), index: 0 },
      ],
      { label: 'Import' },
    );
    await applyPatch(
      doc,
      [{ op: 'add', node: frame('origin', pageId, { x: 0, y: 0 }), index: 1 }],
      agent,
    );
    expect(position(graph, 'user')).toEqual({ x: 0, y: 0 });
    expect(position(graph, 'child')).toEqual({ x: 0, y: 0 });
    expect(position(graph, 'origin')).toEqual({ x: 0, y: 0 });
  });

  it('keeps a position the patch gives later, and places a root moved to another page on that page', async () => {
    const { pageId, graph } = await page('place-later');
    const other = 'other-page';
    const result = await applyPatch(
      doc,
      [
        { op: 'page', action: 'add', id: other, name: 'Other', index: 1 },
        { op: 'add', node: frame('set-later', pageId, {}), index: 0 },
        { op: 'set', id: 'set-later', attrs: { x: 500, y: 0 }, unset: [] },
        { op: 'add', node: frame('moved', pageId, {}), index: 1 },
        { op: 'move', id: 'moved', pageId: other, parentId: null, index: 0 },
      ],
      agent,
    );
    expect(result.rejected).toEqual([]);
    expect(position(graph, 'set-later')).toEqual({ x: 500, y: 0 });
    expect(position(doc.getPage(other)!.sceneGraph, 'moved')).toEqual({
      x: -100,
      y: -50,
    });
  });
});
