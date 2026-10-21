import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  generate,
  parse,
  type Block,
  type Declaration,
  type StyleSheet,
} from 'css-tree';
import { describe, expect, it } from 'vitest';

const styles = readFileSync(
  fileURLToPath(new URL('../../src/styles/index.css', import.meta.url)),
  'utf8',
);

function scopeBlock(selector: ':root' | '.dark'): Block {
  const stylesheet = parse(styles, { context: 'stylesheet' });
  if (stylesheet.type !== 'StyleSheet') {
    throw new Error(`Expected a stylesheet, received ${stylesheet.type}`);
  }

  const block = (stylesheet as StyleSheet).children
    .toArray()
    .find(
      (node) =>
        node.type === 'Rule' && generate(node.prelude).trim() === selector,
    );
  if (!block || block.type !== 'Rule') {
    throw new Error(`Missing ${selector} scope in index.css`);
  }
  return block.block;
}

function tokenValue(block: Block, property: string): string {
  const declaration = block.children
    .toArray()
    .find(
      (node): node is Declaration =>
        node.type === 'Declaration' && node.property === property,
    );
  if (!declaration) throw new Error(`Missing ${property} in theme scope`);
  return generate(declaration.value)
    .replace(/\s+/g, ' ')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .trim();
}

const neutralMix = (percentage: number, background = 'transparent') =>
  `color-mix(in srgb, var(--foreground) ${percentage}%, ${background})`;

describe('page-strip visual tokens', () => {
  it('reuses panel group edges and the opaque work-surface tab fill in both themes', () => {
    for (const tokenTheme of [scopeBlock(':root'), scopeBlock('.dark')]) {
      expect(tokenValue(tokenTheme, '--page-group-bg')).toBe(
        'var(--panel-input-bg)',
      );
      expect(tokenValue(tokenTheme, '--page-tab-active-bg')).toBe(
        'var(--app-split-tray-bg)',
      );
      expect(tokenValue(tokenTheme, '--page-tab-active-edge')).toBe(
        'var(--panel-border)',
      );
    }
  });

  it('keeps every interaction token neutral in both themes', () => {
    for (const tokenTheme of [scopeBlock(':root'), scopeBlock('.dark')]) {
      expect(tokenValue(tokenTheme, '--page-tab-hover-bg')).toBe(
        neutralMix(4, 'var(--app-surface-bg)'),
      );
      expect(tokenValue(tokenTheme, '--page-strip-feedback')).toBe(
        neutralMix(55),
      );

      for (const token of [
        '--page-group-bg',
        '--page-tab-hover-bg',
        '--page-tab-active-bg',
        '--page-tab-active-edge',
        '--page-strip-feedback',
      ]) {
        expect(tokenValue(tokenTheme, token)).not.toContain('--primary');
      }
    }
  });
});
