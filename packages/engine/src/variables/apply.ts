import { generateId } from '@repo/shared';
import type { VariableType } from './types';
import type { BaseNode } from '../nodes/types';
import type { BindingTarget } from './binding/targets';
import { TEXT_FIELD_FOR_VARIABLE_TYPE } from './binding/textFields';
import { hasComponent } from '../nodes/guards';

/**
 * Returns the targets that a click-without-explicit-target apply should
 * fan out to. **The single source of truth for left-click defaults** —
 * mirrors Tokens Studio's behaviour:
 *
 *   - `sizing`      → both `transform.width` AND `transform.height` (TS "all")
 *   - `borderWidth` → every stroke's `width` (TS "all sides" — one binding per stroke)
 *   - everything else → a single-element array carrying the heuristic default
 *     (or `[]` when no compatible target exists on this node)
 *
 * Right-click "Apply as …" overrides bypass this and pass an explicit
 * `target` to `applyVariable`. Callers wanting the canonical scalar
 * default can read `defaultTargetsForVariable(...)[0]`.
 */
export function defaultTargetsForVariable(
  node: BaseNode,
  variableType: VariableType,
): BindingTarget[] {
  if (variableType === 'sizing') {
    return [
      { kind: 'transform', field: 'width' },
      { kind: 'transform', field: 'height' },
    ];
  }
  if (variableType === 'borderWidth') {
    return compatibleTargetsForVariable(node, variableType);
  }
  const first = compatibleTargetsForVariable(node, variableType)[0];
  return first ? [first] : [];
}

/**
 * Targets that count as "dimension" (length-typed) on a node, in canonical
 * order. Used by both `dimension` (directly) and `number` (which appends
 * `transform.rotation`). Co-located with `compatibleTargetsForVariable` so
 * the umbrella categories share a single source of truth.
 */
function collectDimensionTargets(node: BaseNode): BindingTarget[] {
  const targets: BindingTarget[] = [];

  // Spacing — auto-layout padding + gap when the frame has layout.
  if (hasComponent(node, 'children') && node.components.children.layout) {
    targets.push(
      { kind: 'layout', field: 'gap' },
      { kind: 'layout', field: 'paddingTop' },
      { kind: 'layout', field: 'paddingRight' },
      { kind: 'layout', field: 'paddingBottom' },
      { kind: 'layout', field: 'paddingLeft' },
    );
  }

  // Sizing.
  targets.push(
    { kind: 'transform', field: 'width' },
    { kind: 'transform', field: 'height' },
  );

  // Border radius — all + 4 corners when the node supports cornerRadius.
  if (node.components.cornerRadius) {
    targets.push(
      { kind: 'cornerRadius', field: 'all' },
      { kind: 'cornerRadius', field: 'topLeft' },
      { kind: 'cornerRadius', field: 'topRight' },
      { kind: 'cornerRadius', field: 'bottomRight' },
      { kind: 'cornerRadius', field: 'bottomLeft' },
    );
  }

  // Border width — one entry per stroke. `itemIndex` pins each target to its
  // exact stroke so a fan-out over several UNSTAMPED strokes stamps each item
  // correctly (see `ensureCollectionReferenceId`).
  const strokes = node.components.strokes?.strokes;
  if (strokes) {
    strokes.forEach((s, i) => {
      targets.push({
        kind: 'stroke',
        strokeKey: s.referenceId ?? generateId(),
        field: 'width',
        itemIndex: i,
      });
    });
  }

  // Background blur — first 'backgroundBlur' effect's radius (if it has a
  // referenceId — without one we can't address it stably).
  const effects = node.components.effects?.effects;
  const bgBlurIndex = effects ? effects.findIndex((e) => e.type === 'backgroundBlur') : -1;
  if (effects && bgBlurIndex >= 0 && effects[bgBlurIndex]!.referenceId) {
    targets.push({
      kind: 'effect',
      effectKey: effects[bgBlurIndex]!.referenceId!,
      field: 'radius',
      itemIndex: bgBlurIndex,
    });
  }

  // Position.
  targets.push(
    { kind: 'transform', field: 'x' },
    { kind: 'transform', field: 'y' },
  );

  return targets;
}

/**
 * All binding targets on a node compatible with the given variable type,
 * in canonical order — the first element is the heuristic best-match target.
 *
 * Callers (e.g. right-click "Apply as..." submenu) walk the list when the
 * user wants to pick an explicit target instead of the default. The
 * left-click default itself is computed by `defaultTargetsForVariable`.
 */
export function compatibleTargetsForVariable(
  node: BaseNode,
  variableType: VariableType,
): BindingTarget[] {
  const results: BindingTarget[] = [];

  switch (variableType) {
    case 'color': {
      const fills = node.components.fills?.fills;
      if (fills) {
        fills.forEach((f, i) => {
          results.push({ kind: 'fill', fillKey: f.referenceId ?? generateId(), field: 'paint', itemIndex: i });
        });
      }
      const strokes = node.components.strokes?.strokes;
      if (strokes) {
        strokes.forEach((s, i) => {
          results.push({ kind: 'stroke', strokeKey: s.referenceId ?? generateId(), field: 'paint', itemIndex: i });
        });
      }
      return results;
    }
    case 'opacity':
      return [{ kind: 'appearance', field: 'opacity' }];
    case 'boolean':
      return [{ kind: 'appearance-visibility' }];
    case 'borderRadius':
      if (!node.components.cornerRadius) return [];
      return [
        { kind: 'cornerRadius', field: 'all' },
        { kind: 'cornerRadius', field: 'topLeft' },
        { kind: 'cornerRadius', field: 'topRight' },
        { kind: 'cornerRadius', field: 'bottomRight' },
        { kind: 'cornerRadius', field: 'bottomLeft' },
      ];
    case 'borderWidth': {
      const strokes = node.components.strokes?.strokes;
      if (!strokes) return [];
      return strokes.map((s, i) => ({
        kind: 'stroke' as const,
        strokeKey: s.referenceId ?? generateId(),
        field: 'width' as const,
        itemIndex: i,
      }));
    }
    case 'sizing':
      return [
        { kind: 'transform', field: 'width' },
        { kind: 'transform', field: 'height' },
      ];
    case 'spacing': {
      if (!hasComponent(node, 'children') || !node.components.children.layout) return [];
      return [
        { kind: 'layout', field: 'gap' },
        { kind: 'layout', field: 'paddingTop' },
        { kind: 'layout', field: 'paddingRight' },
        { kind: 'layout', field: 'paddingBottom' },
        { kind: 'layout', field: 'paddingLeft' },
      ];
    }
    case 'string':
      if (!hasComponent(node, 'text')) return [];
      return [{ kind: 'text', field: 'content' }];
    case 'dimension':
      return collectDimensionTargets(node);
    case 'number':
      return [...collectDimensionTargets(node), { kind: 'transform', field: 'rotation' }];
    default: {
      const textField = TEXT_FIELD_FOR_VARIABLE_TYPE[variableType];
      if (textField && hasComponent(node, 'text')) return [{ kind: 'text', field: textField }];
      return [];
    }
  }
}
