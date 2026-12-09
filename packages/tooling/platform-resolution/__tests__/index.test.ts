import { describe, expect, it } from 'vitest';
import { moduleSuffixes, viteExtensions } from '../src/index';

describe('moduleSuffixes', () => {
  it('uses web then shared fallback', () => {
    expect(moduleSuffixes({ host: 'web' })).toEqual(['.web', '']);
  });

  it('uses Tauri then shared fallback', () => {
    expect(moduleSuffixes({ host: 'tauri' })).toEqual(['.tauri', '']);
  });

  it('expands suffixes across source extensions in precedence order', () => {
    expect(viteExtensions({ host: 'tauri' }).slice(0, 4)).toEqual([
      '.tauri.tsx',
      '.tauri.ts',
      '.tauri.jsx',
      '.tauri.js',
    ]);
  });
});
