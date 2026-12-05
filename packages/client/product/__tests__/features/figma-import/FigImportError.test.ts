import { expect, it } from 'vitest';
import { FigImportError } from '@/features/figma-import/FigImportError';

it('maps each code to owned copy while preserving its diagnostic', () => {
  const cases = [
    ['invalid-format', 'This .fig file uses an unsupported format.'],
    ['invalid-archive', 'This .fig file is incomplete or damaged.'],
    ['invalid-compression', 'This .fig file contains damaged compressed data.'],
    ['missing-canvas', 'This .fig file does not contain canvas data.'],
    ['missing-document', 'This .fig file does not contain a design document.'],
    ['no-pages', 'This .fig file has no pages to import.'],
    ['invalid-hierarchy', 'This .fig file has an invalid layer hierarchy.'],
    ['invalid-layout', 'This .fig file contains invalid Auto Layout values.'],
    ['invalid-design', 'This .fig file contains invalid design data.'],
    [
      'limit-exceeded',
      'This .fig file is too large or compressed too heavily. Try exporting fewer pages.',
    ],
  ] as const;

  for (const [code, expected] of cases) {
    const error = new FigImportError(code, 'Raw localized exception text');
    expect.soft(error.userMessage, code).toBe(expected);
    expect.soft(error.message, code).toBe('Raw localized exception text');
    error.message = 'Different diagnostic';
    expect.soft(error.userMessage, code).toBe(expected);
  }
});
