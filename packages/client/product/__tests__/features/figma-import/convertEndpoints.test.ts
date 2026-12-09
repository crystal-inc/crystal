import { describe, it, expect, vi } from 'vitest';
import { convertEndpoints } from '@/features/figma-import/convertEndpoints';
import { convertFigmaTree } from '@/features/figma-import/convertNode';
import { createWarningCollector } from '@/features/figma-import/importWarnings';
import { treeNode } from './_fixtures';

describe('convertEndpoints', () => {
  it('returns null when neither arrowhead is set', () => {
    expect(convertEndpoints({})).toBeNull();
  });

  it('returns null when both arrowheads are NONE', () => {
    expect(
      convertEndpoints({ startArrowhead: 'NONE', endArrowhead: 'NONE' }),
    ).toBeNull();
  });

  it('maps ARROW_LINES to "arrow"', () => {
    expect(convertEndpoints({ endArrowhead: 'ARROW_LINES' })).toEqual({
      start: 'none',
      end: 'arrow',
    });
  });

  it('maps TRIANGLE_FILLED to "arrow"', () => {
    expect(convertEndpoints({ endArrowhead: 'TRIANGLE_FILLED' })?.end).toBe(
      'arrow',
    );
  });

  it('maps CIRCLE_FILLED to "circle"', () => {
    expect(convertEndpoints({ startArrowhead: 'CIRCLE_FILLED' })?.start).toBe(
      'circle',
    );
  });

  it('handles arrow on both ends', () => {
    expect(
      convertEndpoints({
        startArrowhead: 'ARROW_LINES',
        endArrowhead: 'ARROW_EQUILATERAL',
      }),
    ).toEqual({ start: 'arrow', end: 'arrow' });
  });

  it('shows an unknown-only endpoint as a generic arrow (marker kept, not null)', () => {
    expect(convertEndpoints({ endArrowhead: 'SOMETHING_NEW' })).toEqual({
      start: 'none',
      end: 'arrow',
    });
  });

  it('degrades an unknown variant to a generic arrow, keeping a known sibling too', () => {
    expect(
      convertEndpoints({
        startArrowhead: 'ARROW_LINES',
        endArrowhead: 'SOMETHING_NEW',
      }),
    ).toEqual({ start: 'arrow', end: 'arrow' });
  });
});

describe('convertEndpoints — lossy-endpoint warnings', () => {
  it('warns when a non-none endpoint style has no engine equivalent', () => {
    const push = vi.fn();
    convertEndpoints({ endArrowhead: 'SOMETHING_NEW' }, push);
    expect(push).toHaveBeenCalledWith(
      'Arrowhead',
      expect.stringContaining('SOMETHING_NEW'),
    );
  });

  it('does NOT warn for NONE / known / circle endpoints', () => {
    const push = vi.fn();
    convertEndpoints({ startArrowhead: 'NONE', endArrowhead: 'NONE' }, push);
    convertEndpoints(
      { startArrowhead: 'ARROW_LINES', endArrowhead: 'CIRCLE_FILLED' },
      push,
    );
    expect(push).not.toHaveBeenCalled();
  });

  it('keeps both ends as arrows AND warns when only one endpoint is unknown', () => {
    const push = vi.fn();
    const result = convertEndpoints(
      { startArrowhead: 'ARROW_LINES', endArrowhead: 'SOMETHING_NEW' },
      push,
    );
    // Known start → 'arrow' (silent, deliberate); unknown end → generic 'arrow'
    // (marker kept) + a single warning about the approximated shape.
    expect(result).toEqual({ start: 'arrow', end: 'arrow' });
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith(
      'Arrowhead',
      expect.stringContaining('SOMETHING_NEW'),
    );
  });

  it('surfaces the warning through the whole tree conversion (arrow node keeps importing)', () => {
    const line = treeNode('LINE', 'Arrow', {
      size: { x: 100, y: 0 },
      startArrowhead: 'ARROW_LINES',
      endArrowhead: 'SOMETHING_NEW',
    });
    const c = createWarningCollector();
    const { nodes } = convertFigmaTree(
      [line],
      [],
      new Map(),
      new Map(),
      c.push,
    );

    const arrow = nodes.find((n) => n.type === 'arrow');
    expect(arrow, 'the line still imports as an arrow node').toBeDefined();
    expect(arrow?.components.endpoints).toEqual({
      start: 'arrow',
      end: 'arrow',
    });
    expect(
      c.warnings.some(
        (w) => w.feature === 'Arrowhead' && /SOMETHING_NEW/.test(w.reason),
      ),
    ).toBe(true);
  });
});

describe('convertEndpoints — node routing', () => {
  it('promotes LINE with arrowheads to an "arrow" node and attaches the component', () => {
    const line = treeNode('LINE', 'Arrow', {
      size: { x: 100, y: 0 },
      endArrowhead: 'ARROW_LINES',
    });

    const { nodes } = convertFigmaTree([line], [], new Map());
    const arrow = nodes.find((n) => n.type === 'arrow');
    expect(
      arrow,
      'LINE with arrowheads must produce an arrow node',
    ).toBeDefined();
    expect(arrow?.components.endpoints).toEqual({
      start: 'none',
      end: 'arrow',
    });
    expect(
      nodes.find((n) => n.type === 'line'),
      'LINE must not also produce a line node',
    ).toBeUndefined();
  });

  it('keeps a plain LINE as a "line" node when neither arrowhead is set', () => {
    const line = treeNode('LINE', 'Plain', { size: { x: 100, y: 0 } });

    const { nodes } = convertFigmaTree([line], [], new Map());
    const lineNode = nodes.find((n) => n.type === 'line');
    expect(lineNode, 'plain LINE must remain a line node').toBeDefined();
    expect(lineNode?.components.endpoints).toEqual({
      start: 'none',
      end: 'none',
    });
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
