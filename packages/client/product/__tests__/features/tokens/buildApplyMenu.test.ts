import { describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { uniformValue } from '@repo/shared';
import {
  bindingTargetKey,
  compatibleTargetsForToken,
  type BindingTarget,
} from '@repo/engine/tokens';
import {
  buildApplyMenu,
  type ApplyMenuNode,
} from '@/features/tokens/shared/components/buildApplyMenu';

function submenu(nodes: readonly ApplyMenuNode[], label: string) {
  const match = nodes.find(
    (node) => node.kind === 'sub' && node.label === label,
  );
  if (!match || match.kind !== 'sub')
    throw new Error(`Missing submenu: ${label}`);
  return match.children;
}

function projectedTargetKeys(nodes: readonly ApplyMenuNode[]): Set<string> {
  const keys = new Set<string>();
  for (const node of nodes) {
    if (node.kind === 'sub') {
      for (const key of projectedTargetKeys(node.children)) keys.add(key);
      continue;
    }
    if (node.target) keys.add(bindingTargetKey(node.target));
    for (const target of node.fanout ?? []) keys.add(bindingTargetKey(target));
  }
  return keys;
}

describe('buildApplyMenu', () => {
  it('keeps standalone token targets flat and distinguishes collection slots', () => {
    const fillA = { kind: 'fill', fillKey: 'a', field: 'paint' } as const;
    const fillB = { kind: 'fill', fillKey: 'b', field: 'paint' } as const;
    const stroke = { kind: 'stroke', strokeKey: 'c', field: 'paint' } as const;
    expect(buildApplyMenu('color', [fillA])).toEqual([
      { kind: 'item', label: 'Fill', target: fillA },
    ]);
    expect(buildApplyMenu('color', [fillA, fillB, stroke])).toEqual([
      { kind: 'item', label: 'Fill 1', target: fillA },
      { kind: 'item', label: 'Fill 2', target: fillB },
      { kind: 'item', label: 'Stroke', target: stroke },
    ]);
    const corners = (
      ['all', 'topLeft', 'topRight', 'bottomRight', 'bottomLeft'] as const
    ).map((field) => ({ kind: 'cornerRadius', field }) as const);
    expect(
      buildApplyMenu('borderRadius', corners).map((node) => node.label),
    ).toEqual(['All', 'Top Left', 'Top Right', 'Bottom Right', 'Bottom Left']);
  });

  it('connects each dimension submenu and its aggregates to the correct fields', () => {
    const top: BindingTarget = { kind: 'layout', field: 'paddingTop' };
    const right: BindingTarget = { kind: 'layout', field: 'paddingRight' };
    const bottom: BindingTarget = { kind: 'layout', field: 'paddingBottom' };
    const left: BindingTarget = { kind: 'layout', field: 'paddingLeft' };
    const gap: BindingTarget = { kind: 'layout', field: 'gap' };
    const rowGap: BindingTarget = {
      kind: 'layout',
      field: 'counterAxisSpacing',
    };
    const width: BindingTarget = { kind: 'transform', field: 'width' };
    const height: BindingTarget = { kind: 'transform', field: 'height' };
    const all: BindingTarget = { kind: 'cornerRadius', field: 'all' };
    const topLeft: BindingTarget = { kind: 'cornerRadius', field: 'topLeft' };
    const topRight: BindingTarget = { kind: 'cornerRadius', field: 'topRight' };
    const menu = buildApplyMenu('dimension', [
      top,
      right,
      bottom,
      left,
      gap,
      rowGap,
      width,
      height,
      all,
      topLeft,
      topRight,
    ]);

    expect(submenu(menu, 'Spacing')).toEqual(
      expect.arrayContaining([
        { kind: 'item', label: 'All', fanout: [top, right, bottom, left] },
        { kind: 'item', label: 'Horizontal', fanout: [left, right] },
        { kind: 'item', label: 'Vertical', fanout: [top, bottom] },
        { kind: 'item', label: 'Gap', target: gap },
        { kind: 'item', label: 'Row gap', target: rowGap },
      ]),
    );
    expect(submenu(menu, 'Sizing')).toEqual([
      { kind: 'item', label: 'All', fanout: [width, height] },
      { kind: 'item', label: 'Width', target: width },
      { kind: 'item', label: 'Height', target: height },
    ]);
    expect(submenu(menu, 'Border radius').map((node) => node.label)).toEqual([
      'All',
      'Top Left',
      'Top Right',
    ]);
    const gapOnly = buildApplyMenu('dimension', [gap, rowGap]);
    expect(submenu(gapOnly, 'Spacing')).toEqual([
      { kind: 'item', label: 'Gap', target: gap },
      { kind: 'item', label: 'Row gap', target: rowGap },
    ]);
    expect(projectedTargetKeys(gapOnly)).toEqual(
      new Set([bindingTargetKey(gap), bindingTargetKey(rowGap)]),
    );
    expect(buildApplyMenu('spacing', [rowGap])).toEqual([
      { kind: 'item', label: 'Row gap', target: rowGap },
    ]);
  });

  it('groups multiple stroke widths, limits rotation to number, and omits canvas position', () => {
    const first = { kind: 'stroke', strokeKey: 's1', field: 'width' } as const;
    const second = { kind: 'stroke', strokeKey: 's2', field: 'width' } as const;
    expect(
      buildApplyMenu('strokeWidth', [first, second]).map((node) => node.label),
    ).toEqual(['Stroke 1 Width', 'Stroke 2 Width']);
    expect(buildApplyMenu('dimension', [first])).toEqual([
      { kind: 'item', label: 'Stroke width', target: first },
    ]);
    expect(
      submenu(buildApplyMenu('dimension', [first, second]), 'Stroke width'),
    ).toEqual([
      { kind: 'item', label: 'Stroke 1 width', target: first },
      { kind: 'item', label: 'Stroke 2 width', target: second },
    ]);

    const rotation: BindingTarget = { kind: 'transform', field: 'rotation' };
    expect(buildApplyMenu('number', [rotation])).toEqual([
      { kind: 'item', label: 'Rotation', target: rotation },
    ]);
    expect(buildApplyMenu('dimension', [rotation])).toEqual([]);

    const blur: BindingTarget = {
      kind: 'effect',
      effectKey: 'e1',
      field: 'radius',
    };
    const x: BindingTarget = { kind: 'transform', field: 'x' };
    const y: BindingTarget = { kind: 'transform', field: 'y' };
    for (const type of ['dimension', 'spacing'] as const) {
      const menu = buildApplyMenu(type, [blur, x, y]);
      expect(projectedTargetKeys(menu)).toEqual(
        new Set([bindingTargetKey(blur)]),
      );
      expect(menu.every((node) => node.kind === 'item')).toBe(true);
    }
  });

  it('projects every compatible numeric target except canvas position', () => {
    const node = createNode('text', {
      transform: { x: 0, y: 0, width: 100, height: 80, rotation: 0 },
    });
    node.components.layoutChild = {
      sizing: { horizontal: 'fixed', vertical: 'fixed' },
      participation: 'flow',
      bounds: {
        horizontal: { min: 0, max: 200 },
        vertical: { min: 0, max: 200 },
      },
    };
    node.components.cornerRadius = {
      cornerRadius: uniformValue(4),
    };
    node.components.strokes = {
      strokes: [
        {
          referenceId: 'stroke-1',
          paint: {
            type: 'solid',
            color: { r: 0, g: 0, b: 0, a: 1 },
          },
          weight: uniformValue(1),
          opacity: 1,
          visible: true,
          blendMode: 'normal',
          position: 'center',
        },
      ],
    };
    node.components.effects = {
      effects: [
        {
          referenceId: 'shadow-1',
          type: 'dropShadow',
          visible: true,
          radius: 8,
          spread: 2,
          offset: { x: 1, y: 2 },
          color: { r: 0, g: 0, b: 0, a: 1 },
        },
      ],
    };

    for (const type of ['number', 'dimension'] as const) {
      const targets = compatibleTargetsForToken(node, type);
      expect(projectedTargetKeys(buildApplyMenu(type, targets))).toEqual(
        new Set(
          targets
            .filter(
              (target) =>
                target.kind !== 'transform' ||
                (target.field !== 'x' && target.field !== 'y'),
            )
            .map(bindingTargetKey),
        ),
      );
    }
  });
});
