import type { BindingTarget, VariableType } from '@repo/engine/variables';
import { buildTargetLabels } from '../domain/targetLabels';

/**
 * A node in the "Apply to..." menu tree. Items are leaves (a single target,
 * or a `fanout` array that the caller applies inside one labeled
 * transaction). `sub` nodes group children under a submenu trigger.
 */
export type ApplyMenuNode =
  | { kind: 'item'; label: string; target?: BindingTarget; fanout?: BindingTarget[] }
  | { kind: 'sub'; label: string; children: ApplyMenuNode[] };

/**
 * Build the "Apply to..." menu for a variable + the set of compatible
 * targets on the active selection. For dimension/number umbrellas the
 * resulting tree groups related targets under submenus (Sizing, Spacing,
 * Border radius, Border width). All other types render as a flat list.
 */
export function buildApplyMenu(
  type: VariableType,
  targets: readonly BindingTarget[],
): ApplyMenuNode[] {
  if (type === 'dimension' || type === 'number') {
    return buildUmbrellaMenu(targets, type === 'number');
  }
  // Flat list for everything else.
  const labels = buildTargetLabels(targets);
  return targets.map((t, i) => ({
    kind: 'item' as const,
    label: labels[i] ?? '?',
    target: t,
  }));
}

function buildUmbrellaMenu(
  targets: readonly BindingTarget[],
  includeRotation: boolean,
): ApplyMenuNode[] {
  const sizing = targets.filter(
    (t): t is Extract<BindingTarget, { kind: 'transform' }> & { field: 'width' | 'height' } =>
      t.kind === 'transform' && (t.field === 'width' || t.field === 'height'),
  );
  const layoutPaddings = targets.filter(
    (t): t is Extract<BindingTarget, { kind: 'layout' }> & {
      field: 'paddingTop' | 'paddingRight' | 'paddingBottom' | 'paddingLeft';
    } => t.kind === 'layout' && t.field !== 'gap',
  );
  const gap = targets.find((t) => t.kind === 'layout' && t.field === 'gap');
  const corners = targets.filter((t) => t.kind === 'cornerRadius');
  const strokeWidths = targets.filter(
    (t): t is Extract<BindingTarget, { kind: 'stroke' }> & { field: 'width' } =>
      t.kind === 'stroke' && t.field === 'width',
  );
  const bgBlur = targets.find((t) => t.kind === 'effect' && t.field === 'radius');
  const x = targets.find((t) => t.kind === 'transform' && t.field === 'x');
  const y = targets.find((t) => t.kind === 'transform' && t.field === 'y');
  const rotation = targets.find((t) => t.kind === 'transform' && t.field === 'rotation');

  const out: ApplyMenuNode[] = [];

  // Sizing submenu
  if (sizing.length > 0) {
    const children: ApplyMenuNode[] = [
      { kind: 'item', label: 'All', fanout: [...sizing] },
      ...sizing.map((t) => ({
        kind: 'item' as const,
        label: t.field === 'width' ? 'Width' : 'Height',
        target: t,
      })),
    ];
    out.push({ kind: 'sub', label: 'Sizing', children });
  }

  // Spacing submenu
  if (layoutPaddings.length > 0 || gap) {
    const children: ApplyMenuNode[] = [];
    if (layoutPaddings.length > 0) {
      children.push({ kind: 'item', label: 'All', fanout: [...layoutPaddings] });
    }
    if (gap) children.push({ kind: 'item', label: 'Gap', target: gap });
    const left = layoutPaddings.find((t) => t.field === 'paddingLeft');
    const right = layoutPaddings.find((t) => t.field === 'paddingRight');
    const top = layoutPaddings.find((t) => t.field === 'paddingTop');
    const bottom = layoutPaddings.find((t) => t.field === 'paddingBottom');
    if (left && right) children.push({ kind: 'item', label: 'Horizontal', fanout: [left, right] });
    if (top && bottom) children.push({ kind: 'item', label: 'Vertical', fanout: [top, bottom] });
    if (top) children.push({ kind: 'item', label: 'Top', target: top });
    if (right) children.push({ kind: 'item', label: 'Right', target: right });
    if (bottom) children.push({ kind: 'item', label: 'Bottom', target: bottom });
    if (left) children.push({ kind: 'item', label: 'Left', target: left });
    out.push({ kind: 'sub', label: 'Spacing', children });
  }

  // Border radius submenu
  if (corners.length > 0) {
    const cornerLabel: Record<string, string> = {
      all: 'All',
      topLeft: 'Top Left',
      topRight: 'Top Right',
      bottomRight: 'Bottom Right',
      bottomLeft: 'Bottom Left',
    };
    out.push({
      kind: 'sub',
      label: 'Border radius',
      children: corners.map((t) => ({
        kind: 'item' as const,
        label: t.kind === 'cornerRadius' ? (cornerLabel[t.field] ?? t.field) : '?',
        target: t,
      })),
    });
  }

  // Border width — collapse single-child to flat per audit
  if (strokeWidths.length === 1) {
    out.push({ kind: 'item', label: 'Border width', target: strokeWidths[0]! });
  } else if (strokeWidths.length > 1) {
    out.push({
      kind: 'sub',
      label: 'Border width',
      children: strokeWidths.map((t, i) => ({
        kind: 'item' as const,
        label: `Stroke ${i + 1} width`,
        target: t,
      })),
    });
  }

  if (bgBlur) out.push({ kind: 'item', label: 'Background blur', target: bgBlur });
  if (x) out.push({ kind: 'item', label: 'X', target: x });
  if (y) out.push({ kind: 'item', label: 'Y', target: y });
  if (includeRotation && rotation) out.push({ kind: 'item', label: 'Rotation', target: rotation });

  return out;
}
