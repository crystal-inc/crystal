/**
 * Public API for applying / removing variable bindings on nodes.
 *
 * One entry per direction:
 *
 *  - `applyVariable(nodeId, variable, opts?)` — bind + write resolved value.
 *    Auto-routes:
 *      • atomic types → fan-out to `defaultTargetsForVariable` (sizing →
 *        width AND height, borderWidth → every stroke, everything else
 *        a single target), or the explicit `opts.target` (used by the
 *        right-click "Apply as …" menu where the user picked one slot)
 *      • composite types (typography, border, boxShadow) → fanout to
 *        per-sub-field bindings via `planCompositeBindings`, with each
 *        sub-value written into the matching slot
 *  - `removeVariable(nodeId, variable, opts?)` — inverse. Composite finds
 *    every existing sub-binding of this variable on the node and clears
 *    them; atomic clears the default-target binding (or `opts.target`).
 *  - `clearBindingAt(nodeId, target)` — drop the binding at this exact
 *    target without needing to know which variable was bound. Used by the
 *    auto-detach-on-edit hook (the user just typed a new value, kill any
 *    binding that was driving this property).
 *  - `isVariableApplied` / `canApplyVariable` — predicates for toggle UX.
 *
 * Wraps the engine's `valueSources` primitives (`writeValueSourceEntries` /
 * `clearValueSourceEntries`), the engine's `resolveAndWriteSource`, and the
 * `composite/` plan helpers.
 */

import { requireGraph } from '../../stores/scene';
import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import {
  bindingTargetKey,
  defaultTargetsForVariable,
  isCompositeType,
  asPureReference,
  resolveAndWriteSource,
  writeValueSourceEntries,
  clearValueSourceEntry,
  clearValueSourceEntries,
  type BindingTarget,
  type VariableStore,
  type VariableType,
} from '@repo/engine/variables';
import { planCompositeBindings, type CompositeBindingLeg } from './composite';
import { materializeInheritedTargetCollection } from './instanceCollectionOverride';

export interface ApplyOptions {
  /**
   * Override the default target for atomic variable types. Ignored for
   * composite types, which fan out to fixed sub-field targets. Use to
   * surface an "Apply as..." submenu where the user picks a specific
   * fill/stroke/etc. on a node with several.
   */
  target?: BindingTarget;
}
interface ApplyContext {
  /** Resolves the bound variable's value at apply time. Required so the
   *  initial `transform.width` (etc.) write fires the moment the binding
   *  lands — without it the binding entry exists but the property keeps
   *  its pre-binding value. */
  variableStore: VariableStore;
}

