import { expect, it } from 'vitest';
import { CrystalImportError } from '@/features/crystal-file/crystalImportReport';

it.each([
  ['container', 'This is not a valid .crystal file. Try exporting it again.'],
  ['parse', 'This .crystal file contains invalid design data.'],
] as const)(
  'gives %s owned copy without displaying its diagnostic',
  (code, expected) => {
    const error = new CrystalImportError(code, 'Raw parser detail');
    expect(error.userMessage).toBe(expected);
    expect(error.message).toBe('Raw parser detail');
  },
);
