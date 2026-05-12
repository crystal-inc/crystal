import { describe, it, expect } from 'vitest';
import { convertArrowheads } from '../convertArrowheads';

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

  it('returns null when an unknown variant is the only value (both ends resolve to none)', () => {
    expect(convertArrowheads({ endArrowhead: 'SOMETHING_NEW' })).toBeNull();
  });

  it('maps unknown values to "none" while keeping a known sibling', () => {
    expect(convertArrowheads({
      startArrowhead: 'ARROW_LINES',
      endArrowhead: 'SOMETHING_NEW',
    })).toEqual({ startArrowhead: 'arrow', endArrowhead: 'none' });
  });
});

import { convertFigmaTree } from '../convertNode';
import { treeNode } from './_fixtures';

describe('convertArrowheads — node routing', () => {
  it('attaches arrowheads to a LINE node when present', () => {
    const line = treeNode('LINE', 'Arrow', {
      size: { x: 100, y: 0 },
      endArrowhead: 'ARROW_LINES',
    });

    const { nodes } = convertFigmaTree([line], [], new Map());
    const lineNode = nodes.find((n) => n.type === 'line');
    expect(lineNode?.components.arrowheads).toEqual({
      startArrowhead: 'none',
      endArrowhead: 'arrow',
    });
  });

  it('leaves LINE without arrowheads when neither is set', () => {
    const line = treeNode('LINE', 'Plain', { size: { x: 100, y: 0 } });

    const { nodes } = convertFigmaTree([line], [], new Map());
    const lineNode = nodes.find((n) => n.type === 'line');
    expect(lineNode?.components.arrowheads).toBeUndefined();
  });
});
