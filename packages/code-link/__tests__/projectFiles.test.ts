import { describe, expect, it } from 'vitest';
import { isSourceFile } from '../src/projectFiles';

describe('isSourceFile', () => {
  it.each([
    ['package.json', true],
    ['src/locale.json', true],
    ['src/Clock.tsx', true],
    ['src/block.json', true],
    ['package-lock.json', false],
    ['apps/web/package-lock.json', false],
    ['npm-shrinkwrap.json', false],
    ['composer.lock.json', false],
    ['yarn.lock', false],
  ])('%s: %s', (name, source) => {
    expect(isSourceFile(name)).toBe(source);
  });
});
