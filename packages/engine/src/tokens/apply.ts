import { generateId } from '@repo/shared';
import type { TokenType } from './types';
import type { BaseNode } from '../nodes/types';
import {
  FLEX_ITEM_BOUND_BINDING_TARGETS,
  FLEX_LAYOUT_LENGTH_BINDING_TARGETS,
  bindingTargetKey,
  type BindingTarget,
} from './binding/targets';
import { TYPOGRAPHY_FIELDS } from './binding/textFields';
import { hasComponent } from '../nodes/guards';
import { canBindToken } from './binding/scoping';
import {
  propertyTargetForBindingTarget,
  type TokenPropertyTarget,
} from './propertyContracts';

/**
 * What one left click means for one Token type: the Properties it may land
 * on, in the order it prefers them, and how far a single click spreads.
 */
interface DefaultApplyPolicy {
  readonly properties: readonly TokenPropertyTarget[];
  /**
   * `'one'`: the first preferred Property the layer actually has.
   * `'all'`, every target of every listed Property, because the type names a
   * whole set rather than one slot: a size is both axes, a stroke width is the
   * width of every stroke.
   */
  readonly spread: 'one' | 'all';
}

/**
 * Where a left click puts each Token type: the table a designer would argue
 * with, written down instead of emerging from the order in which
 * `collectAvailableTargets` happens to push things.
 *
 * Exhaustive over `TokenType` on purpose: a new type cannot compile until
 * someone has answered "and where does a click put THIS one?".
 *
 * A type names more than one Property only where those Properties are the
 * same idea wearing different clothes. A colour is paint, and a layer's paint
 * is its fill, then its stroke, then a shadow's colour: each is still "the
 * colour of this layer". `spacing` names only `layout.gap`, because the rest
 * of its `appliesTo` (positions, shadow geometry) are different ideas that
 * merely happen to be measured in the same units.
 *
 * The three composite types name the Property they own for the record only.
 * The composite apply path claims them before this one is consulted, and
 * `collectAvailableTargets` never emits a composite target, so they resolve
 * to nothing here either way.
 */
const DEFAULT_APPLY: Readonly<Record<TokenType, DefaultApplyPolicy>> = {
  color: {
    properties: ['fill.paint', 'stroke.paint', 'effect.color'],
    spread: 'one',
  },
  number: { properties: ['geometry.width'], spread: 'one' },
  dimension: { properties: ['geometry.width'], spread: 'one' },
  opacity: { properties: ['appearance.opacity'], spread: 'one' },
  sizing: {
    properties: ['geometry.width', 'geometry.height'],
    spread: 'all',
  },
  spacing: { properties: ['layout.gap'], spread: 'one' },
  borderRadius: { properties: ['cornerRadius.all'], spread: 'one' },
  strokeWidth: { properties: ['stroke.width'], spread: 'all' },
  fontSize: { properties: ['text.fontSize'], spread: 'one' },
  lineHeight: { properties: ['text.lineHeight'], spread: 'one' },
  letterSpacing: { properties: ['text.letterSpacing'], spread: 'one' },
  fontFamily: { properties: ['text.fontFamily'], spread: 'one' },
  fontWeight: { properties: ['text.fontWeight'], spread: 'one' },
  textCase: { properties: ['text.textCase'], spread: 'one' },
  textDecoration: { properties: ['text.textDecoration'], spread: 'one' },
  boolean: { properties: ['appearance.visible'], spread: 'one' },
  typography: { properties: ['text.typography'], spread: 'one' },
  effect: { properties: ['effect.all'], spread: 'one' },
  stroke: { properties: ['border.all'], spread: 'one' },
};

