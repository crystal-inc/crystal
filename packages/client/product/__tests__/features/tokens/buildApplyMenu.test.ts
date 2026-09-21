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

/** Convenience finder — recursive search by exact label. */
function findByLabel(
  nodes: ApplyMenuNode[],
  label: string,
): ApplyMenuNode | undefined {
  for (const n of nodes) {
    if (n.label === label) return n;
    if (n.kind === 'sub') {
      const inner = findByLabel(n.children, label);
      if (inner) return inner;
    }
  }
  return undefined;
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
  describe('flat (color)', () => {
    it('returns one item per fill, numbered when there are multiple', () => {
      const targets: BindingTarget[] = [
        { kind: 'fill', fillKey: 'a', field: 'paint' },
        { kind: 'fill', fillKey: 'b', field: 'paint' },
        { kind: 'stroke', strokeKey: 'c', field: 'paint' },
      ];
      const menu = buildApplyMenu('color', targets);
      expect(menu).toEqual([
        { kind: 'item', label: 'Fill 1', target: targets[0] },
        { kind: 'item', label: 'Fill 2', target: targets[1] },
        { kind: 'item', label: 'Stroke', target: targets[2] },
      ]);
    });

    it('flat list — no submenu wrappers', () => {
      const targets: BindingTarget[] = [
        { kind: 'fill', fillKey: 'a', field: 'paint' },
      ];
      const menu = buildApplyMenu('color', targets);
      expect(menu.every((n) => n.kind === 'item')).toBe(true);
    });
  });

  describe('flat (borderRadius)', () => {
    it('labels each corner by its slot — not generic "Corner Radius" five times', () => {
      const targets: BindingTarget[] = [
        { kind: 'cornerRadius', field: 'all' },
        { kind: 'cornerRadius', field: 'topLeft' },
        { kind: 'cornerRadius', field: 'topRight' },
        { kind: 'cornerRadius', field: 'bottomRight' },
        { kind: 'cornerRadius', field: 'bottomLeft' },
      ];
      const menu = buildApplyMenu('borderRadius', targets);
      expect(menu.map((n) => n.label)).toEqual([
        'All',
        'Top Left',
        'Top Right',
        'Bottom Right',
        'Bottom Left',
      ]);
    });
  });

  describe('flat (strokeWidth standalone)', () => {
    it('numbers stroke widths when more than one', () => {
      const targets: BindingTarget[] = [
        { kind: 'stroke', strokeKey: 'a', field: 'width' },
        { kind: 'stroke', strokeKey: 'b', field: 'width' },
      ];
      const menu = buildApplyMenu('strokeWidth', targets);
      expect(menu.map((n) => n.label)).toEqual([
        'Stroke 1 Width',
        'Stroke 2 Width',
      ]);
    });
  });

  describe('dimension umbrella', () => {
    it('exposes wrapped counter-axis spacing as Row gap beside Gap', () => {
      const gap: BindingTarget = { kind: 'layout', field: 'gap' };
      const rowGap: BindingTarget = {
        kind: 'layout',
        field: 'counterAxisSpacing',
      };

      const menu = buildApplyMenu('dimension', [gap, rowGap]);
      expect(findByLabel(menu, 'Gap')).toMatchObject({ target: gap });
      expect(findByLabel(menu, 'Row gap')).toMatchObject({ target: rowGap });
      expect(projectedTargetKeys(menu)).toEqual(
        new Set([bindingTargetKey(gap), bindingTargetKey(rowGap)]),
      );
      expect(buildApplyMenu('spacing', [rowGap])).toEqual([
        { kind: 'item', label: 'Row gap', target: rowGap },
      ]);
    });

    it('groups paddings under a Spacing submenu with All / Horizontal / Vertical aggregates', () => {
      const top: BindingTarget = { kind: 'layout', field: 'paddingTop' };
      const right: BindingTarget = { kind: 'layout', field: 'paddingRight' };
      const bottom: BindingTarget = { kind: 'layout', field: 'paddingBottom' };
      const left: BindingTarget = { kind: 'layout', field: 'paddingLeft' };
      const gap: BindingTarget = { kind: 'layout', field: 'gap' };

      const menu = buildApplyMenu('dimension', [top, right, bottom, left, gap]);
      const spacing = menu.find(
        (n) => n.kind === 'sub' && n.label === 'Spacing',
      );
      expect(spacing).toBeDefined();
      expect(spacing!.kind).toBe('sub');

      const all = findByLabel(menu, 'All');
      expect(all).toBeDefined();
      expect(all!.kind).toBe('item');
      // "All" inside Spacing submenu fans out to all 4 paddings (NOT gap).
      expect((all as Extract<ApplyMenuNode, { kind: 'item' }>).fanout).toEqual([
        top,
        right,
        bottom,
        left,
      ]);

      const horizontal = findByLabel(menu, 'Horizontal');
      expect(horizontal).toBeDefined();
      expect(
        (horizontal as Extract<ApplyMenuNode, { kind: 'item' }>).fanout,
      ).toEqual([left, right]);

      const vertical = findByLabel(menu, 'Vertical');
      expect(vertical).toBeDefined();
      expect(
        (vertical as Extract<ApplyMenuNode, { kind: 'item' }>).fanout,
      ).toEqual([top, bottom]);
    });

    it('groups width/height under Sizing submenu with All aggregate', () => {
      const w: BindingTarget = { kind: 'transform', field: 'width' };
      const h: BindingTarget = { kind: 'transform', field: 'height' };
      const menu = buildApplyMenu('dimension', [w, h]);
      const sizing = menu.find((n) => n.kind === 'sub' && n.label === 'Sizing');
      expect(sizing).toBeDefined();
      const all = findByLabel(menu, 'All');
      expect(all).toBeDefined();
      expect((all as Extract<ApplyMenuNode, { kind: 'item' }>).fanout).toEqual([
        w,
        h,
      ]);
      // Plus individual Width / Height entries
      expect(findByLabel(menu, 'Width')).toBeDefined();
      expect(findByLabel(menu, 'Height')).toBeDefined();
    });

    it('groups corner radius variants under Border radius submenu', () => {
      const tl: BindingTarget = { kind: 'cornerRadius', field: 'topLeft' };
      const tr: BindingTarget = { kind: 'cornerRadius', field: 'topRight' };
      const all: BindingTarget = { kind: 'cornerRadius', field: 'all' };
      const menu = buildApplyMenu('dimension', [all, tl, tr]);
      const sub = menu.find(
        (n) => n.kind === 'sub' && n.label === 'Border radius',
      );
      expect(sub).toBeDefined();
      expect(sub!.kind).toBe('sub');
      const subNode = sub as Extract<ApplyMenuNode, { kind: 'sub' }>;
      const labels = subNode.children.map((c) => c.label);
      expect(labels).toEqual(['All', 'Top Left', 'Top Right']);
    });
  });

  describe('Stroke width', () => {
    it('single stroke width collapses to a flat top-level item', () => {
      const w: BindingTarget = {
        kind: 'stroke',
        strokeKey: 's1',
        field: 'width',
      };
      const menu = buildApplyMenu('dimension', [w]);
      const item = menu.find((n) => n.label === 'Stroke width');
      expect(item).toBeDefined();
      expect(item!.kind).toBe('item');
      expect((item as Extract<ApplyMenuNode, { kind: 'item' }>).target).toBe(w);
    });

    it('multiple stroke widths produce a submenu with numbered children', () => {
      const w1: BindingTarget = {
        kind: 'stroke',
        strokeKey: 's1',
        field: 'width',
      };
      const w2: BindingTarget = {
        kind: 'stroke',
        strokeKey: 's2',
        field: 'width',
      };
      const menu = buildApplyMenu('dimension', [w1, w2]);
      const sub = menu.find((n) => n.label === 'Stroke width');
      expect(sub).toBeDefined();
      expect(sub!.kind).toBe('sub');
      const subNode = sub as Extract<ApplyMenuNode, { kind: 'sub' }>;
      expect(subNode.children.map((c) => c.label)).toEqual([
        'Stroke 1 width',
        'Stroke 2 width',
      ]);
    });
  });

  describe('number umbrella', () => {
    it.each(['number', 'dimension'] as const)(
      'projects every registry-compatible %s target into the rendered menu',
      (type) => {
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
      },
    );

    it('includes Rotation as flat item', () => {
      const rot: BindingTarget = { kind: 'transform', field: 'rotation' };
      const menu = buildApplyMenu('number', [rot]);
      expect(menu).toEqual([{ kind: 'item', label: 'Rotation', target: rot }]);
    });

    it('dimension umbrella does NOT surface rotation', () => {
      const rot: BindingTarget = { kind: 'transform', field: 'rotation' };
      const menu = buildApplyMenu('dimension', [rot]);
      expect(menu).toEqual([]);
    });
  });

  describe('miscellaneous flat items', () => {
    it.each(['dimension', 'spacing'] as const)(
      'hides position targets from the %s right-click menu',
      (type) => {
        const bgBlur: BindingTarget = {
          kind: 'effect',
          effectKey: 'e1',
          field: 'radius',
        };
        const x: BindingTarget = { kind: 'transform', field: 'x' };
        const y: BindingTarget = { kind: 'transform', field: 'y' };
        const menu = buildApplyMenu(type, [bgBlur, x, y]);
        expect(projectedTargetKeys(menu)).toEqual(
          new Set([bindingTargetKey(bgBlur)]),
        );
        expect(menu.every((n) => n.kind === 'item')).toBe(true);
      },
    );
  });
});
