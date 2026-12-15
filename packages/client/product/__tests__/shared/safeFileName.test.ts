import { describe, expect, it } from 'vitest';
import { crystalFileName } from '@/features/crystal-file/exportCrystal';
import { exportFilename } from '@/features/editor/core/operations/exportFilename';

describe('file names built from user names', () => {
  it('replaces a newline in a workspace name instead of writing it into the file name', () => {
    expect(crystalFileName('Q3 plan\nfinal')).toBe('Q3 plan-final.crystal');
  });

  it('keeps a very long workspace name within 128 bytes and its extension', () => {
    const name = crystalFileName('ą'.repeat(200));
    expect(new TextEncoder().encode(name).length).toBeLessThanOrEqual(128);
    expect(name.endsWith('.crystal')).toBe(true);
  });

  it.each([
    ['', 'Untitled.crystal'],
    ['   ', 'Untitled.crystal'],
    ['con', 'Untitled.crystal'],
    ['..', '-.crystal'],
    ['Brand / Web: "v2"', 'Brand - Web- -v2-.crystal'],
    ['Draft. ', 'Draft.crystal'],
  ])('names the workspace %j as %j', (input, expected) => {
    expect(crystalFileName(input)).toBe(expected);
  });

  it('applies the same rules to canvas exports', () => {
    expect(
      exportFilename('Hero\tcard', { format: 'png', scale: 2, suffix: '' }),
    ).toBe('Hero-card@2x.png');
    expect(exportFilename('nul', { format: 'svg', scale: 2, suffix: '' })).toBe(
      'export.svg',
    );
  });
});
