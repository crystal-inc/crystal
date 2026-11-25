import { describe, expect, it } from 'vitest';
import {
  importedName,
  importingName,
  isImportingName,
} from '../../src/import/importingName';

describe('importing name', () => {
  it('marks a name once and takes the mark back off', () => {
    expect(importingName('example.com')).toBe('example.com (importing…)');
    expect(importingName(importingName('example.com'))).toBe(
      'example.com (importing…)',
    );
    expect(isImportingName('example.com (importing…)')).toBe(true);
    expect(isImportingName('example.com')).toBe(false);
    expect(importedName('example.com (importing…)')).toBe('example.com');
    expect(importedName('example.com')).toBe('example.com');
  });
});
