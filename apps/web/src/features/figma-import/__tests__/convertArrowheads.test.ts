import { describe, it, expect } from 'vitest';
import { convertArrowheads } from '../convertArrowheads';
import type { FigmaNodeChange } from '../parseFigFile';

function lineNode(overrides: Partial<FigmaNodeChange> = {}): FigmaNodeChange {
  return { ...overrides };
}

describe('convertArrowheads', () => {
  it('returns null when neither arrowhead is set', () => {
    expect(convertArrowheads(lineNode())).toBeNull();
  });

  it('returns null when both arrowheads are NONE', () => {
    expect(convertArrowheads(lineNode({ startArrowhead: 'NONE', endArrowhead: 'NONE' }))).toBeNull();
  });

  it('maps ARROW_LINES to "arrow"', () => {
    const r = convertArrowheads(lineNode({ endArrowhead: 'ARROW_LINES' }));
    expect(r).toEqual({ startArrowhead: 'none', endArrowhead: 'arrow' });
  });

  it('maps TRIANGLE_FILLED to "arrow"', () => {
    const r = convertArrowheads(lineNode({ endArrowhead: 'TRIANGLE_FILLED' }));
    expect(r?.endArrowhead).toBe('arrow');
  });

  it('maps CIRCLE_FILLED to "circle"', () => {
    const r = convertArrowheads(lineNode({ startArrowhead: 'CIRCLE_FILLED' }));
    expect(r?.startArrowhead).toBe('circle');
  });

  it('handles arrow on both ends', () => {
    const r = convertArrowheads(lineNode({
      startArrowhead: 'ARROW_LINES',
      endArrowhead: 'ARROW_EQUILATERAL',
    }));
    expect(r).toEqual({ startArrowhead: 'arrow', endArrowhead: 'arrow' });
  });

  it('returns null when an unknown variant is the only value (both ends resolve to none)', () => {
    expect(convertArrowheads(lineNode({ endArrowhead: 'SOMETHING_NEW' }))).toBeNull();
  });

  it('maps unknown values to "none" while keeping a known sibling', () => {
    const r = convertArrowheads(lineNode({
      startArrowhead: 'ARROW_LINES',
      endArrowhead: 'SOMETHING_NEW',
    }));
    expect(r).toEqual({ startArrowhead: 'arrow', endArrowhead: 'none' });
  });
});

import { convertFigmaTree } from '../convertNode';
import type { FigmaTreeNode } from '../buildTree';

describe('convertArrowheads — node routing', () => {
  it('attaches arrowheads to a LINE node when present', () => {
    const line: FigmaTreeNode = {
      type: 'LINE',
      node: {
        name: 'Arrow',
        transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
        size: { x: 100, y: 0 },
        endArrowhead: 'ARROW_LINES',
      } as FigmaTreeNode['node'],
      children: [],
    };

    const { nodes } = convertFigmaTree([line], [], new Map());
    const lineNode = nodes.find((n) => n.type === 'line');
    expect(lineNode?.components.arrowheads).toEqual({
      startArrowhead: 'none',
      endArrowhead: 'arrow',
    });
  });

  it('leaves LINE without arrowheads when neither is set', () => {
    const line: FigmaTreeNode = {
      type: 'LINE',
      node: {
        name: 'Plain',
        transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
        size: { x: 100, y: 0 },
      } as FigmaTreeNode['node'],
      children: [],
    };

    const { nodes } = convertFigmaTree([line], [], new Map());
    const lineNode = nodes.find((n) => n.type === 'line');
    expect(lineNode?.components.arrowheads).toBeUndefined();
  });
});
