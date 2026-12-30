import { uniformValue } from '@repo/shared';
import { describe, it, expect } from 'vitest';
import {
  compatibleTargetsForToken,
  defaultTargetsForToken,
  matchingTargetForToken,
} from '../../src/tokens/apply';
import type { BindingTarget } from '../../src/tokens/binding/targets';
import { createNode } from '../../src/nodes/factory';
import { DEFAULT_FLEX_LAYOUT } from '../../src/layout/defaults';

const transform = { x: 0, y: 0, width: 100, height: 100, rotation: 0 };

const positionTargets = [
  { kind: 'transform', field: 'x' },
  { kind: 'transform', field: 'y' },
] satisfies BindingTarget[];

const cornerTargets = [
  { kind: 'cornerRadius', field: 'all' },
  { kind: 'cornerRadius', field: 'topLeft' },
  { kind: 'cornerRadius', field: 'topRight' },
  { kind: 'cornerRadius', field: 'bottomRight' },
  { kind: 'cornerRadius', field: 'bottomLeft' },
] satisfies BindingTarget[];

const layoutTargets = [
  { kind: 'layout', field: 'gap' },
  { kind: 'layout', field: 'counterAxisSpacing' },
  { kind: 'layout', field: 'paddingTop' },
  { kind: 'layout', field: 'paddingRight' },
  { kind: 'layout', field: 'paddingBottom' },
  { kind: 'layout', field: 'paddingLeft' },
] satisfies BindingTarget[];

