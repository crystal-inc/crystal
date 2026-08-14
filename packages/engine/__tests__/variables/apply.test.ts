import { uniformValue } from '@repo/shared';
import { describe, it, expect } from 'vitest';
import {
  compatibleTargetsForVariable,
  defaultTargetsForVariable,
} from '../../src/variables/apply';
import { createNode } from '../../src/nodes/factory';
import { DEFAULT_LAYOUT_CONFIG } from '../../src/layout/defaults';

// Default-target coverage lives in `./defaultTargets.test.ts` — that file
// owns the single source of truth for left-click apply behaviour.

describe('compatibleTargetsForVariable — Phase 3 expansions', () => {
  it.each(['number', 'dimension'] as const)(
    '%s preserves Width as its default application target',
    (type) => {
      const rect = createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 80, rotation: 0 },
      });

      expect(defaultTargetsForVariable(rect, type)).toEqual([
        { kind: 'transform', field: 'width' },
      ]);
    },
  );

  it.each([
    ['dropShadow', ['radius', 'spread', 'offsetX', 'offsetY']],
    ['innerShadow', ['radius', 'spread', 'offsetX', 'offsetY']],
    ['blur', ['radius']],
    ['backgroundBlur', ['radius']],
  ] as const)(
    'advertises only applicable fields for %s effects',
    (effectType, expectedFields) => {
      const rect = createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 80, rotation: 0 },
      });
      rect.components.effects = {
        effects: [
          {
            referenceId: 'effect-1',
            type: effectType,
            visible: true,
            radius: 12,
          },
        ],
      };

      const targets = compatibleTargetsForVariable(rect, 'number').filter(
        (target) => target.kind === 'effect',
      );
      expect(targets.map(({ field }) => field)).toEqual(expectedFields);
    },
  );

  it('does not advertise color paint targets for gradients or images', () => {
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 80, rotation: 0 },
      fills: {
        fills: [
          {
            referenceId: 'gradient-fill',
            paint: { type: 'linear-gradient', stops: [], angle: 0 },
            opacity: 1,
            visible: true,
          },
          {
            referenceId: 'image-fill',
            paint: { type: 'image', imageHash: 'hash', scaleMode: 'fill' },
            opacity: 1,
            visible: true,
          },
        ],
      },
    });

    expect(compatibleTargetsForVariable(rect, 'color')).toEqual([]);
  });

  it.each([
    ['dropShadow', ['color']],
    ['innerShadow', ['color']],
    ['blur', []],
    ['backgroundBlur', []],
  ] as const)(
    'advertises only applicable color fields for %s effects',
    (effectType, expectedFields) => {
      const rect = createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 80, rotation: 0 },
      });
      rect.components.effects = {
        effects: [
          {
            referenceId: 'effect-1',
            type: effectType,
            visible: true,
            radius: 12,
          },
        ],
      };

      const targets = compatibleTargetsForVariable(rect, 'color').filter(
        (target) => target.kind === 'effect',
      );
      expect(targets.map(({ field }) => field)).toEqual(expectedFields);
    },
  );
  // 3.1
  it('boolean → appearance-visibility', () => {
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    expect(compatibleTargetsForVariable(rect, 'boolean')).toEqual([
      { kind: 'appearance-visibility' },
    ]);
  });

  it('boolean → appearance-visibility on any node type', () => {
    const text = createNode('text', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    expect(compatibleTargetsForVariable(text, 'boolean')).toEqual([
      { kind: 'appearance-visibility' },
    ]);
    expect(compatibleTargetsForVariable(frame, 'boolean')).toEqual([
      { kind: 'appearance-visibility' },
    ]);
  });

  // 3.2
  it('borderRadius → all + 4 corners on rect with cornerRadius', () => {
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const targets = compatibleTargetsForVariable(rect, 'borderRadius');
    expect(targets).toEqual([
      { kind: 'cornerRadius', field: 'all' },
      { kind: 'cornerRadius', field: 'topLeft' },
      { kind: 'cornerRadius', field: 'topRight' },
      { kind: 'cornerRadius', field: 'bottomRight' },
      { kind: 'cornerRadius', field: 'bottomLeft' },
    ]);
  });

  it('borderRadius → empty on node without cornerRadius (ellipse)', () => {
    const ellipse = createNode('ellipse', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    expect(compatibleTargetsForVariable(ellipse, 'borderRadius')).toEqual([]);
  });

  // 3.3
  it('spacing → layout fields and position when auto-layout present', () => {
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      children: { clipContent: true, layout: { ...DEFAULT_LAYOUT_CONFIG } },
    });
    expect(compatibleTargetsForVariable(frame, 'spacing')).toEqual([
      { kind: 'layout', field: 'gap' },
      { kind: 'layout', field: 'paddingTop' },
      { kind: 'layout', field: 'paddingRight' },
      { kind: 'layout', field: 'paddingBottom' },
      { kind: 'layout', field: 'paddingLeft' },
      { kind: 'transform', field: 'x' },
      { kind: 'transform', field: 'y' },
    ]);
  });

  it('spacing → position when no auto-layout', () => {
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    expect(compatibleTargetsForVariable(frame, 'spacing')).toEqual([
      { kind: 'transform', field: 'x' },
      { kind: 'transform', field: 'y' },
    ]);
  });

  it('spacing → position for non-frame nodes', () => {
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    expect(compatibleTargetsForVariable(rect, 'spacing')).toEqual([
      { kind: 'transform', field: 'x' },
      { kind: 'transform', field: 'y' },
    ]);
  });

  // 3.4
  it('string → text.content on text node', () => {
    const text = createNode('text', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    expect(compatibleTargetsForVariable(text, 'string')).toEqual([
      { kind: 'text', field: 'content' },
    ]);
  });

  it('string → empty on non-text node', () => {
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    expect(compatibleTargetsForVariable(rect, 'string')).toEqual([]);
  });

  // 3.5
  it('dimension umbrella covers expected slots on rect', () => {
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const targets = compatibleTargetsForVariable(rect, 'dimension');
    expect(targets).toContainEqual({ kind: 'transform', field: 'width' });
    expect(targets).toContainEqual({ kind: 'transform', field: 'height' });
    expect(targets).toContainEqual({ kind: 'cornerRadius', field: 'all' });
    expect(targets).toContainEqual({ kind: 'cornerRadius', field: 'topLeft' });
    expect(targets).toContainEqual({ kind: 'cornerRadius', field: 'topRight' });
    expect(targets).toContainEqual({
      kind: 'cornerRadius',
      field: 'bottomRight',
    });
    expect(targets).toContainEqual({
      kind: 'cornerRadius',
      field: 'bottomLeft',
    });
    expect(targets).toContainEqual({ kind: 'transform', field: 'x' });
    expect(targets).toContainEqual({ kind: 'transform', field: 'y' });
    expect(targets).not.toContainEqual({
      kind: 'appearance',
      field: 'opacity',
    });
    expect(targets).not.toContainEqual({
      kind: 'transform',
      field: 'rotation',
    });
  });

  it('dimension umbrella excludes layout fields when no auto-layout', () => {
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const targets = compatibleTargetsForVariable(rect, 'dimension');
    expect(targets).not.toContainEqual({ kind: 'layout', field: 'gap' });
    expect(targets).not.toContainEqual({ kind: 'layout', field: 'paddingTop' });
  });

  it('dimension umbrella includes layout fields when auto-layout present', () => {
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      children: { clipContent: true, layout: { ...DEFAULT_LAYOUT_CONFIG } },
    });
    const targets = compatibleTargetsForVariable(frame, 'dimension');
    expect(targets).toContainEqual({ kind: 'layout', field: 'gap' });
    expect(targets).toContainEqual({ kind: 'layout', field: 'paddingTop' });
    expect(targets).toContainEqual({ kind: 'layout', field: 'paddingRight' });
    expect(targets).toContainEqual({ kind: 'layout', field: 'paddingBottom' });
    expect(targets).toContainEqual({ kind: 'layout', field: 'paddingLeft' });
  });

  it('dimension umbrella excludes cornerRadius targets when node lacks cornerRadius (ellipse)', () => {
    const ellipse = createNode('ellipse', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const targets = compatibleTargetsForVariable(ellipse, 'dimension');
    expect(targets).not.toContainEqual({ kind: 'cornerRadius', field: 'all' });
  });

  it('dimension umbrella includes stroke width target when strokes exist', () => {
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      strokes: {
        strokes: [
          {
            referenceId: 'stroke-1',
            paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
            weight: uniformValue(2),
            opacity: 1,
            position: 'center',
            visible: true,
          },
        ],
      },
    });
    const targets = compatibleTargetsForVariable(rect, 'dimension');
    expect(targets).toContainEqual({
      kind: 'stroke',
      strokeKey: 'stroke-1',
      field: 'width',
      itemIndex: 0,
    });
  });

  it('dimension umbrella includes background-blur effect radius when present', () => {
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      effects: {
        effects: [
          {
            referenceId: 'effect-bg',
            type: 'backgroundBlur',
            visible: true,
            radius: 4,
          },
        ],
      },
    });
    const targets = compatibleTargetsForVariable(rect, 'dimension');
    expect(targets).toContainEqual({
      kind: 'effect',
      effectKey: 'effect-bg',
      field: 'radius',
      itemIndex: 0,
    });
  });

  // 3.6
  it('number umbrella includes dimension, opacity, and rotation targets', () => {
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const dim = compatibleTargetsForVariable(rect, 'dimension');
    const num = compatibleTargetsForVariable(rect, 'number');
    for (const target of dim) expect(num).toContainEqual(target);
    expect(num).toContainEqual({ kind: 'appearance', field: 'opacity' });
    expect(num).toContainEqual({ kind: 'transform', field: 'rotation' });
  });

  it('number umbrella on auto-layout frame includes layout + rotation', () => {
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      children: { clipContent: true, layout: { ...DEFAULT_LAYOUT_CONFIG } },
    });
    const targets = compatibleTargetsForVariable(frame, 'number');
    expect(targets).toContainEqual({ kind: 'layout', field: 'gap' });
    expect(targets).toContainEqual({ kind: 'transform', field: 'rotation' });
  });
});
