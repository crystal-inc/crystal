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

it('keeps a long label to what a reference reads back, whole code points', () => {
  const label = `${'😀'.repeat(300)}${'['.repeat(300)}`;
  const [reference] = splitCanvasReferences(
    canvasReference({ label, nodeIds: ['hero'] }),
  );
  expect(reference).toEqual({
    label: Array.from(label).slice(0, 512).join(''),
    nodeIds: ['hero'],
  });
});

it('scans a message full of escaped brackets without stalling', () => {
  // Without a bound on the label, each `[` scanned on to the end of the
  // message: 160,000 characters took about six seconds.
  const text = `\\[${'\\\\\\[Z'.repeat(32_000)}`;
  expect(splitCanvasReferences(text)).toEqual([text]);
});

it.each([
  '[Hero](crystal-node:hero?documentId=workspace-b)',
  '[Hero](crystal-node:hero?documentId=&pageId=page-2)',
  '[Hero](crystal-node:%broken?documentId=workspace-b&pageId=page-2)',
])('leaves an invalid scoped reference as literal text: %s', (text) => {
  expect(splitCanvasReferences(text)).toEqual([text]);
});
