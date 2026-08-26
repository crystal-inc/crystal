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

function ruleDeclarations(selector: string): Map<string, string> {
  const stylesheet = parse(styles, { context: 'stylesheet' });
  if (stylesheet.type !== 'StyleSheet') {
    throw new Error(`Expected a stylesheet, received ${stylesheet.type}`);
  }
  const rule = (stylesheet as StyleSheet).children
    .toArray()
    .find(
      (node) =>
        node.type === 'Rule' && generate(node.prelude).trim() === selector,
    );
  if (!rule || rule.type !== 'Rule') {
    throw new Error(`Missing ${selector} rule in index.css`);
  }
  return new Map(
    rule.block.children
      .toArray()
      .flatMap((node) =>
        node.type === 'Declaration'
          ? [
              [
                node.property,
                generate(node.value).replace(/\s+/g, ' ').trim(),
              ] as const,
            ]
          : [],
      ),
  );
}

const neutralMix = (percentage: number) =>
  `color-mix(in srgb, var(--foreground) ${percentage}%, transparent)`;

describe('page-strip visual tokens', () => {
  it('covers the connected-tab flanks without blurring the canvas join', () => {
    const connected = ruleDeclarations('.page-tab-connected-surface');
    expect(connected.get('background-image')).toBe(
      'linear-gradient(to bottom,var(--page-tab-connected-bg) calc(100% - 11px),transparent)',
    );
    expect(connected.has('backdrop-filter')).toBe(false);
    expect(connected.has('-webkit-backdrop-filter')).toBe(false);
  });

  it('fades connected-tab shoulders into the work surface', () => {
    const shoulder = ruleDeclarations('.page-tab-shoulder-surface');
    expect(shoulder.get('mask-image')).toBe(
      'linear-gradient(to top,transparent,#000)',
    );
    expect(shoulder.get('-webkit-mask-image')).toBe(
      'linear-gradient(to top,transparent,#000)',
    );
  });

  it('reuses the SegmentedControl track and active-segment surfaces in both themes', () => {
    for (const tokenTheme of [scopeBlock(':root'), scopeBlock('.dark')]) {
      expect(tokenValue(tokenTheme, '--page-group-bg')).toBe(
        'var(--panel-input-bg)',
      );
      expect(tokenValue(tokenTheme, '--page-tab-active-bg')).toBe('var(--panel-bg)');
      expect(tokenValue(tokenTheme, '--page-tab-active-edge')).toBe(
        'var(--panel-border)',
      );
    }
  });

  it('keeps every interaction token neutral in both themes', () => {
    for (const tokenTheme of [scopeBlock(':root'), scopeBlock('.dark')]) {
      expect(tokenValue(tokenTheme, '--page-tab-hover-bg')).toBe(neutralMix(4));
      expect(tokenValue(tokenTheme, '--page-tab-selected-bg')).toBe(neutralMix(7));
      expect(tokenValue(tokenTheme, '--page-tab-selected-edge')).toBe(
        neutralMix(18),
      );
      expect(tokenValue(tokenTheme, '--page-strip-feedback')).toBe(neutralMix(55));

      for (const token of [
        '--page-group-bg',
        '--page-tab-hover-bg',
        '--page-tab-active-bg',
        '--page-tab-active-edge',
        '--page-tab-selected-bg',
        '--page-tab-selected-edge',
        '--page-strip-feedback',
      ]) {
        expect(tokenValue(tokenTheme, token)).not.toContain('--primary');
      }
    }
  });
});
