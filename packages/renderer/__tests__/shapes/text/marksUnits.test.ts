import { it, expect } from 'vitest';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import { makeFragmentFromSpec, NO_WRAP_OPTS } from './_fixtures';

it('resolves line height and letter spacing from each paragraph’s authored marks', () => {
  const cases = [
    {
      marks: {
        fontSize: 16,
        lineHeight: { unit: 'px', value: 50 },
        letterSpacing: { unit: 'px', value: -1 },
      },
      height: 50,
      spacing: -1,
    },
    {
      marks: {
        fontSize: 20,
        lineHeight: { unit: 'auto' },
        letterSpacing: { unit: 'px', value: 3 },
      },
      height: 24,
      spacing: 3,
    },
    {
      marks: {
        fontSize: 16,
        lineHeight: { unit: 'percent', value: 200 },
        letterSpacing: { unit: 'percent', value: 10 },
      },
      height: 32,
      spacing: 1.6,
    },
    {
      marks: {
        fontSize: 20,
        lineHeight: { unit: 'percent', value: 100 },
        letterSpacing: { unit: 'percent', value: 10 },
      },
      height: 20,
      spacing: 2,
    },
    {
      marks: {
        fontSize: 16,
        lineHeight: { unit: 'percent', value: 150 },
        letterSpacing: { unit: 'px', value: 2 },
      },
      height: 24,
      spacing: 2,
    },
    {
      marks: { fontSize: 20, letterSpacing: { unit: 'percent', value: 5 } },
      height: 24,
      spacing: 1,
    },
    { marks: { fontSize: 16 }, height: 19.2, spacing: 0 },
  ];
  const fragment = makeFragmentFromSpec(
    cases.map(({ marks }, index) => ({
      type: 'paragraph',
      runs: [{ text: `Line ${index + 1}`, marks }],
    })),
  );
  const { lines } = layoutTextDoc(fragment, NO_WRAP_OPTS);
  expect(lines).toHaveLength(cases.length);
  expect(lines[0]?.blockSize).toBe(50);
  for (const [index, { height, spacing }] of cases.entries()) {
    const run = lines[index]!.runs[0]!;
    expect(run.blockSize, `line ${index + 1}`).toBeCloseTo(height, 5);
    expect(run.letterSpacing, `line ${index + 1}`).toBeCloseTo(spacing, 5);
  }
});
