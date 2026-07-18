import { describe, it, expect } from 'vitest';
import { convertFigmaTree } from '@/features/figma-import/convertNode';
import { createWarningCollector, type ImportWarning } from '@/features/figma-import/importWarnings';
import { treeNode } from './_fixtures';
import type { FigmaTreeNode } from '@/features/figma-import/buildTree';

/**
 * Run the real conversion with a live collector so these tests exercise the
 * whole threading path (converter → processNode → convertFigmaTree), not just an
 * isolated helper.
 */
function collectWarnings(nodes: FigmaTreeNode[]): ImportWarning[] {
  const collector = createWarningCollector();
  convertFigmaTree(nodes, [], new Map(), new Map(), collector.push);
  return collector.warnings;
}

const find = (warnings: ImportWarning[], feature: string) =>
  warnings.find((w) => w.feature === feature);

describe('.fig lossy-import warnings — never silently drop', () => {
  it('emits nothing for a clean rectangle', () => {
    expect(collectWarnings([treeNode('RECTANGLE', 'Box')])).toEqual([]);
  });

  // ── convertNode / mapNodeType ────────────────────────────────────────────
  it('warns when an unsupported layer type (CONNECTOR) is skipped', () => {
    const warnings = collectWarnings([treeNode('CONNECTOR', 'Flow arrow')]);
    const w = find(warnings, 'Layer type');
    expect(w).toBeDefined();
    expect(w!.reason).toContain('CONNECTOR');
    expect(w!.reason).toContain('Flow arrow');
    // A fully-skipped node has no engine id.
    expect(w!.nodeId).toBeUndefined();
  });

  it('warns for an unknown/future layer type', () => {
    const warnings = collectWarnings([treeNode('WIDGET', 'Embed')]);
    expect(find(warnings, 'Layer type')?.reason).toContain('WIDGET');
  });

  // ── convertBlendMode ─────────────────────────────────────────────────────
  it('warns when a blend mode has no engine equivalent (DISSOLVE)', () => {
    // Every REAL Figma blend maps now (the 16 CSS + linear-dodge + linear-burn +
    // normal/pass-through); DISSOLVE is a dithered-alpha mode with no compositing
    // equivalent — it exercises the unknown-mode fallback (→ normal + a warning).
    const warnings = collectWarnings([treeNode('RECTANGLE', 'Shaded', { blendMode: 'DISSOLVE' })]);
    const w = find(warnings, 'Blend mode');
    expect(w).toBeDefined();
    expect(w!.reason).toContain('DISSOLVE');
    // Node-scoped losses carry the engine node id.
    expect(typeof w!.nodeId).toBe('string');
  });

  // ── convertEffects ───────────────────────────────────────────────────────
  it('warns when an unsupported effect type is dropped', () => {
    const warnings = collectWarnings([
      treeNode('RECTANGLE', 'Noisy', { effects: [{ type: 'NOISE', radius: 4 }] }),
    ]);
    expect(find(warnings, 'Effect')?.reason).toContain('NOISE');
  });

  // ── convertPaint ─────────────────────────────────────────────────────────
  it('warns when an emoji fill is dropped', () => {
    const warnings = collectWarnings([
      treeNode('RECTANGLE', 'Sticker', { fillPaints: [{ type: 'EMOJI' }] }),
    ]);
    expect(find(warnings, 'Emoji fill')).toBeDefined();
  });

  it('warns when an image/emoji stroke is dropped', () => {
    const warnings = collectWarnings([
      treeNode('RECTANGLE', 'Bordered', { strokePaints: [{ type: 'IMAGE' }], strokeWeight: 2 }),
    ]);
    expect(find(warnings, 'Stroke')?.reason).toContain('image');
  });

  // ── convertText ──────────────────────────────────────────────────────────
  it('warns when a font is substituted for one we cannot load', () => {
    const warnings = collectWarnings([
      treeNode('TEXT', 'Heading', {
        textData: { characters: 'Hello' },
        fontSize: 16,
        fontName: { family: 'Totally Fake Face 9000', style: 'Regular', postscript: '' },
      }),
    ]);
    const w = find(warnings, 'Font');
    expect(w).toBeDefined();
    expect(w!.reason).toContain('Totally Fake Face 9000');
  });

  it('does NOT warn when the requested font is available (case-insensitive)', () => {
    const warnings = collectWarnings([
      treeNode('TEXT', 'Heading', {
        textData: { characters: 'Hi' },
        fontName: { family: 'inter', style: 'Regular', postscript: '' },
      }),
    ]);
    expect(find(warnings, 'Font')).toBeUndefined();
  });

  // ── threading through recursion ──────────────────────────────────────────
  it('collects a warning for a loss nested deep inside a frame subtree', () => {
    const tree = treeNode('FRAME', 'Card', {}, [
      treeNode('FRAME', 'Inner', {}, [treeNode('CONNECTOR', 'nested arrow')]),
    ]);
    expect(find(collectWarnings([tree]), 'Layer type')?.reason).toContain('nested arrow');
  });
});