interface VariableRef {
  name: string;
  type: VariableType;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Plan the composite fanout for a variable. */
function planForVariable(node: BaseNode, variable: VariableRef): CompositeBindingLeg[] {
  if (!isCompositeType(variable.type)) return [];
  return planCompositeBindings(node, variable.type);
}

/**
 * Find every existing sub-binding on `node` that points at `variablePath`.
 * Returns the value-source key strings — feed them straight to
 * `clearValueSourceEntry`.
 *
 * Uniform for all composite types: typography/border/boxShadow legs all
 * carry `subField` on the value-source entry, so the discriminator is "the
 * source is a pure reference to `variablePath` AND has `subField`". Survives
 * node-shape changes after the original apply (e.g. user removed a stroke
 * after binding a border token — the orphan entry still cleans up here).
 */
function findCompositeSubBindingKeys(node: BaseNode, variablePath: string): string[] {
  if (!hasComponent(node, 'valueSources')) return [];
  const keys: string[] = [];
  for (const [key, entry] of Object.entries(node.components.valueSources.sources)) {
    if (asPureReference(entry.source) === variablePath && entry.subField !== undefined) {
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
  ctx: ApplyContext,
  options?: ApplyOptions,
): boolean {
  const graph = requireGraph();
  const node = graph.getNode(nodeId);
  if (!node) return false;

  // A binding to a variable is the entry whose source is the pure braced
  // reference to the variable's path.
  const source = `{${variable.name}}`;
  const context = ctx.variableStore.getFlatContext();
  const baseFontSize = ctx.variableStore.getBaseFontSize();

  if (isCompositeType(variable.type)) {
    const plan = planForVariable(node, variable);
    if (plan.length === 0) return false;

    // ─── Write all value-source entries in ONE updateComponent ───────────
    // Sequential single-entry writes inside one transaction would each
    // read the same stale `existing` snapshot from the shadow and the
    // last write would clobber every prior one. Batch via
    // writeValueSourceEntries. Each leg becomes a `{ source, subField }`
    // entry — the composite token reference plus the field that picks the
    // matching sub-value out of it at resolve time.
    writeValueSourceEntries(
      graph,
      nodeId,
      plan.map((leg) => ({ target: leg.target, source, subField: leg.subField })),
    );

    // ─── Write resolved sub-values ───────────────────────────────────────
    // For boxShadow, `offsetX` and `offsetY` writes both touch the same
    // `effect.offset` field. Two `resolveAndWriteSource` calls in the same
    // transaction would each read the same stale `effect.offset` from the
    // shadow and the last axis would clobber the other. Group the offset
    // axes per `effectKey` and emit one combined updateCollectionItem per
    // effect; resolve everything else directly through the engine.
    const compositeResolution = ctx.variableStore.resolve(variable.name);
    const compositeRecord =
      compositeResolution.kind === 'Resolved' ? asRecord(compositeResolution.value) : null;
    const offsetGroups = new Map<string, { x?: number; y?: number }>();
    for (const leg of plan) {
      if (
        leg.target.kind === 'effect' &&
        (leg.target.field === 'offsetX' || leg.target.field === 'offsetY')
      ) {
        const subValue = compositeRecord?.[leg.subField];
        if (typeof subValue !== 'number') continue;
        const group = offsetGroups.get(leg.target.effectKey) ?? {};
        if (leg.target.field === 'offsetX') group.x = subValue;
        else group.y = subValue;
        offsetGroups.set(leg.target.effectKey, group);
      } else {
        resolveAndWriteSource(
          graph,
          nodeId,
          leg.target,
          source,
          context,
          baseFontSize,
          undefined,
          leg.subField,
        );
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
    return true;
  }

  // Atomic. Without an explicit `target` the apply fans out to every
  // default target (e.g. `sizing` → width AND height; `borderWidth` → every
  // stroke). With an explicit target we honour the right-click "Apply as …"
  // selection and bind that single slot.
  const targets = options?.target ? [options.target] : defaultTargetsForVariable(node, variable.type);
  if (targets.length === 0) return false;

  // An inheriting instance owns no collection, so there is no fill / stroke /
  // effect item for the binding to land on: the entry would be written and the
  // value silently dropped, leaving a variable pill on a row that never changes
  // colour. Binding IS an edit, so unlike a no-op numeric commit this
  // materialization stays.
  for (const target of targets) {
    materializeInheritedTargetCollection(graph, nodeId, target);
  }

  writeValueSourceEntries(
    graph,
    nodeId,
    targets.map((target) => ({ target, source })),
  );

  for (const target of targets) {
    resolveAndWriteSource(graph, nodeId, target, source, context, baseFontSize);
  }
  return true;
}

/**
 * Inverse of `applyVariable`. For composite, clears every existing
 * sub-binding of this variable on the node. For atomic, removes the
 * default-target binding (or `options.target` if provided).
 */
export function removeVariable(
  nodeId: string,
  variable: VariableRef,
  options?: ApplyOptions,
): boolean {
  const graph = requireGraph();
  const node = graph.getNode(nodeId);
  if (!node) return false;

  if (isCompositeType(variable.type)) {
    const keys = findCompositeSubBindingKeys(node, variable.name);
    if (keys.length === 0) return false;
    clearValueSourceEntries(graph, nodeId, keys);
    return true;
  }

  // Multi-default atomic types (sizing → W+H, borderWidth → every stroke)
  // need every default target's entry cleared in one batch — clearing
  // only the first would leave the variable applied to the rest.
  const targets = options?.target ? [options.target] : defaultTargetsForVariable(node, variable.type);
  if (targets.length === 0) return false;
  clearValueSourceEntries(graph, nodeId, targets.map(bindingTargetKey));
  return true;
}

/**
 * Drop the value-source entry at this target without needing variable info.
 * Used by the auto-detach-on-edit flow where the user typed a new value and
 * we kill whatever binding was driving the property.
 */
export function clearBindingAt(nodeId: string, target: BindingTarget): void {
  const graph = requireGraph();
  clearValueSourceEntry(graph, nodeId, bindingTargetKey(target));
}

/**
 * Predicate: does this node have a target shape that can carry this
 * variable? For composite, the plan must be non-empty (e.g. typography
 * needs a text node, border needs a stroke). For atomic, a default
 * target (or explicit override) must exist.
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

  if (isCompositeType(variable.type)) {
    return planForVariable(node, variable).length > 0;
  }

  if (options?.target) return true;
  return defaultTargetsForVariable(node, variable.type).length > 0;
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
  if (!node || !hasComponent(node, 'valueSources')) return false;

  const sources = node.components.valueSources.sources;
  const boundTo = (key: string): boolean => {
    const entry = sources[key];
    return entry !== undefined && asPureReference(entry.source) === variable.name;
  };

  if (isCompositeType(variable.type)) {
    const plan = planForVariable(node, variable);
    if (plan.length === 0) return false;
    return plan.every((leg) => boundTo(bindingTargetKey(leg.target)));
  }

  // Multi-default atomic: ALL fan-out targets must be bound for the toggle
  // to consider the variable "applied" (otherwise click again should bind
  // the missing slot, not unbind the present one).
  const targets = options?.target ? [options.target] : defaultTargetsForVariable(node, variable.type);
  if (targets.length === 0) return false;
  return targets.every((target) => boundTo(bindingTargetKey(target)));
}
