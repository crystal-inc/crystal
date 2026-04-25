/**
 * Public API for applying / removing variable bindings on nodes.
 *
 * One entry per direction:
 *
 *  - `applyVariable(nodeId, variable, opts?)` — bind + write resolved value.
 *    Auto-routes:
 *      • atomic types → single binding via `defaultTargetForVariable`, or
 *        the explicit `opts.target` (used by the picker UX where the user
 *        already chose a specific fill/stroke/etc.)
 *      • composite types (typography, border, boxShadow, composition) →
 *        fanout to per-sub-field bindings via `planCompositeBindings`,
 *        with each sub-value written into the matching slot
 *      • `gradient` → single binding (resolves to a Paint, goes through the
 *        atomic fill/stroke-paint path)
 *      • `transition` → no plan, returns `false`
 *  - `removeVariable(nodeId, variable, opts?)` — inverse. Composite finds
 *    every existing sub-binding of this variable on the node and clears
 *    them; atomic clears the default-target binding (or `opts.target`).
 *  - `clearBindingAt(nodeId, target)` — drop the binding at this exact
 *    target without needing to know which variable was bound. Used by the
 *    auto-detach-on-edit hook (the user just typed a new value, kill any
 *    binding that was driving this property).
 *  - `isVariableApplied` / `canApplyVariable` — predicates for toggle UX.
 *
 * Wraps the `bindings.ts` primitives, the engine's `writeResolvedValue`,
 * and the `composite/` plan helpers.
 */

import { requireGraph } from '../../stores/scene';
import { getCurrentDoc } from '../../engine/currentDoc';
import { hasComponent } from '@repo/engine/nodes';
import type { BaseNode } from '@repo/engine/nodes';
import {
  bindingTargetKey,
  defaultTargetForVariable,
  isCompositeType,
  writeResolvedValue,
  type BindingTarget,
  type ResolvedValue,
  type VariableType,
} from '@repo/engine/variables';
import {
  writeBindingEntry,
  writeBindingEntries,
  clearBindingEntry,
  clearBindingEntries,
} from './bindings';
import { planCompositeBindings, type CompositeBindingLeg } from './composite';

export interface ApplyOptions {
  /**
   * Override the default target for atomic variable types. Ignored for
   * composite types, which fan out to fixed sub-field targets. Use to
   * surface an "Apply as..." submenu where the user picks a specific
   * fill/stroke/etc. on a node with several.
   */
  target?: BindingTarget;
}

interface VariableRef {
  name: string;
  type: VariableType;
}

