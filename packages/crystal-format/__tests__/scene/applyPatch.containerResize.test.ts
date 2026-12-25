import { afterEach, describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { withNode } from '../../src/model/document';
import type { CrystalAttrs, CrystalNode } from '../../src/model/types';
import type { CrystalPatch } from '../../src/diff/patch';
import { applyPatch } from '../../src/scene/applyPatch';
import { diff } from '../../src/diff/diff';
import { fromWorkspace } from '../../src/scene/fromWorkspace';

/**
 * A `set` that resizes a container moves its contents the way an editor resize
 * does: a group scales everything in it (`TransformInteraction` turns a lone
 * group's handle drag into a scale that carries its subtree), a frame without
 * auto layout reflows its children by their constraints, and an auto-layout
 * frame leaves them to its layout.
 */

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
const diagonal = (size: number) => [
  { closed: false, vertices: [vertex(0, 0), vertex(size, size)] },
];

type Seed = {
  id: string;
  type: CrystalNode['type'];
  parentId: string | null;
  attrs: CrystalAttrs;
};

async function seed(workspaceId: string, nodes: readonly Seed[]) {
  doc = await WorkspaceTesting.open({ workspaceId });
  const pageId = doc.getPages()[0]!.id;
  const before = fromWorkspace(doc);
  let model = before;
  for (const node of nodes)
    model = withNode(model, {
      ...node,
      pageId,
      attrs: { name: node.id, ...node.attrs },
      text: null,
    });
  const seeded = await applyPatch(doc, diff(before, model), { label: 'seed' });
  expect(seeded.rejected).toEqual([]);
}

const agent = (patch: CrystalPatch) =>
  applyPatch(doc, patch, { label: 'Agent', authority: { kind: 'agent' } });
const set = (id: string, attrs: CrystalAttrs): CrystalPatch[number] => ({
  op: 'set',
  id,
  attrs,
  unset: [],
});
const attrs = (id: string) => fromWorkspace(doc).nodes.get(id)!.attrs;
const box = (id: string) => {
  const { x, y, w, h } = attrs(id);
  return { x, y, w, h };
};
const ends = (id: string) =>
  (
    attrs(id).subPaths as unknown as ReturnType<typeof diagonal>
  )[0]!.vertices.map((v) => [v.x, v.y]);

describe('applyPatch set w / h on a Group', () => {
  const icon: Seed[] = [
    {
      id: 'icon',
      type: 'group',
      parentId: null,
      attrs: { x: 10, y: 10, w: 16, h: 16 },
    },
    {
      id: 'stroke',
      type: 'path',
      parentId: 'icon',
      attrs: {
        x: 0,
        y: 0,
        w: 16,
        h: 16,
        subPaths: diagonal(16) as never,
        stroke: '#000000',
        strokeWidth: 2,
      },
    },
    {
      id: 'dot',
      type: 'rect',
      parentId: 'icon',
      attrs: { x: 8, y: 4, w: 8, h: 8 },
    },
  ];

  it('scales its children, their path geometry included', async () => {
    await seed('group-resize-1', icon);
    const result = await agent([set('icon', { w: 12, h: 12 })]);
    expect(result.rejected).toEqual([]);
    expect(box('icon')).toEqual({ x: 10, y: 10, w: 12, h: 12 });
    expect(box('stroke')).toEqual({ x: 0, y: 0, w: 12, h: 12 });
    expect(ends('stroke')).toEqual([
      [0, 0],
      [12, 12],
    ]);
    expect(box('dot')).toEqual({ x: 6, y: 3, w: 6, h: 6 });
  });

  it('keeps stroke widths, as the editor scale does', async () => {
    await seed('group-resize-2', icon);
    await agent([set('icon', { w: 8, h: 8 })]);
    expect(attrs('stroke').strokeWidth).toBe(2);
  });

  it('scales one axis alone', async () => {
    await seed('group-resize-3', icon);
    await agent([set('icon', { w: 32 })]);
    expect(box('dot')).toEqual({ x: 16, y: 4, w: 16, h: 8 });
    expect(ends('stroke')).toEqual([
      [0, 0],
      [32, 16],
    ]);
  });

  it('scales nested groups and everything in them', async () => {
    await seed('group-resize-4', [
      {
        id: 'outer',
        type: 'group',
        parentId: null,
        attrs: { x: 0, y: 0, w: 16, h: 16 },
      },
      {
        id: 'inner',
        type: 'group',
        parentId: 'outer',
        attrs: { x: 8, y: 8, w: 8, h: 8 },
      },
      {
        id: 'leaf',
        type: 'rect',
        parentId: 'inner',
        attrs: { x: 4, y: 0, w: 4, h: 8 },
      },
      {
        id: 'base',
        type: 'rect',
        parentId: 'outer',
        attrs: { x: 0, y: 0, w: 8, h: 8 },
      },
    ]);
    await agent([set('outer', { w: 32, h: 32 })]);
    expect(box('inner')).toEqual({ x: 16, y: 16, w: 16, h: 16 });
    expect(box('leaf')).toEqual({ x: 8, y: 0, w: 8, h: 16 });
    expect(box('base')).toEqual({ x: 0, y: 0, w: 16, h: 16 });
  });

  it('leaves its children alone when only the position changes', async () => {
    await seed('group-resize-5', icon);
    await agent([set('icon', { x: 40, y: 2 })]);
    expect(box('dot')).toEqual({ x: 8, y: 4, w: 8, h: 8 });
  });

  it('does not scale a child whose box the same patch writes, before or after', async () => {
    await seed('group-resize-6', icon);
    await agent([
      set('dot', { x: 1, y: 1, w: 2, h: 2 }),
      set('icon', { w: 12, h: 12 }),
    ]);
    expect(box('dot')).toEqual({ x: 1, y: 1, w: 2, h: 2 });
    expect(box('stroke')).toEqual({ x: 0, y: 0, w: 12, h: 12 });

    await agent([
      set('icon', { w: 24, h: 24 }),
      set('stroke', { w: 20, h: 20, subPaths: diagonal(20) as never }),
    ]);
    expect(box('stroke')).toEqual({ x: 0, y: 0, w: 20, h: 20 });
    expect(ends('stroke')).toEqual([
      [0, 0],
      [20, 20],
    ]);
    expect(box('dot')).toEqual({ x: 2, y: 2, w: 4, h: 4 });
  });
});

describe('applyPatch set w / h on a Frame', () => {
  const card: Seed[] = [
    {
      id: 'card',
      type: 'frame',
      parentId: null,
      attrs: { x: 0, y: 0, w: 100, h: 100 },
    },
    {
      id: 'scaled',
      type: 'rect',
      parentId: 'card',
      attrs: {
        x: 10,
        y: 10,
        w: 20,
        h: 20,
        hConstraint: 'scale',
        vConstraint: 'scale',
      },
    },
    {
      id: 'pinned',
      type: 'rect',
      parentId: 'card',
      attrs: {
        x: 70,
        y: 70,
        w: 20,
        h: 20,
        hConstraint: 'max',
        vConstraint: 'max',
      },
    },
    {
      id: 'plain',
      type: 'rect',
      parentId: 'card',
      attrs: { x: 40, y: 40, w: 10, h: 10 },
    },
  ];

  it('reflows its children by their constraints', async () => {
    await seed('frame-resize-1', card);
    const result = await agent([set('card', { w: 200, h: 50 })]);
    expect(result.rejected).toEqual([]);
    expect(box('scaled')).toEqual({ x: 20, y: 5, w: 40, h: 10 });
    expect(box('pinned')).toEqual({ x: 170, y: 20, w: 20, h: 20 });
    expect(box('plain')).toEqual({ x: 40, y: 40, w: 10, h: 10 });
  });

  it('cascades into a nested frame its reflow resizes', async () => {
    await seed('frame-resize-2', [
      {
        id: 'outer',
        type: 'frame',
        parentId: null,
        attrs: { x: 0, y: 0, w: 100, h: 100 },
      },
      {
        id: 'bar',
        type: 'frame',
        parentId: 'outer',
        attrs: { x: 10, y: 0, w: 80, h: 20, hConstraint: 'stretch' },
      },
      {
        id: 'close',
        type: 'rect',
        parentId: 'bar',
        attrs: { x: 60, y: 0, w: 10, h: 10, hConstraint: 'max' },
      },
    ]);
    await agent([set('outer', { w: 200 })]);
    expect(box('bar')).toEqual({ x: 10, y: 0, w: 180, h: 20 });
    expect(box('close')).toEqual({ x: 160, y: 0, w: 10, h: 10 });
  });

  it('reflows the children of a group inside it by their own constraints', async () => {
    await seed('frame-resize-3', [
      {
        id: 'card',
        type: 'frame',
        parentId: null,
        attrs: { x: 0, y: 0, w: 100, h: 100 },
      },
      {
        id: 'cluster',
        type: 'group',
        parentId: 'card',
        attrs: { x: 60, y: 0, w: 30, h: 10 },
      },
      {
        id: 'badge',
        type: 'rect',
        parentId: 'cluster',
        attrs: { x: 10, y: 0, w: 20, h: 10, hConstraint: 'max' },
      },
    ]);
    await agent([set('card', { w: 150 })]);
    // Frame space: the badge's right margin (10) holds.
    expect(box('badge')).toEqual({ x: 60, y: 0, w: 20, h: 10 });
  });

  it('leaves a frame whose children all pin top-left unchanged', async () => {
    await seed('frame-resize-4', [
      {
        id: 'card',
        type: 'frame',
        parentId: null,
        attrs: { x: 0, y: 0, w: 100, h: 100 },
      },
      {
        id: 'a',
        type: 'rect',
        parentId: 'card',
        attrs: { x: 10, y: 10, w: 20, h: 20 },
      },
    ]);
    await agent([set('card', { w: 300, h: 300 })]);
    expect(box('a')).toEqual({ x: 10, y: 10, w: 20, h: 20 });
  });

  it('leaves an auto-layout frame to its layout', async () => {
    await seed('frame-resize-5', [
      {
        id: 'row',
        type: 'frame',
        parentId: null,
        attrs: {
          x: 0,
          y: 0,
          w: 100,
          h: 40,
          layout: 'row',
          gap: 10,
          padding: 10,
        },
      },
      {
        id: 'item',
        type: 'rect',
        parentId: 'row',
        attrs: {
          x: 10,
          y: 10,
          w: 20,
          h: 20,
          hConstraint: 'scale',
          vConstraint: 'scale',
        },
      },
      {
        id: 'floating',
        type: 'rect',
        parentId: 'row',
        attrs: {
          x: 70,
          y: 10,
          w: 20,
          h: 20,
          absolute: true,
          hConstraint: 'max',
        },
      },
    ]);
    const before = fromWorkspace(doc);
    await agent([set('row', { w: 200 })]);
    const after = fromWorkspace(doc);
    expect(after.nodes.get('item')).toEqual(before.nodes.get('item'));
    expect(after.nodes.get('floating')).toEqual(before.nodes.get('floating'));
  });

  it('keeps a child box the same patch writes, before or after', async () => {
    await seed('frame-resize-6', card);
    await agent([set('pinned', { x: 5 }), set('card', { w: 200 })]);
    expect(box('pinned')).toEqual({ x: 5, y: 70, w: 20, h: 20 });
    expect(box('scaled')).toEqual({ x: 20, y: 10, w: 40, h: 20 });

    // The written child keeps its whole box as the patch leaves it; the
    // others reflow, the right-pinned one keeping its right margin of 175.
    await agent([set('card', { w: 100 }), set('scaled', { w: 30 })]);
    expect(box('scaled')).toEqual({ x: 20, y: 10, w: 30, h: 20 });
    expect(box('pinned')).toEqual({ x: -95, y: 70, w: 20, h: 20 });
  });
});
