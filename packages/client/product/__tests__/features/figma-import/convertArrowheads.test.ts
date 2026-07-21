import { describe, it, expect, vi } from 'vitest';
import { convertArrowheads } from '@/features/figma-import/convertArrowheads';
import { convertFigmaTree } from '@/features/figma-import/convertNode';
import { createWarningCollector } from '@/features/figma-import/importWarnings';
import { treeNode } from './_fixtures';

describe('convertArrowheads', () => {
  it('returns null when neither arrowhead is set', () => {
    expect(convertArrowheads({})).toBeNull();
  });

  it('returns null when both arrowheads are NONE', () => {
    expect(convertArrowheads({ startArrowhead: 'NONE', endArrowhead: 'NONE' })).toBeNull();
  });

  it('maps ARROW_LINES to "arrow"', () => {
    expect(convertArrowheads({ endArrowhead: 'ARROW_LINES' })).toEqual({
      startArrowhead: 'none',
      endArrowhead: 'arrow',
    });
  });

  it('maps TRIANGLE_FILLED to "arrow"', () => {
    expect(convertArrowheads({ endArrowhead: 'TRIANGLE_FILLED' })?.endArrowhead).toBe('arrow');
  });

  it('maps CIRCLE_FILLED to "circle"', () => {
    expect(convertArrowheads({ startArrowhead: 'CIRCLE_FILLED' })?.startArrowhead).toBe('circle');
  });

  it('handles arrow on both ends', () => {
    expect(convertArrowheads({
      startArrowhead: 'ARROW_LINES',
      endArrowhead: 'ARROW_EQUILATERAL',
    })).toEqual({ startArrowhead: 'arrow', endArrowhead: 'arrow' });
  });

  it('shows an unknown-only endpoint as a generic arrow (marker kept, not null)', () => {
    expect(convertArrowheads({ endArrowhead: 'SOMETHING_NEW' })).toEqual({
      startArrowhead: 'none',
      endArrowhead: 'arrow',
    });
  });

  it('degrades an unknown variant to a generic arrow, keeping a known sibling too', () => {
    expect(convertArrowheads({
      startArrowhead: 'ARROW_LINES',
      endArrowhead: 'SOMETHING_NEW',
    })).toEqual({ startArrowhead: 'arrow', endArrowhead: 'arrow' });
  });
});

describe('convertArrowheads — lossy-endpoint warnings', () => {
  it('warns when a non-none endpoint style has no engine equivalent', () => {
    const push = vi.fn();
    convertArrowheads({ endArrowhead: 'SOMETHING_NEW' }, push);
    expect(push).toHaveBeenCalledWith('Arrowhead', expect.stringContaining('SOMETHING_NEW'));
  });

  it('does NOT warn for NONE / known / circle endpoints', () => {
    const push = vi.fn();
    convertArrowheads({ startArrowhead: 'NONE', endArrowhead: 'NONE' }, push);
    convertArrowheads({ startArrowhead: 'ARROW_LINES', endArrowhead: 'CIRCLE_FILLED' }, push);
    expect(push).not.toHaveBeenCalled();
  });

  it('keeps both ends as arrows AND warns when only one endpoint is unknown', () => {
    const push = vi.fn();
    const result = convertArrowheads({ startArrowhead: 'ARROW_LINES', endArrowhead: 'SOMETHING_NEW' }, push);
    // Known start → 'arrow' (silent, deliberate); unknown end → generic 'arrow'
    // (marker kept) + a single warning about the approximated shape.
    expect(result).toEqual({ startArrowhead: 'arrow', endArrowhead: 'arrow' });
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith('Arrowhead', expect.stringContaining('SOMETHING_NEW'));
  });

  it('surfaces the warning through the whole tree conversion (arrow node keeps importing)', () => {
    const line = treeNode('LINE', 'Arrow', {
      size: { x: 100, y: 0 },
      startArrowhead: 'ARROW_LINES',
      endArrowhead: 'SOMETHING_NEW',
    });
    const c = createWarningCollector();
    const { nodes } = convertFigmaTree([line], [], new Map(), new Map(), c.push);

    const arrow = nodes.find((n) => n.type === 'arrow');
    expect(arrow, 'the line still imports as an arrow node').toBeDefined();
    expect(arrow?.components.arrowheads).toEqual({ startArrowhead: 'arrow', endArrowhead: 'arrow' });
    expect(c.warnings.some((w) => w.feature === 'Arrowhead' && /SOMETHING_NEW/.test(w.reason))).toBe(true);
  });
});

describe('convertArrowheads — node routing', () => {
  it('promotes LINE with arrowheads to an "arrow" node and attaches the component', () => {
    const line = treeNode('LINE', 'Arrow', {
      size: { x: 100, y: 0 },
      endArrowhead: 'ARROW_LINES',
    });

    const { nodes } = convertFigmaTree([line], [], new Map());
    const arrow = nodes.find((n) => n.type === 'arrow');
    expect(arrow, 'LINE with arrowheads must produce an arrow node').toBeDefined();
    expect(arrow?.components.arrowheads).toEqual({
      startArrowhead: 'none',
      endArrowhead: 'arrow',
    });
    expect(nodes.find((n) => n.type === 'line'), 'LINE must not also produce a line node').toBeUndefined();
  });

  it('keeps a plain LINE as a "line" node when neither arrowhead is set', () => {
    const line = treeNode('LINE', 'Plain', { size: { x: 100, y: 0 } });

    const { nodes } = convertFigmaTree([line], [], new Map());
    const lineNode = nodes.find((n) => n.type === 'line');
    expect(lineNode, 'plain LINE must remain a line node').toBeDefined();
    expect(lineNode?.components.arrowheads).toBeUndefined();
  });

  it('keeps LINE as "line" when both ends are explicit NONE', () => {
    const line = treeNode('LINE', 'NoneNone', {
      size: { x: 100, y: 0 },
      startArrowhead: 'NONE',
      endArrowhead: 'NONE',
    });

    const { nodes } = convertFigmaTree([line], [], new Map());
    expect(nodes.find((n) => n.type === 'line')).toBeDefined();
    expect(nodes.find((n) => n.type === 'arrow')).toBeUndefined();
  });
});
