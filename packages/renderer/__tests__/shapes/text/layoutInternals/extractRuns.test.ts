import { describe, expect, it } from 'vitest';
import { extractRuns } from '../../../../src/shapes/text/layoutInternals/extractRuns';

const run = (marks: { type: string; attrs?: Record<string, unknown> }[]) =>
  extractRuns(
    { type: 'paragraph', content: [{ type: 'text', text: 'Hi', marks }] },
    1,
  )[0]!;

describe('extractRuns font tuple', () => {
  it('reads the font marks a run carries', () => {
    const result = run([
      { type: 'fontFamily', attrs: { value: 'Roboto' } },
      { type: 'fontWeight', attrs: { value: 600 } },
      { type: 'fontStyle', attrs: { value: 'italic' } },
    ]);
    expect(result).toMatchObject({
      fontFamily: 'Roboto',
      fontWeight: 600,
      fontStyle: 'italic',
    });
  });

  it('falls back to the defaults for an empty family or a non-numeric weight, as the scene does', () => {
    const result = run([
      { type: 'fontFamily', attrs: { value: '' } },
      { type: 'fontWeight', attrs: { value: 'bold' } },
      { type: 'fontStyle', attrs: { value: 7 } },
    ]);
    expect(result).toMatchObject({
      fontFamily: 'Inter',
      fontWeight: 400,
      fontStyle: 'normal',
    });
  });
});
