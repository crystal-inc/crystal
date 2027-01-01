import { afterEach, describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { withNode } from '../../src/model/document';
import type { CrystalNode } from '../../src/model/types';
import { applyPatch } from '../../src/scene/applyPatch';
import { diff } from '../../src/diff/diff';
import { fromWorkspace } from '../../src/scene/fromWorkspace';

let doc: WorkspaceDoc;
afterEach(async () => {
  await doc?.destroy();
});

const vertex = (x: number, y: number) => ({
  x,
  y,
  handleIn: null,
  handleOut: null,
  vertexType: 'straight',
});

/** An 11×11 diagonal from the box's top-left to its bottom-right corner. */
const PATH_SUBPATHS = [
  { closed: false, vertices: [vertex(0, 0), vertex(11, 11)] },
];

async function withPath(id: string) {
  doc = await WorkspaceTesting.open({ workspaceId: id });
  const page = doc.getPages()[0]!.id;
  const model = fromWorkspace(doc);
  const path: CrystalNode = {
    id: 'icon',
    type: 'path',
    pageId: page,
    parentId: null,
    attrs: {
      name: 'icon',
      x: 3,
      y: 4,
      w: 11,
      h: 11,
      subPaths: PATH_SUBPATHS as never,
    },
    text: null,
  };
  await applyPatch(doc, diff(model, withNode(model, path)), { label: 'seed' });
  return page;
}

const stored = () => fromWorkspace(doc).nodes.get('icon')!.attrs;
const ends = () =>
  (stored().subPaths as unknown as typeof PATH_SUBPATHS)[0]!.vertices.map(
    (v) => [v.x, v.y],
  );

describe('applyPatch set w / h on a Path', () => {
  it('rescales the vertices into the new box and keeps its position', async () => {
    await withPath('path-resize-1');
    const result = await applyPatch(
      doc,
      [{ op: 'set', id: 'icon', attrs: { w: 9, h: 9 }, unset: [] }],
      { label: 'Agent', authority: { kind: 'agent' } },
    );
    expect(result.rejected).toEqual([]);
    expect(stored()).toMatchObject({ x: 3, y: 4, w: 9, h: 9 });
    expect(ends()).toEqual([
      [0, 0],
      [9, 9],
    ]);
  });

  it('scales one axis alone', async () => {
    await withPath('path-resize-2');
    await applyPatch(
      doc,
      [{ op: 'set', id: 'icon', attrs: { w: 22 }, unset: [] }],
      { label: 'Agent', authority: { kind: 'agent' } },
    );
    expect(ends()).toEqual([
      [0, 0],
      [22, 11],
    ]);
  });

  it('keeps geometry the same set writes, without scaling it twice', async () => {
    await withPath('path-resize-3');
    const written = [{ closed: false, vertices: [vertex(0, 0), vertex(9, 9)] }];
    await applyPatch(
      doc,
      [
        {
          op: 'set',
          id: 'icon',
          attrs: { w: 9, h: 9, subPaths: written as never },
          unset: [],
        },
      ],
      { label: 'Agent', authority: { kind: 'agent' } },
    );
    expect(ends()).toEqual([
      [0, 0],
      [9, 9],
    ]);
  });

  it('leaves the vertices alone when only the position changes', async () => {
    await withPath('path-resize-4');
    await applyPatch(
      doc,
      [{ op: 'set', id: 'icon', attrs: { x: 40 }, unset: [] }],
      { label: 'Agent', authority: { kind: 'agent' } },
    );
    expect(ends()).toEqual([
      [0, 0],
      [11, 11],
    ]);
  });
});
