import { afterEach, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { diff } from '../../src/diff/diff';
import { withNode } from '../../src/model/document';
import type { CrystalAttrs, CrystalNode } from '../../src/model/types';
import { applyPatch } from '../../src/scene/applyPatch';
import { fromWorkspace } from '../../src/scene/fromWorkspace';

/**
 * Several attributes share one engine component, and a component write merges:
 * an attribute the patch unsets must not survive because its component does.
 */

let doc: WorkspaceDoc;
afterEach(async () => {
  await doc?.destroy();
});

const image = { src: 'https://img.test/a.png' };

it.each<{
  attr: string;
  type: CrystalNode['type'];
  kept?: CrystalAttrs;
  unset: CrystalAttrs;
}>([
  {
    attr: 'layout',
    type: 'frame',
    kept: { clip: false },
    unset: { layout: 'row', gap: 8, padding: 4 },
  },
  {
    attr: 'wrapBasis',
    type: 'rect',
    kept: { sizeW: 'fill' },
    unset: { wrapBasis: 200 },
  },
  { attr: 'skew', type: 'rect', unset: { skew: 12 } },
  { attr: 'flipH', type: 'rect', unset: { flipH: true } },
  {
    attr: 'adjustments',
    type: 'image',
    kept: image,
    unset: { adjustments: { exposure: 0.5 } },
  },
  {
    attr: 'crop',
    type: 'image',
    kept: image,
    unset: { crop: [1, 0, 0, 1, 0, 0] },
  },
  { attr: 'tileScale', type: 'image', kept: image, unset: { tileScale: 2 } },
  {
    attr: 'scaling',
    type: 'image',
    kept: image,
    unset: { scaling: 'pixelated' },
  },
  {
    attr: 'interactiveVariants',
    type: 'frame',
    kept: { of: 'variant', ofSet: 'set' },
    unset: { interactiveVariants: true },
  },
])('unsetting $attr leaves nothing of it', async ({ type, kept, unset }) => {
  doc = await WorkspaceTesting.open({ workspaceId: 'unset' });
  const plain = withNode(fromWorkspace(doc), {
    id: 'node',
    type,
    pageId: doc.getPages()[0]!.id,
    parentId: null,
    attrs: { name: 'node', x: 0, y: 0, w: 100, h: 100, ...kept },
    text: null,
  });
  const attrs = () => fromWorkspace(doc).nodes.get('node')!.attrs;
  await applyPatch(doc, diff(fromWorkspace(doc), plain), { label: 'add' });
  const before = attrs();

  await applyPatch(doc, [{ op: 'set', id: 'node', attrs: unset, unset: [] }], {
    label: 'set',
  });
  expect(attrs()).toMatchObject(unset);
  const { rejected } = await applyPatch(
    doc,
    [{ op: 'set', id: 'node', attrs: {}, unset: Object.keys(unset) }],
    { label: 'unset' },
  );
  expect(rejected).toEqual([]);
  expect(attrs()).toEqual(before);
});
