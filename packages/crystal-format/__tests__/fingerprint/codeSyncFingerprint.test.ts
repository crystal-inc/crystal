import { expect, it } from 'vitest';
import { codeSyncNodeFingerprint, type CrystalNode } from '../../src';

const node = (id: string, attrs: CrystalNode['attrs']): CrystalNode => ({
  id,
  type: 'frame',
  pageId: 'page',
  parentId: null,
  attrs,
  text: null,
});

it('keeps the result through root movement and includes owned child content and order', () => {
  const frame = node('root', { x: 2, y: 3, w: 20 });
  const first = node('first', { x: 8, y: 4, w: 5 });
  const second = node('second', { x: 3, y: 2, w: 10 });
  const fingerprint = (root: CrystalNode, children: readonly CrystalNode[]) =>
    codeSyncNodeFingerprint(root, (parent) =>
      parent.id === root.id ? children : [],
    );
  const original = fingerprint(frame, [first, second]);

  expect(
    fingerprint(
      { ...frame, pageId: 'moved', attrs: { ...frame.attrs, x: 201, y: -15 } },
      [first, second],
    ),
  ).toBe(original);
  expect(fingerprint(frame, [second, first])).not.toBe(original);
  expect(
    fingerprint(frame, [{ ...first, attrs: { ...first.attrs, x: 9 } }, second]),
  ).not.toBe(original);
});
