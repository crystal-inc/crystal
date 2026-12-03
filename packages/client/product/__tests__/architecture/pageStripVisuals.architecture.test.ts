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

/**
 * Every top-level rule of one theme scope, in source order. The stylesheet has
 * several `:root` / `.dark` rules (e.g. the dark text-selection override added
 * in 0198ab5b5), and a later one wins, so a token is read across all of them.
 */
function scopeBlocks(selector: ':root' | '.dark'): readonly Block[] {
  const stylesheet = parse(styles, { context: 'stylesheet' });
  if (stylesheet.type !== 'StyleSheet') {
    throw new Error(`Expected a stylesheet, received ${stylesheet.type}`);
  }

  const blocks = (stylesheet as StyleSheet).children
    .toArray()
    .flatMap((node) =>
      node.type === 'Rule' && generate(node.prelude).trim() === selector
        ? [node.block]
        : [],
    );
  if (blocks.length === 0) {
    throw new Error(`Missing ${selector} scope in index.css`);
  }
  return blocks;
}

function tokenValue(blocks: readonly Block[], property: string): string {
  const declaration = blocks
    .flatMap((block) => block.children.toArray())
    .filter(
      (node): node is Declaration =>
        node.type === 'Declaration' && node.property === property,
    )
    .at(-1);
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
    for (const tokenTheme of [scopeBlocks(':root'), scopeBlocks('.dark')]) {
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
    for (const tokenTheme of [scopeBlocks(':root'), scopeBlocks('.dark')]) {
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
