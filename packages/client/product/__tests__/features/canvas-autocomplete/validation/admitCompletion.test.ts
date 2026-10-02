import { describe, expect, it } from 'vitest';
import { rowDocument } from '../_fixtures';
import { buildInsertRequest } from '@/features/canvas-autocomplete/window/buildInsertRequest';
import { admitCompletion } from '@/features/canvas-autocomplete/validation/admitCompletion';

const request = () =>
  buildInsertRequest(rowDocument(), {
    pageId: 'p1',
    focusIds: ['c'],
    maxChars: 100_000,
  })!;

describe('admitCompletion — interrupted insert', () => {
  it('keeps complete additions when a provider labels an unfinished tail as stop', () => {
    const verdict = admitCompletion(
      request(),
      {
        text:
          '      <Rect id="d" name="d" x={360} y={0} w={100} h={80} radius={8} />\n' +
          '      <Rect id="e" name="e" x={480} y={0}',
        finishReason: 'stop',
      },
      new Set(),
    );
    expect(verdict).toMatchObject({ kind: 'patch', addedIds: ['d'] });
  });

  it('does not invent an addition when no complete prefix passes validation', () => {
    const verdict = admitCompletion(
      request(),
      {
        text: '      <Rect id="d" name="d" x={360}',
        finishReason: 'stop',
      },
      new Set(),
    );
    expect(verdict).toMatchObject({ kind: 'rejected', reason: 'unparseable' });
  });
});
