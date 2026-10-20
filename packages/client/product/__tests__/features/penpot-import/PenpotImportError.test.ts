import { expect, it } from 'vitest';
import { PenpotImportError } from '@/features/penpot-import/PenpotImportError';

it.each([
  ['invalid-design', 'This .penpot file contains invalid design data.'],
  [
    'unsupported-format',
    'This .penpot file uses an unsupported export format.',
  ],
  [
    'limit-exceeded',
    'This .penpot file is too large or compressed too heavily. Try exporting fewer pages.',
  ],
  [
    'unsupported-environment',
    'Penpot import is unavailable in this environment. Try again in the desktop app or another browser.',
  ],
] as const)(
  'maps %s to owned copy while preserving diagnostics for logs',
  (code, expected) => {
    const error = new PenpotImportError(code, 'Raw localized exception text');
    expect(error.userMessage).toBe(expected);
    expect(error.message).toBe('Raw localized exception text');
    error.message = 'Different diagnostic';
    expect(error.userMessage).toBe(expected);
  },
);