/** True for composite types we fan out via `planCompositeBindings`. */
function isFanoutComposite(type: VariableType): boolean {
  return isCompositeType(type) && type !== 'gradient';
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * Plan the composite fanout for a variable. Resolves the variable value
 * for composition (whose plan depends on which keys the value carries);
 * other composites ignore the value.
 */
function planForVariable(node: BaseNode, variable: VariableRef): CompositeBindingLeg[] {
  if (!isFanoutComposite(variable.type)) return [];
  const value =
    variable.type === 'composition'
      ? asRecord(getCurrentDoc()?.variableStore?.resolve(variable.name))
      : undefined;
  return planCompositeBindings(node, variable.type, value);
}

/**
 * Find every existing sub-binding on `node` that points at `variablePath`.
 * Returns the binding-key strings — feed them straight to `clearBindingEntry`.
 *
 * Uniform for all composite types: typography/border/boxShadow/composition
 * legs all carry `subField` on the binding entry, so the discriminator is
 * "matching `variablePath` AND has `subField`". Survives node-shape changes
 * after the original apply (e.g. user removed a stroke after binding a
 * border token — the orphan binding still cleans up here).
 */
function findCompositeSubBindingKeys(node: BaseNode, variablePath: string): string[] {
  if (!hasComponent(node, 'variableBindings')) return [];
  const keys: string[] = [];
  for (const [key, binding] of Object.entries(node.components.variableBindings.bindings)) {
    if (binding.variablePath === variablePath && binding.subField !== undefined) {
      keys.push(key);
    }
  }
  return keys;
}

/**
 * Bind + write the variable. Returns `true` when something was actually
 * bound, `false` when no compatible target exists on this node.
 */
export function applyVariable(
  nodeId: string,
  variable: VariableRef,
  options?: ApplyOptions,
): boolean {
  const graph = requireGraph();
  const node = graph.getNode(nodeId);
  if (!node) return false;

  if (isFanoutComposite(variable.type)) {
    const plan = planForVariable(node, variable);
    if (plan.length === 0) return false;

    const compositeRecord = asRecord(getCurrentDoc()?.variableStore?.resolve(variable.name));

    // ─── Write all binding entries in ONE updateComponent ────────────────
    // Sequential single-entry writes inside one transaction would each
    // read the same stale `existing` snapshot from the shadow and the
    // last write would clobber every prior one. Batch via writeBindingEntries.
    writeBindingEntries(
      graph,
      nodeId,
      plan.map((leg) => ({ target: leg.target, variablePath: variable.name, subField: leg.subField })),
    );

    // ─── Write resolved sub-values ───────────────────────────────────────
    // For boxShadow, `offsetX` and `offsetY` writes both touch the same
    // `effect.offset` field. Sequential `writeResolvedValue` calls would
    // hit the same shadow-staleness trap (each axis would clobber the
    // other). Group offset writes per `effectKey` and emit one combined
    // updateCollectionItem per effect.
    const offsetGroups = new Map<string, { x?: number; y?: number }>();
    const otherLegs: typeof plan = [];
    for (const leg of plan) {
      const subValue = compositeRecord?.[leg.subField];
      if (subValue === undefined) continue;
      if (
        leg.target.kind === 'effect' &&
        (leg.target.field === 'offsetX' || leg.target.field === 'offsetY') &&
        typeof subValue === 'number'
      ) {
        const group = offsetGroups.get(leg.target.effectKey) ?? {};
        if (leg.target.field === 'offsetX') group.x = subValue;
        else group.y = subValue;
        offsetGroups.set(leg.target.effectKey, group);
      } else {
        otherLegs.push(leg);
      }
    }

    for (const [effectKey, axes] of offsetGroups) {
      const idx = graph.findCollectionItemIndex(nodeId, 'effects', effectKey);
      if (idx < 0) continue;
      const cur = node.components.effects?.effects[idx]?.offset ?? { x: 0, y: 0 };
      graph.updateCollectionItem(nodeId, 'effects', idx, {
        offset: { x: axes.x ?? cur.x, y: axes.y ?? cur.y },
      });
    }

    for (const leg of otherLegs) {
      const subValue = compositeRecord?.[leg.subField];
      if (subValue !== undefined) {
        writeResolvedValue(graph, nodeId, leg.target, subValue as ResolvedValue);
      }
    }
    return true;
  }

  // Atomic (incl. gradient).
  const target = options?.target ?? defaultTargetForVariable(node, variable.type);
  if (!target) return false;

  writeBindingEntry(graph, nodeId, target, variable.name);
  const resolved = getCurrentDoc()?.variableStore?.resolve(variable.name);
  if (resolved !== undefined) writeResolvedValue(graph, nodeId, target, resolved);
  return true;
}

/**
 * Inverse of `applyVariable`. For composite, clears every existing
 * sub-binding of this variable on the node — works without knowing the
 * current composition shape. For atomic, removes the default-target
 * binding (or `options.target` if provided).
 */
export function removeVariable(
  nodeId: string,
  variable: VariableRef,
  options?: ApplyOptions,
): boolean {
  const graph = requireGraph();
  const node = graph.getNode(nodeId);
  if (!node) return false;

  if (isFanoutComposite(variable.type)) {
    const keys = findCompositeSubBindingKeys(node, variable.name);
    if (keys.length === 0) return false;
    clearBindingEntries(graph, nodeId, keys);
    return true;
  }

  const target = options?.target ?? defaultTargetForVariable(node, variable.type);
  if (!target) return false;
  clearBindingEntry(graph, nodeId, bindingTargetKey(target));
  return true;
}

/**
 * Drop the binding at this target without needing variable info. Used by
 * the auto-detach-on-edit flow where the user typed a new value and we
 * kill whatever binding was driving the property.
 */
export function clearBindingAt(nodeId: string, target: BindingTarget): void {
  const graph = requireGraph();
  clearBindingEntry(graph, nodeId, bindingTargetKey(target));
}

/**
 * Predicate: does this node have a target shape that can carry this
 * variable? For composite, the plan must be non-empty (e.g. typography
 * needs a text node, border needs a stroke, composition needs at least
 * one mapped key). For atomic, a default target (or explicit override)
 * must exist.
 *
 * Returns `false` for nodes where `applyVariable` would also return
 * `false`. Used by toggle UX to filter the selection before computing
 * "all already bound".
 */
export function canApplyVariable(
  nodeId: string,
  variable: VariableRef,
  options?: ApplyOptions,
): boolean {
  const graph = requireGraph();
  const node = graph.getNode(nodeId);
  if (!node) return false;

  if (isFanoutComposite(variable.type)) {
    return planForVariable(node, variable).length > 0;
  }

  const target = options?.target ?? defaultTargetForVariable(node, variable.type);
  return target !== undefined;
}

/**
 * Predicate used by toggle UX: would `removeVariable` undo a complete
 * prior `applyVariable`? For composite, every leg the current plan
 * produces must already be bound to this variable. For atomic, the
 * default target (or explicit one) must be bound to this variable.
 *
 * Returns `false` when the node can't carry the variable at all (no plan
 * legs / no default target) — caller should pre-filter via
 * `canApplyVariable` and treat `false` here as "skipped" rather than
 * "already bound".
 */
export function isVariableApplied(
  nodeId: string,
  variable: VariableRef,
  options?: ApplyOptions,
): boolean {
  const graph = requireGraph();
  const node = graph.getNode(nodeId);
  if (!node || !hasComponent(node, 'variableBindings')) return false;

  const bindings = node.components.variableBindings.bindings;

  if (isFanoutComposite(variable.type)) {
    const plan = planForVariable(node, variable);
    if (plan.length === 0) return false;
    return plan.every(
      (leg) => bindings[bindingTargetKey(leg.target)]?.variablePath === variable.name,
    );
  }

  const target = options?.target ?? defaultTargetForVariable(node, variable.type);
  if (!target) return false;
  return bindings[bindingTargetKey(target)]?.variablePath === variable.name;
}
