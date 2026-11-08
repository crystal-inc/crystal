import { expect, it } from 'vitest';
import { canvasReference, splitCanvasReferences } from './canvasReference';

it('keeps legacy references byte-for-byte compatible', () => {
  const reference = { label: 'Hero', nodeIds: ['hero', 'footer'] };
  expect(canvasReference(reference)).toBe('[Hero](crystal-node:hero,footer)');
  expect(
    splitCanvasReferences('Inspect [Hero](crystal-node:hero,footer).'),
  ).toEqual(['Inspect ', reference, '.']);
});

it('preserves an explicit workspace and page through stored message text', () => {
  const reference = {
    label: 'Hero [wide]',
    nodeIds: ['hero, (1)?'],
    source: { documentId: 'workspace & (B)', pageId: 'page?2' },
  };
  expect(splitCanvasReferences(canvasReference(reference))).toEqual([
    reference,
  ]);
});

it.each([
  '[Hero](crystal-node:hero?documentId=workspace-b)',
  '[Hero](crystal-node:hero?documentId=&pageId=page-2)',
  '[Hero](crystal-node:%broken?documentId=workspace-b&pageId=page-2)',
])('leaves an invalid scoped reference as literal text: %s', (text) => {
  expect(splitCanvasReferences(text)).toEqual([text]);
});
