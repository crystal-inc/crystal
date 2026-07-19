import { describe, expect, it } from 'vitest';
import { moduleSuffixes, viteExtensions } from '../src/index';

describe('moduleSuffixes', () => {
  it('uses web then shared fallback', () => {
    expect(moduleSuffixes({ host: 'web' })).toEqual(['.web', '']);
  });

  it('prefers Tauri iOS, iOS, Tauri, native, then shared', () => {
    expect(moduleSuffixes({ host: 'tauri', os: 'ios' })).toEqual([
      '.tauri.ios', '.ios', '.tauri', '.native', '',
    ]);
  });

  it('keeps React Native distinct while sharing OS variants', () => {
    expect(moduleSuffixes({ host: 'react-native', os: 'ios' })).toEqual([
      '.react-native.ios', '.ios', '.react-native', '.native', '',
    ]);
  });

  it('expands suffixes across source extensions in precedence order', () => {
    expect(viteExtensions({ host: 'tauri', os: 'macos' }).slice(0, 4)).toEqual([
      '.tauri.macos.tsx', '.tauri.macos.ts', '.tauri.macos.jsx', '.tauri.macos.js',
    ]);
  });
});