describe('compatibleTargetsForToken', () => {
  it('distinguishes spacing, corners, dimension and number on a plain rectangle', () => {
    const rect = createNode('rect', { transform });
    expect(compatibleTargetsForToken(rect, 'spacing')).toEqual(positionTargets);
    expect(compatibleTargetsForToken(rect, 'borderRadius')).toEqual(
      cornerTargets,
    );

    const dimension = compatibleTargetsForToken(rect, 'dimension');
    expect(dimension).toEqual(
      expect.arrayContaining([
        { kind: 'transform', field: 'width' },
        { kind: 'transform', field: 'height' },
        ...cornerTargets,
        ...positionTargets,
      ]),
    );
    expect(dimension.filter((target) => target.kind === 'layout')).toEqual([]);
    expect(dimension).not.toContainEqual({
      kind: 'appearance',
      field: 'opacity',
    });
    expect(dimension).not.toContainEqual({
      kind: 'transform',
      field: 'rotation',
    });

    const number = compatibleTargetsForToken(rect, 'number');
    expect(number).toEqual(
      expect.arrayContaining([
        ...dimension,
        { kind: 'appearance', field: 'opacity' },
        { kind: 'transform', field: 'rotation' },
      ]),
    );

    const width = [{ kind: 'transform', field: 'width' }];
    expect(defaultTargetsForToken(rect, 'number')).toEqual(width);
    expect(defaultTargetsForToken(rect, 'dimension')).toEqual(width);
  });

  it('excludes the corner targets on a shape without corners', () => {
    const ellipse = createNode('ellipse', { transform });
    expect(compatibleTargetsForToken(ellipse, 'borderRadius')).toEqual([]);
    expect(
      compatibleTargetsForToken(ellipse, 'dimension').filter(
        (target) => target.kind === 'cornerRadius',
      ),
    ).toEqual([]);
  });

  it('adds gap, counter-axis spacing and four paddings only to the auto-layout frame', () => {
    const plain = createNode('frame', { transform });
    const auto = createNode('frame', {
      transform,
      children: { clipContent: true, flexLayout: { ...DEFAULT_FLEX_LAYOUT } },
    });

    expect(compatibleTargetsForToken(plain, 'spacing')).toEqual(
      positionTargets,
    );
    expect(compatibleTargetsForToken(auto, 'spacing')).toEqual([
      ...layoutTargets,
      ...positionTargets,
    ]);
    expect(
      compatibleTargetsForToken(plain, 'dimension').filter(
        (target) => target.kind === 'layout',
      ),
    ).toEqual([]);
    expect(
      compatibleTargetsForToken(auto, 'dimension').filter(
        (target) => target.kind === 'layout',
      ),
    ).toEqual(layoutTargets);
    expect(compatibleTargetsForToken(auto, 'number')).toEqual(
      expect.arrayContaining([
        { kind: 'layout', field: 'gap' },
        { kind: 'transform', field: 'rotation' },
      ]),
    );
  });

  it('advertises only the applicable fields for each effect at its own identity and index', () => {
    const rect = createNode('rect', {
      transform,
      effects: {
        effects: [
          {
            referenceId: 'outer',
            type: 'dropShadow',
            visible: true,
            radius: 12,
          },
          {
            referenceId: 'inner',
            type: 'innerShadow',
            visible: true,
            radius: 12,
          },
          { referenceId: 'blur', type: 'blur', visible: true, radius: 12 },
          {
            referenceId: 'behind',
            type: 'backgroundBlur',
            visible: true,
            radius: 4,
          },
        ],
      },
    });

    function effectTargets(type: 'number' | 'color') {
      return compatibleTargetsForToken(rect, type)
        .filter((target) => target.kind === 'effect')
        .map(({ effectKey, itemIndex, field }) => [
          effectKey,
          itemIndex,
          field,
        ]);
    }

    expect(effectTargets('number')).toEqual([
      ['outer', 0, 'radius'],
      ['outer', 0, 'spread'],
      ['outer', 0, 'offsetX'],
      ['outer', 0, 'offsetY'],
      ['inner', 1, 'radius'],
      ['inner', 1, 'spread'],
      ['inner', 1, 'offsetX'],
      ['inner', 1, 'offsetY'],
      ['blur', 2, 'radius'],
      ['behind', 3, 'radius'],
    ]);
    expect(effectTargets('color')).toEqual([
      ['outer', 0, 'color'],
      ['inner', 1, 'color'],
    ]);
    expect(compatibleTargetsForToken(rect, 'dimension')).toContainEqual({
      kind: 'effect',
      effectKey: 'behind',
      field: 'radius',
      itemIndex: 3,
    });
  });

  it('does not advertise color paint targets for gradients or images', () => {
    const rect = createNode('rect', {
      transform,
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

    expect(compatibleTargetsForToken(rect, 'color')).toEqual([]);
  });

  it('advertises dimension widths for strokes by their stable identity', () => {
    const rect = createNode('rect', {
      transform,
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
    expect(compatibleTargetsForToken(rect, 'dimension')).toContainEqual({
      kind: 'stroke',
      strokeKey: 'stroke-1',
      field: 'width',
      itemIndex: 0,
    });
  });
});

describe('matchingTargetForToken', () => {
  const item = (referenceId: string, gradient = false) => ({
    referenceId,
    visible: true,
    opacity: 1,
    blendMode: 'normal' as const,
    paint: gradient
      ? { type: 'linear-gradient' as const, stops: [], angle: 0 }
      : { type: 'solid' as const, color: { r: 0, g: 0, b: 0, a: 1 } },
  });
  const rect = (...ids: string[]) =>
    createNode('rect', {
      transform,
      fills: { fills: ids.map((id) => item(id)) },
    });
  const fill = (fillKey: string, itemIndex: number): BindingTarget => ({
    kind: 'fill',
    fillKey,
    field: 'paint',
    itemIndex,
  });

  it('is the same fill on a copy, wherever it stands now', () => {
    expect(
      matchingTargetForToken(
        rect('b', 'a'),
        'color',
        fill('a', 0),
        rect('a', 'b'),
      ),
    ).toEqual(fill('a', 1));
  });

  it('is the fill in the same place on another layer', () => {
    expect(
      matchingTargetForToken(
        rect('c', 'd'),
        'color',
        fill('b', 1),
        rect('a', 'b'),
      ),
    ).toEqual(fill('d', 1));
  });

  it('is nothing on a layer without such a fill', () => {
    expect(
      matchingTargetForToken(rect(), 'color', fill('a', 0), rect('a')),
    ).toBeUndefined();
    expect(
      matchingTargetForToken(rect('c'), 'color', fill('b', 1), rect('a', 'b')),
    ).toBeUndefined();
  });

  it.each([
    {
      list: 'fills',
      kind: 'fill',
      layer: (key: string, below: boolean) =>
        createNode('rect', {
          transform,
          fills: { fills: [...(below ? [item('g', true)] : []), item(key)] },
        }),
    },
    {
      list: 'strokes',
      kind: 'stroke',
      layer: (key: string, below: boolean) =>
        createNode('rect', {
          transform,
          strokes: {
            strokes: [...(below ? [item('g', true)] : []), item(key)].map(
              (stroke) => ({
                ...stroke,
                weight: uniformValue(1),
                position: 'center' as const,
              }),
            ),
          },
        }),
    },
    {
      list: 'shadows',
      kind: 'effect',
      layer: (key: string, below: boolean) =>
        createNode('rect', {
          transform,
          effects: {
            effects: [
              ...(below
                ? [
                    {
                      referenceId: 'g',
                      type: 'blur' as const,
                      visible: true,
                      radius: 4,
                    },
                  ]
                : []),
              {
                referenceId: key,
                type: 'dropShadow' as const,
                visible: true,
                blendMode: 'normal' as const,
                color: { r: 0, g: 0, b: 0, a: 1 },
                offset: { x: 0, y: 1 },
                radius: 1,
                spread: 0,
              },
            ],
          },
        }),
    },
  ])(
    'counts only the $list that take the token, as the menu numbers them',
    ({ kind, layer }) => {
      const plain = layer('plain', false);
      const mixed = layer('mixed', true);
      const [onPlain, onMixed] = [plain, mixed].map((node) =>
        compatibleTargetsForToken(node, 'color').find(
          (target) => target.kind === kind,
        ),
      );
      expect([onPlain, onMixed]).toMatchObject([
        { itemIndex: 0 },
        { itemIndex: 1 },
      ]);

      expect(matchingTargetForToken(mixed, 'color', onPlain!, plain)).toEqual(
        onMixed,
      );
      expect(matchingTargetForToken(plain, 'color', onMixed!, mixed)).toEqual(
        onPlain,
      );
    },
  );

  it('is the same Property where a layer has it once', () => {
    const corners: BindingTarget = { kind: 'cornerRadius', field: 'topLeft' };
    const ellipse = createNode('ellipse', { transform });
    expect(
      matchingTargetForToken(rect(), 'borderRadius', corners, rect()),
    ).toEqual(corners);
    expect(
      matchingTargetForToken(ellipse, 'borderRadius', corners, rect()),
    ).toBeUndefined();
  });
});