/**
 * The targets a click-without-explicit-target applies to. **The single source
 * of truth for left-click defaults.**
 *
 * The rule, in one sentence: a click writes the first Property its Token type
 * names as a default and the layer actually has, and when the layer has none
 * of them it writes NOTHING.
 *
 * What that replaces is a blanket "otherwise take the first compatible
 * target" fallback. It read as a safety net and was really a coin toss on the
 * order of a list nobody wrote for this purpose: `spacing` on a layer with no
 * auto-layout has no gap to set, so the click fell through to whatever came
 * first in its `appliesTo`; the layer's X on a plain shape, the shadow's blur
 * on a shadowed one. Both write a Property the user did not ask for, and one
 * of them visibly slides the shape sideways. A click that cannot honour its
 * type's default declines instead; right-click still offers every compatible
 * target, so nothing becomes unreachable: the user is only asked which one.
 *
 * Right-click "Apply as …" bypasses this and passes an explicit `target` to
 * `applyToken`. Callers wanting the canonical scalar default can read
 * `defaultTargetsForToken(...)[0]`.
 */
export function defaultTargetsForToken(
  node: BaseNode,
  tokenType: TokenType,
): BindingTarget[] {
  const { properties, spread } = DEFAULT_APPLY[tokenType];
  const compatible = compatibleTargetsForToken(node, tokenType);
  const isProperty =
    (property: TokenPropertyTarget) =>
    (target: BindingTarget): boolean =>
      propertyTargetForBindingTarget(target) === property;

  if (spread === 'all') {
    // Preference order doubles as write order, so `sizing` still emits width
    // before height however the node's targets happen to be collected.
    return properties.flatMap((property) =>
      compatible.filter(isProperty(property)),
    );
  }
  for (const property of properties) {
    const target = compatible.find(isProperty(property));
    if (target) return [target];
  }
  return [];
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

  // Spacing: auto-layout padding + gap when the frame has layout.
  if (hasComponent(node, 'children') && node.components.children.flexLayout) {
    targets.push(...FLEX_LAYOUT_LENGTH_BINDING_TARGETS);
  }

  // Sizing.
  targets.push(
    { kind: 'transform', field: 'width' },
    { kind: 'transform', field: 'height' },
  );

  if (node.components.layoutChild) {
    targets.push(...FLEX_ITEM_BOUND_BINDING_TARGETS);
  }

  // Border radius: all + 4 corners when the node supports cornerRadius.
  if (node.components.cornerRadius) {
    targets.push(
      { kind: 'cornerRadius', field: 'all' },
      { kind: 'cornerRadius', field: 'topLeft' },
      { kind: 'cornerRadius', field: 'topRight' },
      { kind: 'cornerRadius', field: 'bottomRight' },
      { kind: 'cornerRadius', field: 'bottomLeft' },
    );
  }

  // Stroke width: one entry per stroke. `itemIndex` pins each target to its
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
    for (const { field } of TYPOGRAPHY_FIELDS) {
      targets.push({ kind: 'text', field });
    }
    targets.push({ kind: 'text', field: 'content' });
  }

  return targets;
}

/**
 * All binding targets on a node compatible with the given token type,
 * in canonical order: the first element is the heuristic best-match target.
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
    canBindToken({ name: '', type: tokenType, value: {} as never }, target),
  );
}

/**
 * What `chosen`, a target picked on `chosenOn`, means on `node`: the item it
 * names, where the layer has that very item (a copy keeps the ids); otherwise
 * the same Property of the item in the same place. The place counts only the
 * items that take the Token, as the menu that offers them numbers them.
 * Undefined when the layer has none, so a choice made for a whole selection
 * leaves that layer alone.
 */
export function matchingTargetForToken(
  node: BaseNode,
  tokenType: TokenType,
  chosen: BindingTarget,
  chosenOn: BaseNode,
): BindingTarget | undefined {
  const property = propertyTargetForBindingTarget(chosen);
  const alikeOn = (layer: BaseNode) =>
    compatibleTargetsForToken(layer, tokenType).filter(
      (target) => propertyTargetForBindingTarget(target) === property,
    );
  const alike = alikeOn(node);
  const key = bindingTargetKey(chosen);
  return (
    alike.find((target) => bindingTargetKey(target) === key) ??
    alike[
      alikeOn(chosenOn).findIndex(
        (target) => itemIndexOf(target) === itemIndexOf(chosen),
      )
    ]
  );
}

function itemIndexOf(target: BindingTarget): number | undefined {
  return 'itemIndex' in target ? target.itemIndex : undefined;
}
