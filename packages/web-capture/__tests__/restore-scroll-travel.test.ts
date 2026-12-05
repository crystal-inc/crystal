import { expect, it } from 'vitest';
import type { WebImportLayerNode } from '@repo/api-contracts';
import { restoreScrollTravel } from '../src/pipeline/restore-scroll-travel';

type Frame = Extract<WebImportLayerNode, { kind: 'frame' }>;
const frame = (
  name: string,
  y: number,
  height: number,
  children: WebImportLayerNode[] = [],
  extra: Partial<Frame> = {},
): Frame => ({
  kind: 'frame',
  name,
  rect: { x: 0, y, width: 800, height },
  opacity: 1,
  fills: [],
  cornerRadius: 0,
  children,
  ...extra,
});

/** A page of a collapsed 600px story in a wrapper, a side column beside it and a footer. */
function page(side: Partial<Frame> = {}, footer: Partial<Frame> = {}): Frame {
  return frame('page', 0, 1800, [
    frame('wrap', 0, 1200, [
      frame('track', 0, 600, [
        frame('stage', 0, 600, [], { interaction: { sourceKey: 7 } }),
      ]),
      frame('side', 0, 1200, [frame('note', 900, 100)], side),
    ]),
    frame('footer', 1200, 600, [], footer),
  ]);
}

it('moves what follows the story down and grows what holds or spans it', () => {
  const root = page();
  expect(restoreScrollTravel(root, 7, 1800)).toBe(true);
  const [wrap, footer] = root.children as Frame[];
  const [track, side] = wrap!.children as Frame[];
  expect(root.rect.height).toBe(3600);
  expect(wrap!.rect.height).toBe(3000);
  expect(track!.rect.height).toBe(2400);
  expect(side!.rect.height).toBe(3000);
  expect(side!.children[0]!.rect.y).toBe(2700);
  expect(footer!.rect.y).toBe(3000);
});

it.each([
  [
    'a box spanning it paints an image',
    page({
      fills: [{ type: 'image', assetId: 'a' }],
    }),
  ],
  [
    'a fixed layer would move',
    page({}, { interaction: { position: { kind: 'fixed', top: 0 } } }),
  ],
  ['the story is not in the tree', frame('page', 0, 600)],
])('leaves the tree as it was when %s', (_name, root) => {
  const before = structuredClone(root);
  expect(restoreScrollTravel(root, 7, 1800)).toBe(false);
  expect(root).toEqual(before);
});
