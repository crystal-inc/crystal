import {
  bindingTargetKey,
  type BindingTarget,
  type TokenType,
} from '@repo/engine/tokens';

/**
 * A node in the "Apply to..." menu tree. Items are leaves (a single target,
 * or a `fanout` array that the caller applies inside one labeled
 * transaction). `sub` nodes group children under a submenu trigger.
 */
export type ApplyMenuNode =
  | {
      kind: 'item';
      label: string;
      target?: BindingTarget;
      fanout?: BindingTarget[];
    }
  | { kind: 'sub'; label: string; children: ApplyMenuNode[] };

/**
 * Build the "Apply to..." menu for a token + the set of compatible
 * targets on the active selection. For dimension/number umbrellas the
 * resulting tree groups related targets under submenus (Sizing, Spacing,
 * Border radius, Stroke width). All other types render as a flat list.
 */
export function buildApplyMenu(
  type: TokenType,
  targets: readonly BindingTarget[],
): ApplyMenuNode[] {
  // Position is editable on the canvas, but is not offered as a token
  // application target in the Tokens panel's right-click menu.
  const menuTargets = targets.filter(
    (target) =>
      target.kind !== 'transform' ||
      (target.field !== 'x' && target.field !== 'y'),
  );
  if (type === 'dimension' || type === 'number') {
    return buildUmbrellaMenu(menuTargets, type === 'number');
  }
  return buildFlatMenu(menuTargets);
}

// ─── Label tables ────────────────────────────────────────────────────────────────

const TEXT_FIELD_LABEL: Record<string, string> = {
  fontFamily: 'Font Family',
  fontSize: 'Font Size',
  fontWeight: 'Font Weight',
  lineHeight: 'Line Height',
  letterSpacing: 'Letter Spacing',
  paragraphSpacing: 'Paragraph Spacing',
  paragraphIndent: 'Paragraph Indent',
  textCase: 'Text Case',
  textDecoration: 'Text Decoration',
  content: 'Text Content',
};

const TRANSFORM_FIELD_LABEL: Record<string, string> = {
  width: 'Width',
  height: 'Height',
  rotation: 'Rotation',
  minWidth: 'Minimum Width',
  maxWidth: 'Maximum Width',
  minHeight: 'Minimum Height',
  maxHeight: 'Maximum Height',
};

const EFFECT_FIELD_LABEL: Record<string, string> = {
  color: 'Effect Color',
  offsetX: 'Effect Offset X',
  offsetY: 'Effect Offset Y',
  radius: 'Effect Blur',
  spread: 'Effect Spread',
};

const LAYOUT_FIELD_LABEL: Record<string, string> = {
  paddingTop: 'Padding Top',
  paddingRight: 'Padding Right',
  paddingBottom: 'Padding Bottom',
  paddingLeft: 'Padding Left',
  gap: 'Gap',
  counterAxisSpacing: 'Row gap',
};

const CORNER_FIELD_LABEL: Record<string, string> = {
  all: 'All',
  topLeft: 'Top Left',
  topRight: 'Top Right',
  bottomRight: 'Bottom Right',
  bottomLeft: 'Bottom Left',
};

// ─── Flat menu (color, borderRadius, borderWidth, text fields, …) ────────────────

function baseLabel(t: BindingTarget): string {
  switch (t.kind) {
    case 'fill':
      return t.field === 'paint' ? 'Fill' : 'Fill Opacity';
    case 'stroke':
      if (t.field === 'paint') return 'Stroke';
      if (t.field === 'width') return 'Stroke Width';
      return 'Stroke Opacity';
    case 'effect':
      return EFFECT_FIELD_LABEL[t.field] ?? t.field;
    case 'cornerRadius':
      return CORNER_FIELD_LABEL[t.field] ?? t.field;
    case 'appearance':
      return 'Opacity';
    case 'appearance-visibility':
      return 'Visibility';
    case 'text':
      return TEXT_FIELD_LABEL[t.field] ?? t.field;
    case 'transform':
      return TRANSFORM_FIELD_LABEL[t.field] ?? t.field;
    case 'layout':
      return LAYOUT_FIELD_LABEL[t.field] ?? t.field;
    case 'borderSide':
      return `Border ${t.side} ${t.aspect}`;
  }
}

/** Disambiguation key — items with the same key get numbered when more than
 *  one of them appears in the menu. Only collection-backed kinds (multiple
 *  fills/strokes/effects on a node) need the per-item slot disambiguation;
 *  every other kind has a deterministic field-based label that's already
 *  unique within the menu. */
function ambiguityKey(t: BindingTarget): string | null {
  switch (t.kind) {
    case 'fill':
      return `fill:${t.field}`;
    case 'stroke':
      return `stroke:${t.field}`;
    case 'effect':
      return `effect:${t.field}`;
    default:
      return null;
  }
}

/** "Stroke Width" → "Stroke 2 Width" — splice the index between the kind word
 *  and any per-field qualifier so the label reads naturally for all collection
 *  kinds: "Fill 1" / "Stroke 2 Width" / "Effect Blur 3". */
function withIndex(label: string, index: number): string {
  const m = label.match(/^(Fill|Stroke|Effect [A-Z][a-z]+)(.*)$/);
  return m ? `${m[1]} ${index}${m[2]}` : `${label} ${index}`;
}

