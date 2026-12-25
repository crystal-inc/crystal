import { afterEach, describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { diff } from '../../src/diff/diff';
import { documentEquals, withNode } from '../../src/model/document';
import type {
  CrystalAttrs,
  CrystalDocument,
  CrystalNode,
} from '../../src/model/types';
import { applyPatch, type ApplyAuthority } from '../../src/scene/applyPatch';
import { fromWorkspace } from '../../src/scene/fromWorkspace';

/**
 * A `diff` between two documents states its target exactly: what it leaves out
 * already holds the target's value. Applied for the user (an Undo of an agent's
 * turn, a scratch scene brought up to date), a changed `w` / `h` therefore
 * never moves geometry the patch does not name. Only an agent's `set` resizes
 * the way the editor does (`applyPatch.pathResize`, `applyPatch.containerResize`).
 */

let doc: WorkspaceDoc;
afterEach(async () => {
  await doc?.destroy();
});

type Seed = Pick<CrystalNode, 'id' | 'type' | 'parentId'> & {
  readonly attrs: CrystalAttrs;
};

const USER: ApplyAuthority = { kind: 'user' };
const AGENT: ApplyAuthority = { kind: 'agent' };

async function open(nodes: readonly Seed[]): Promise<CrystalDocument> {
  doc = await WorkspaceTesting.open({ workspaceId: 'exact-target' });
  const pageId = doc.getPages()[0]!.id;
  let model = fromWorkspace(doc);
  for (const node of nodes)
    model = withNode(model, {
      ...node,
      pageId,
      attrs: { name: node.id, ...node.attrs },
      text: null,
    });
  return reach(model, USER);
}

async function reach(
  target: CrystalDocument,
  authority: ApplyAuthority,
): Promise<CrystalDocument> {
  const { rejected } = await applyPatch(doc, diff(fromWorkspace(doc), target), {
    label: 'reach',
    authority,
  });
  expect(rejected).toEqual([]);
  return fromWorkspace(doc);
}

const withAttrs = (
  document: CrystalDocument,
  id: string,
  attrs: CrystalAttrs,
): CrystalDocument => {
  const node = document.nodes.get(id)!;
  return {
    ...document,
    nodes: new Map(document.nodes).set(id, {
      ...node,
      attrs: { ...node.attrs, ...attrs },
    }),
  };
};

const vertex = (x: number, y: number) => ({
  x,
  y,
  handleIn: null,
  handleOut: null,
  vertexType: 'straight',
});
const box = (w: number, h: number) => ({ x: 0, y: 0, w, h });
const path: Seed = {
  id: 'path',
  type: 'path',
  parentId: null,
  attrs: {
    ...box(100, 100),
    subPaths: [
      { closed: false, vertices: [vertex(0, 0), vertex(100, 100)] },
    ] as never,
  },
};
const line: Seed = {
  id: 'line',
  type: 'line',
  parentId: null,
  attrs: {
    ...box(100, 100),
    points: [
      [0, 0],
      [100, 100],
    ] as never,
  },
};
const holding = (type: 'group' | 'frame'): readonly Seed[] => [
  { id: 'box', type, parentId: null, attrs: box(100, 100) },
  {
    id: 'child',
    type: 'rect',
    parentId: 'box',
    attrs: {
      x: 10,
      y: 10,
      w: 20,
      h: 20,
      hConstraint: 'scale',
      vConstraint: 'max',
    },
  },
];

describe('a patch applied for the user reaches exactly the diffed target', () => {
  it.each([
    { what: 'a Path sized to zero', nodes: [path], id: 'path', to: [0, 0] },
    { what: 'a Path', nodes: [path], id: 'path', to: [420, 210] },
    { what: 'a Line', nodes: [line], id: 'line', to: [242, 121] },
    { what: 'a Group', nodes: holding('group'), id: 'box', to: [200, 50] },
    { what: 'a Frame', nodes: holding('frame'), id: 'box', to: [200, 50] },
  ])('$what whose box alone changed', async ({ nodes, id, to: [w, h] }) => {
    const target = withAttrs(await open(nodes), id, { w: w!, h: h! });
    expect(documentEquals(await reach(target, USER), target)).toBe(true);
  });
});

describe("undoing an agent's resize restores the design before it", () => {
  it('where a hairline in a Group kept its rounded size', async () => {
    const before = await open([
      { id: 'box', type: 'group', parentId: null, attrs: box(100, 40) },
      { id: 'divider', type: 'rect', parentId: 'box', attrs: box(1, 40) },
    ]);
    // Half a pixel rounds back to one, so the agent's write leaves the divider as it was.
    const after = await reach(withAttrs(before, 'box', { w: 50 }), AGENT);
    expect(after.nodes.get('divider')).toEqual(before.nodes.get('divider'));

    expect(documentEquals(await reach(before, USER), before)).toBe(true);
  });

  it('where the user drew in the Group since', async () => {
    const before = await open(holding('group'));
    const after = await reach(
      withAttrs(before, 'box', { w: 200, h: 200 }),
      AGENT,
    );
    const note: CrystalNode = {
      ...after.nodes.get('child')!,
      id: 'note',
      attrs: { name: 'note', x: 60, y: 60, w: 30, h: 30 },
    };
    const drawn = await reach(withNode(after, note), USER);

    const target = withNode(before, drawn.nodes.get('note')!);
    expect(documentEquals(await reach(target, USER), target)).toBe(true);
  });
});
