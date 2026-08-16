import { generateId } from '@repo/shared';
import type { TokenType } from './types';
import type { BaseNode } from '../nodes/types';
import type { BindingTarget } from './binding/targets';
import { TEXT_FIELD_FOR_TOKEN_TYPE } from './binding/textFields';
import { hasComponent } from '../nodes/guards';
import { canBindToken } from './binding/scoping';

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
 * `target` to `applyToken`. Callers wanting the canonical scalar
 * default can read `defaultTargetsForToken(...)[0]`.
 */
export function defaultTargetsForToken(
  node: BaseNode,
  tokenType: TokenType,
): BindingTarget[] {
  if (tokenType === 'sizing') {
    return [
      { kind: 'transform', field: 'width' },
      { kind: 'transform', field: 'height' },
    ];
  }
  if (tokenType === 'borderWidth') {
    return compatibleTargetsForToken(node, tokenType).filter(
      (target) => target.kind === 'stroke' && target.field === 'width',
    );
  }
  const compatible = compatibleTargetsForToken(node, tokenType);
  const preferred =
    tokenType === 'number' || tokenType === 'dimension'
      ? compatible.find(
          (target) => target.kind === 'transform' && target.field === 'width',
        )
      : tokenType === 'opacity'
        ? compatible.find((target) => target.kind === 'appearance')
        : tokenType === 'spacing'
          ? compatible.find(
              (target) => target.kind === 'layout' && target.field === 'gap',
            )
          : tokenType === 'borderRadius'
            ? compatible.find(
                (target) =>
                  target.kind === 'cornerRadius' && target.field === 'all',
              )
            : undefined;
  const first = preferred ?? compatible[0];
  return first ? [first] : [];
}

/**
 * Targets that count as "dimension" (length-typed) on a node, in canonical
 * order. Used by both `dimension` (directly) and `number` (which appends
 * `transform.rotation`). Co-located with `compatibleTargetsForToken` so
 * the umbrella categories share a single source of truth.
 */
function collectAvailableTargets(node: BaseNode): BindingTarget[] {
  const targets: BindingTarget[] = [];

  const fills = node.components.fills?.fills;
  fills?.forEach((fill, itemIndex) => {
    const fillKey = fill.referenceId ?? generateId();
    if (fill.paint.type === 'solid') {
      targets.push({ kind: 'fill', fillKey, field: 'paint', itemIndex });
    }
    targets.push({ kind: 'fill', fillKey, field: 'opacity', itemIndex });
  });

  const strokes = node.components.strokes?.strokes;
  strokes?.forEach((stroke, itemIndex) => {
    const strokeKey = stroke.referenceId ?? generateId();
    if (stroke.paint.type === 'solid') {
      targets.push({ kind: 'stroke', strokeKey, field: 'paint', itemIndex });
    }
    targets.push({ kind: 'stroke', strokeKey, field: 'opacity', itemIndex });
  });

  const effects = node.components.effects?.effects;
  effects?.forEach((effect, itemIndex) => {
    const effectKey = effect.referenceId ?? generateId();
    if (effect.type === 'dropShadow' || effect.type === 'innerShadow') {
      targets.push(
        { kind: 'effect', effectKey, field: 'color', itemIndex },
        { kind: 'effect', effectKey, field: 'radius', itemIndex },
        { kind: 'effect', effectKey, field: 'spread', itemIndex },
        { kind: 'effect', effectKey, field: 'offsetX', itemIndex },
        { kind: 'effect', effectKey, field: 'offsetY', itemIndex },
      );
      return;
    }
    targets.push({ kind: 'effect', effectKey, field: 'radius', itemIndex });
  });

  targets.push(
    { kind: 'appearance', field: 'opacity' },
    { kind: 'appearance-visibility' },
  );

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

  if (node.components.layoutChild) {
    targets.push(
      { kind: 'transform', field: 'minWidth' },
      { kind: 'transform', field: 'maxWidth' },
      { kind: 'transform', field: 'minHeight' },
      { kind: 'transform', field: 'maxHeight' },
    );
  }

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

  // Position.
  targets.push(
    { kind: 'transform', field: 'x' },
    { kind: 'transform', field: 'y' },
    { kind: 'transform', field: 'rotation' },
  );

  if (hasComponent(node, 'text')) {
    for (const field of Object.keys(TEXT_FIELD_FOR_TOKEN_TYPE)) {
      const textField = TEXT_FIELD_FOR_TOKEN_TYPE[field as TokenType];
      if (textField) targets.push({ kind: 'text', field: textField });
    }
    targets.push({ kind: 'text', field: 'content' });
  }

  return targets;
}

/**
 * All binding targets on a node compatible with the given token type,
 * in canonical order — the first element is the heuristic best-match target.
 *
 * Callers (e.g. right-click "Apply as..." submenu) walk the list when the
 * user wants to pick an explicit target instead of the default. The
 * left-click default itself is computed by `defaultTargetsForToken`.
 */
export function compatibleTargetsForToken(
  node: BaseNode,
  tokenType: TokenType,
): BindingTarget[] {
  return collectAvailableTargets(node).filter((target) =>
    canBindToken(
      { name: '', type: tokenType, value: {} as never },
      target,
    ),
  );
}
