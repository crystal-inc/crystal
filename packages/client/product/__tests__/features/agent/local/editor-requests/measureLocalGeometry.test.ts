import type { LocalAgentEditorWorkObserver } from '@repo/api-contracts/local-ai/helper';
import { expect, it, vi } from 'vitest';
import { LocalAgentEditorRequestError } from '@/platform';
import { measureLocalGeometry } from '@/features/agent/local/editor-requests/measureLocalGeometry';
import { crystalPage, fixedGlyphProvider, noFonts } from './_fixtures';

const ROW = crystalPage(`
    <Frame id="f" x={0} y={0} w={200} h={100} layout="row" gap={10} padding={20}>
      <Rect id="a" x={0} y={0} w={30} h={30} />
      <Rect id="b" x={0} y={0} w={30} h={30} />
    </Frame>`);

it('reports an auto-layout child at its projected box, not the stated one', async () => {
  const observer = vi.fn<LocalAgentEditorWorkObserver>();
  const result = await measureLocalGeometry(
    { op: 'geometry', documentId: 'doc', crystal: ROW, rootIds: ['f'] },
    { provider: fixedGlyphProvider, fonts: noFonts, observer },
  );
  const events = observer.mock.calls.map(([event]) => event);
  expect(
    events
      .filter((event) => event.state === 'started')
      .map(({ stage, execution }) => [stage, execution]),
  ).toEqual([
    ['parse', 'sync'],
    ['build', 'async'],
    ['fonts', 'async'],
    ['geometry', 'sync'],
  ]);
  expect(events.at(-1)).toMatchObject({
    stage: 'geometry',
    state: 'completed',
    itemCount: 3,
  });
  const boxes = new Map(result.boxes);
  expect(result.op).toBe('geometry');
  expect(result.diagnostics).toEqual([]);
  expect(boxes.get('a')).toMatchObject({ x: 20, y: 20, width: 30, height: 30 });
  expect(boxes.get('b')).toMatchObject({ x: 60, y: 20 });
  expect(boxes.get('b')).toEqual(
    expect.objectContaining({ rotation: 0, skew: 0, flipHorizontal: false }),
  );
});

it('measures the design it was sent, whatever the open document holds', async () => {
  const measureText = vi.fn(fixedGlyphProvider.measureText);
  // The request's design names a node no open document has: it is still measured.
  const result = await measureLocalGeometry(
    {
      op: 'geometry',
      documentId: 'doc',
      crystal: crystalPage(
        `    <Text id="fresh" x={0} y={0} w={300} h={40} autoResize="auto-width">Hello</Text>`,
      ),
      rootIds: ['fresh'],
    },
    { provider: { ...fixedGlyphProvider, measureText }, fonts: noFonts },
  );
  expect(new Map(result.boxes).has('fresh')).toBe(true);
  expect(new Map(result.textExtents).get('fresh')).toEqual({
    width: 50,
    height: 20,
  });
  // No face is resident for the text's font: its extent is an estimate.
  expect(result.substitutedFontIds).toEqual(['fresh']);
  // Projecting the auto-width box and reporting its content extent use the same paragraph.
  expect(measureText).toHaveBeenCalledTimes(1);
});

it('answers unavailable when the canvas has no text metrics yet', async () => {
  const pending = measureLocalGeometry(
    { op: 'geometry', documentId: 'doc', crystal: ROW, rootIds: ['f'] },
    { provider: null, fonts: noFonts },
  );
  await expect(pending).rejects.toBeInstanceOf(LocalAgentEditorRequestError);
  await expect(pending).rejects.toMatchObject({
    code: 'unavailable',
    message: 'canvas not ready',
  });
});
