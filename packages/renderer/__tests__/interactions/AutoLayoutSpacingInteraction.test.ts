import { describe, expect, it } from 'vitest';
import { nodeSceneTarget } from '@repo/engine/scene';
import { spacingIntents } from '../../src/interactions/gestures/AutoLayoutSpacingInteraction';
import { arbitrateAutoLayoutHit } from '../../src/interactions/helpers/autoLayoutCanvasHit';
import { hitTestLabel } from '../../src/interactions/helpers/chromeHitTest';
import type { AutoLayoutCanvasHit } from '../../src/render-core/chrome/autoLayoutCanvasState';

function hit(distancePx = 0, knobDistancePx = distancePx): AutoLayoutCanvasHit {
  return {
    frameId: 'f',
    target: nodeSceneTarget('f'),
    distancePx,
    knobDistancePx,
    handle: {
      id: 'gap:main:0:1',
      axis: 'main',
      row: 0,
      slot: 1,
      value: -20,
      position: { x: 50, y: 50 },
      segment: [
        { x: 50, y: 0 },
        { x: 50, y: 100 },
      ],
    },
  };
}
const plain = { altKey: false, shiftKey: false };

describe('canvas spacing leaf edits', () => {
  it('normalizes positive, negative and near-zero gaps like the panel', () => {
    const gap = hit();
    for (const [value, expected] of [
      [1.236, 1.24],
      [-1.236, -1.24],
      [-0.005, 0],
      [0.005, 0],
    ] as const) {
      expect(spacingIntents(gap, value, plain), String(value)).toEqual([
        {
          kind: 'set-property',
          target: nodeSceneTarget('f'),
          property: {
            kind: 'component-field',
            component: 'children',
            path: ['flexLayout', 'distribution', 'gap'],
          },
          value: expected,
        },
        {
          kind: 'clear-binding',
          target: nodeSceneTarget('f'),
          binding: { kind: 'layout', field: 'gap' },
        },
      ]);
    }
  });
  it('keeps decimal padding, clamps negatives and clears only edited bindings', () => {
    const padding: AutoLayoutCanvasHit = {
      ...hit(),
      handle: {
        id: 'padding:left',
        side: 'left',
        value: 20,
        position: { x: 10, y: 50 },
        segment: [
          { x: 0, y: 50 },
          { x: 20, y: 50 },
        ],
      },
    };
    const intents = spacingIntents(padding, 12.345, {
      altKey: true,
      shiftKey: false,
    });
    expect(intents).toMatchObject([
      { property: { path: ['flexLayout', 'padding', 'left'] }, value: 12.345 },
      { binding: { field: 'paddingLeft' } },
      { property: { path: ['flexLayout', 'padding', 'right'] }, value: 12.345 },
      { binding: { field: 'paddingRight' } },
    ]);
    expect(spacingIntents(padding, -2, plain)[0]).toMatchObject({ value: 0 });
    expect(spacingIntents(padding, NaN, plain)).toEqual([]);
    expect(spacingIntents(padding, Infinity, plain)).toEqual([]);
  });
  it('does not turn Auto into a numeric gap intent', () => {
    const auto = hit();
    expect(
      spacingIntents(
        {
          ...auto,
          handle: {
            ...auto.handle,
            value: 'Auto',
          } as AutoLayoutCanvasHit['handle'],
        },
        42,
        plain,
      ),
    ).toEqual([]);
  });
});

describe('nearest canvas control arbitration', () => {
  it('compares gap core and slop with other controls and resolves exact ties', () => {
    expect(
      arbitrateAutoLayoutHit(hit(5, 5), [{ kind: 'body', distancePx: 0 }]),
    ).toBe('spacing');
    expect(
      arbitrateAutoLayoutHit(hit(0, 20), [{ kind: 'body', distancePx: 0 }]),
    ).toBe('body');
    expect(
      arbitrateAutoLayoutHit(hit(4), [
        { kind: 'corner', distancePx: 2 },
        { kind: 'transform', distancePx: 1 },
        { kind: 'label', distancePx: 3 },
      ]),
    ).toBe('transform');
    expect(
      arbitrateAutoLayoutHit(hit(0), [
        { kind: 'label', distancePx: 0 },
        { kind: 'transform', distancePx: 0 },
      ]),
    ).toBe('spacing');
    expect(
      arbitrateAutoLayoutHit(hit(5), [
        { kind: 'transform', distancePx: 1 },
        { kind: 'corner', distancePx: 1 },
      ]),
    ).toBe('corner');
    expect(
      arbitrateAutoLayoutHit(hit(5), [
        { kind: 'corner', distancePx: 4 },
        { kind: 'label', distancePx: 1 },
      ]),
    ).toBe('label');
  });
  it('measures the actual oriented label without its hit slop', () => {
    const quad = [
      { x: 0, y: 10 },
      { x: 10, y: 0 },
      { x: 20, y: 10 },
      { x: 10, y: 20 },
    ] as const;
    const labels = [{ nodeId: 'label', quad }];
    expect(hitTestLabel(10, 10, labels)?.distancePx).toBe(0);
    expect(hitTestLabel(10, 24, labels)?.distancePx).toBe(4);
  });
});
