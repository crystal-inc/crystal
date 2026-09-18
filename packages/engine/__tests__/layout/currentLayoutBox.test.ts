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

  it.each([
    [
      'excluded',
      {
        strokesIncludedInLayout: false,
        position: 'inside',
        opacity: 1,
        visible: true,
        alpha: 1,
      },
    ],
    [
      'center',
      {
        strokesIncludedInLayout: true,
        position: 'center',
        opacity: 1,
        visible: true,
        alpha: 1,
      },
    ],
    [
      'outside',
      {
        strokesIncludedInLayout: true,
        position: 'outside',
        opacity: 1,
        visible: true,
        alpha: 1,
      },
    ],
    [
      'transparent stroke',
      {
        strokesIncludedInLayout: true,
        position: 'inside',
        opacity: 0,
        visible: true,
        alpha: 1,
      },
    ],
    [
      'transparent paint',
      {
        strokesIncludedInLayout: true,
        position: 'inside',
        opacity: 1,
        visible: true,
        alpha: 0,
      },
    ],
    [
      'hidden paint',
      {
        strokesIncludedInLayout: true,
        position: 'inside',
        opacity: 1,
        visible: false,
        alpha: 1,
      },
    ],
  ] as const)('keeps %s stroke paint-only', (_, state) => {
    const frame = layoutFrame();
    frame.components.children!.flexLayout = {
      ...frame.components.children!.flexLayout!,
      strokesIncludedInLayout: state.strokesIncludedInLayout,
    };
    frame.components.strokes = {
      strokes: [
        {
          ...createDefaultStroke(),
          position: state.position,
          opacity: state.opacity,
          visible: state.visible,
          weight: uniformValue(12),
          paint: {
            type: 'solid',
            color: { r: 0, g: 0, b: 0, a: state.alpha },
          },
        },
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

    expect(resolveCurrentLayoutBox(frame)).toMatchObject({
      layoutStroke: { top: 0, right: 0, bottom: 0, left: 0 },
      hardMinimum: { width: 60, height: 40 },
    });
  });

  it('keeps Outside stroke in paint bounds while excluding it from layout', () => {
    const frame = layoutFrame();
    frame.components.strokes = {
      strokes: [
        {
          ...createDefaultStroke(),
          position: 'outside',
          weight: uniformValue(12),
        },
      ],
    };

    expect(resolveCurrentLayoutBox(frame)?.layoutStroke).toEqual({
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
    });
    expect(getNodeStrokeOutsetPerSide(frame)).toEqual({
      top: 12,
      right: 12,
      bottom: 12,
      left: 12,
    });
  });
});