function buildFlatMenu(targets: readonly BindingTarget[]): ApplyMenuNode[] {
  const counts = new Map<string, number>();
  for (const t of targets) {
    const k = ambiguityKey(t);
    if (k !== null) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const seen = new Map<string, number>();
  return targets.map((t) => {
    const k = ambiguityKey(t);
    let label = baseLabel(t);
    if (k !== null && (counts.get(k) ?? 0) > 1) {
      const n = (seen.get(k) ?? 0) + 1;
      seen.set(k, n);
      label = withIndex(label, n);
    }
    return { kind: 'item', label, target: t };
  });
}

// ─── Umbrella menu (dimension / number) ──────────────────────────────────────────

function buildUmbrellaMenu(
  targets: readonly BindingTarget[],
  includeRotation: boolean,
): ApplyMenuNode[] {
  const sizing = targets.filter(
    (
      t,
    ): t is Extract<BindingTarget, { kind: 'transform' }> & {
      field: 'width' | 'height';
    } =>
      t.kind === 'transform' && (t.field === 'width' || t.field === 'height'),
  );
  const layoutPaddings = targets.filter(
    (
      t,
    ): t is Extract<BindingTarget, { kind: 'layout' }> & {
      field: 'paddingTop' | 'paddingRight' | 'paddingBottom' | 'paddingLeft';
    } =>
      t.kind === 'layout' &&
      (t.field === 'paddingTop' ||
        t.field === 'paddingRight' ||
        t.field === 'paddingBottom' ||
        t.field === 'paddingLeft'),
  );
  const gap = targets.find((t) => t.kind === 'layout' && t.field === 'gap');
  const rowGap = targets.find(
    (t) => t.kind === 'layout' && t.field === 'counterAxisSpacing',
  );
  const corners = targets.filter((t) => t.kind === 'cornerRadius');
  const strokeWidths = targets.filter(
    (t): t is Extract<BindingTarget, { kind: 'stroke' }> & { field: 'width' } =>
      t.kind === 'stroke' && t.field === 'width',
  );
  const bgBlur = targets.find(
    (t) => t.kind === 'effect' && t.field === 'radius',
  );
  const rotation = targets.find(
    (t) => t.kind === 'transform' && t.field === 'rotation',
  );

  const out: ApplyMenuNode[] = [];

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

  if (layoutPaddings.length > 0 || gap || rowGap) {
    const children: ApplyMenuNode[] = [];
    if (layoutPaddings.length > 0) {
      children.push({
        kind: 'item',
        label: 'All',
        fanout: [...layoutPaddings],
      });
    }
    if (gap) children.push({ kind: 'item', label: 'Gap', target: gap });
    if (rowGap)
      children.push({ kind: 'item', label: 'Row gap', target: rowGap });
    const left = layoutPaddings.find((t) => t.field === 'paddingLeft');
    const right = layoutPaddings.find((t) => t.field === 'paddingRight');
    const top = layoutPaddings.find((t) => t.field === 'paddingTop');
    const bottom = layoutPaddings.find((t) => t.field === 'paddingBottom');
    if (left && right)
      children.push({
        kind: 'item',
        label: 'Horizontal',
        fanout: [left, right],
      });
    if (top && bottom)
      children.push({ kind: 'item', label: 'Vertical', fanout: [top, bottom] });
    if (top) children.push({ kind: 'item', label: 'Top', target: top });
    if (right) children.push({ kind: 'item', label: 'Right', target: right });
    if (bottom)
      children.push({ kind: 'item', label: 'Bottom', target: bottom });
    if (left) children.push({ kind: 'item', label: 'Left', target: left });
    out.push({ kind: 'sub', label: 'Spacing', children });
  }

  if (corners.length > 0) {
    out.push({
      kind: 'sub',
      label: 'Border radius',
      children: corners.map((t) => ({
        kind: 'item' as const,
        label:
          t.kind === 'cornerRadius'
            ? (CORNER_FIELD_LABEL[t.field] ?? t.field)
            : '?',
        target: t,
      })),
    });
  }

  if (strokeWidths.length === 1) {
    out.push({ kind: 'item', label: 'Stroke width', target: strokeWidths[0]! });
  } else if (strokeWidths.length > 1) {
    out.push({
      kind: 'sub',
      label: 'Stroke width',
      children: strokeWidths.map((t, i) => ({
        kind: 'item' as const,
        label: `Stroke ${i + 1} width`,
        target: t,
      })),
    });
  }

  if (bgBlur)
    out.push({ kind: 'item', label: 'Background blur', target: bgBlur });
  if (includeRotation && rotation)
    out.push({ kind: 'item', label: 'Rotation', target: rotation });

  const projected = projectedTargetKeys(out);
  const remaining = targets.filter(
    (target) =>
      (includeRotation ||
        target.kind !== 'transform' ||
        target.field !== 'rotation') &&
      !projected.has(bindingTargetKey(target)),
  );
  out.push(...buildFlatMenu(remaining));

  return out;
}

function projectedTargetKeys(nodes: readonly ApplyMenuNode[]): Set<string> {
  const keys = new Set<string>();
  for (const node of nodes) {
    if (node.kind === 'sub') {
      for (const key of projectedTargetKeys(node.children)) keys.add(key);
      continue;
    }
    if (node.target) keys.add(bindingTargetKey(node.target));
    for (const target of node.fanout ?? []) {
      keys.add(bindingTargetKey(target));
    }
  }
  return keys;
}
