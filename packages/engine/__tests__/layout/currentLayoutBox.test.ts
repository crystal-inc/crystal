import { describe, expect, it } from 'vitest';
import { createDefaultStroke } from '@repo/paint';
import { perSideValue, uniformValue } from '@repo/shared';
import { createTestNode } from '../../src/testing';
import { resolveCurrentLayoutBox } from '../../src/layout';
import { getNodeStrokeOutsetPerSide } from '../../src/geometry';

function layoutFrame() {
  return createTestNode('frame', {
    children: {
      clipContent: false,
      flexLayout: {
        mode: 'flex',
        direction: 'horizontal',
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        alignment: { horizontal: 'start', vertical: 'start' },
        distribution: { mode: 'packed', gap: 0 },
        wrap: false,
        counterAxis: { mode: 'auto' },
        stacking: 'last-on-top',
        padding: { top: 10, right: 20, bottom: 30, left: 40 },
        strokesIncludedInLayout: true,
      },
    },
  });
}

describe('current layout box', () => {
  it('combines four physical paddings with per-edge Inside stroke exactly once', () => {
    const frame = layoutFrame();
    const stroke = {
      ...createDefaultStroke(),
      position: 'inside' as const,
      weight: perSideValue({ top: 1, right: 2, bottom: 3, left: 4 }),
    };
    frame.components.strokes = { strokes: [stroke, { ...stroke }] };

    expect(resolveCurrentLayoutBox(frame)).toEqual({
      padding: { top: 10, right: 20, bottom: 30, left: 40 },
      layoutStroke: { top: 1, right: 2, bottom: 3, left: 4 },
      contentInsets: { top: 11, right: 22, bottom: 33, left: 44 },
      hardMinimum: { width: 66, height: 44 },
    });
  });

  it('omits all authored Inside strokes when strokes are excluded from layout', () => {
    const frame = layoutFrame();
    frame.components.children!.flexLayout!.strokesIncludedInLayout = false;
    frame.components.strokes = {
      strokes: [
        {
          ...createDefaultStroke(),
          position: 'inside',
          weight: uniformValue(12),
        },
      ],
    };
    expect(resolveCurrentLayoutBox(frame)).toMatchObject({
      layoutStroke: { top: 0, right: 0, bottom: 0, left: 0 },
      hardMinimum: { width: 60, height: 40 },
    });
  });

  it('excludes paint-only strokes and effects while preserving outside paint bounds', () => {
    const frame = layoutFrame();
    const inside = {
      ...createDefaultStroke(),
      position: 'inside' as const,
      weight: uniformValue(12),
    };
    frame.components.strokes = {
      strokes: [
        { ...inside, position: 'center' },
        { ...inside, opacity: 0 },
        {
          ...inside,
          paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 0 } },
        },
        { ...inside, visible: false },
        { ...inside, position: 'outside' },
      ],
    };
    frame.components.effects = {
      effects: [
        {
          type: 'dropShadow',
          visible: true,
          color: { r: 0, g: 0, b: 0, a: 1 },
          offset: { x: 20, y: -20 },
          radius: 30,
          spread: 10,
        },
      ],
    };

    // Insets fold with a per-edge maximum. Even one admitted stroke changes
    // the zero result, regardless of which other excluded strokes are present.
    expect(resolveCurrentLayoutBox(frame)).toMatchObject({
      layoutStroke: { top: 0, right: 0, bottom: 0, left: 0 },
      hardMinimum: { width: 60, height: 40 },
    });
    expect(getNodeStrokeOutsetPerSide(frame)).toEqual({
      top: 12,
      right: 12,
      bottom: 12,
      left: 12,
    });
  });
});
