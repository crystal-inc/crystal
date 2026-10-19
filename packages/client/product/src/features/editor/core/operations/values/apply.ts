/**
 * Public API for applying / removing token bindings on nodes.
 *
 * One entry per direction:
 *
 *  - `applyToken(nodeId, token, opts?)` — bind + write resolved value.
 *    Auto-routes:
 *      • atomic types → fan-out to `defaultTargetsForToken` (sizing →
 *        width AND height, borderWidth → every stroke, everything else
 *        a single target), or the explicit `opts.target` (used by the
 *        right-click "Apply as …" menu where the user picked one slot)
 *      • composite types are intentionally rejected here and routed by the
 *        Product hook/public operation through Workspace `setPropertySource`
 *  - `removeToken(nodeId, token, opts?)` — inverse. Composite finds
 *    every existing sub-binding of this token on the node and clears
 *    them; atomic clears the default-target binding (or `opts.target`).
 *  - `clearBindingAt(nodeId, target)` — drop the binding at this exact
 *    target without needing to know which token was bound. Used by the
 *    auto-detach-on-edit hook (the user just typed a new value, kill any
 *    binding that was driving this property).
 *  - `isTokenApplied` / `canApplyToken` — predicates for toggle UX.
 *
 * Wraps the engine's `valueSources` primitives (`writeValueSourceEntries` /
 * `clearValueSourceEntries`), the engine's `resolveAndWriteSource`, and the
 * `composite/` plan helpers.
 */

import type { SceneGraph } from '@repo/engine/scene';
import { requireGraph } from '../../stores/scene';
import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import {
  bindingTargetKey,
  defaultTargetsForToken,
  asPureReference,
  resolveAndWriteSource,
  writeValueSourceEntries,
  clearValueSourceEntry,
  clearValueSourceEntries,
  type BindingTarget,
  type TokenStore,
  type TokenType,
  compositePropertySourceTargetForToken,
  nodeAcceptsCompositePropertySource,
} from '@repo/engine/tokens';
import { materializeInheritedTargetCollection } from './instanceCollectionOverride';

export interface ApplyOptions {
  /**
   * Override the default target for atomic token types. Ignored for
   * composite types, which fan out to fixed sub-field targets. Use to
   * surface an "Apply as..." submenu where the user picks a specific
   * fill/stroke/etc. on a node with several.
   */
  target?: BindingTarget;
}
interface ApplyContext {
  /** Resolves the bound token's value at apply time. Required so the
   *  initial `transform.width` (etc.) write fires the moment the binding
   *  lands — without it the binding entry exists but the property keeps
   *  its pre-binding value. */
  tokenStore: TokenStore;
  graph?: SceneGraph;
}

interface TokenRef {
  name: string;
  type: TokenType;
}

/**
 * Find every existing sub-binding on `node` that points at `tokenPath`.
 * Returns the value-source key strings — feed them straight to
 * `clearValueSourceEntry`.
 *
 * Uniform for all composite types: typography/border/boxShadow legs all
 * carry `subField` on the value-source entry, so the discriminator is "the
 * source is a pure reference to `tokenPath` AND has `subField`". Survives
 * node-shape changes after the original apply (e.g. user removed a stroke
 * after binding a border token — the orphan entry still cleans up here).
 */
function findCompositeSubBindingKeys(
  node: BaseNode,
  tokenPath: string,
): string[] {
  if (!hasComponent(node, 'valueSources')) return [];
  const keys: string[] = [];
  for (const [key, entry] of Object.entries(
    node.components.valueSources.sources,
  )) {
    if (
      asPureReference(entry.source) === tokenPath &&
      entry.subField !== undefined
    ) {
      keys.push(key);
    }
  }
  return keys;
}

/**
 * Bind + write the token. Returns `true` when something was actually
 * bound, `false` when no compatible target exists on this node.
 */
export function applyToken(
  nodeId: string,
  token: TokenRef,
  ctx: ApplyContext,
  options?: ApplyOptions,
): boolean {
  const graph = ctx.graph ?? requireGraph();
  const node = graph.getNode(nodeId);
  if (!node) return false;

  // A binding to a token is the entry whose source is the pure braced
  // reference to the token's path.
  const source = `{${token.name}}`;
  const context = ctx.tokenStore.getFlatContext();
  const baseFontSize = ctx.tokenStore.getBaseFontSize();

  if (compositePropertySourceTargetForToken(token.type) !== null) return false;

  // Atomic. Without an explicit `target` the apply fans out to every
  // default target (e.g. `sizing` → width AND height; `borderWidth` → every
  // stroke). With an explicit target we honour the right-click "Apply as …"
  // selection and bind that single slot.
  const targets = options?.target
    ? [options.target]
    : defaultTargetsForToken(node, token.type);
  if (targets.length === 0) return false;

  // An inheriting instance owns no collection, so there is no fill / stroke /
  // effect item for the binding to land on: the entry would be written and the
  // value silently dropped, leaving a token pill on a row that never changes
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
 * Inverse of `applyToken`. For composite, clears every existing
 * sub-binding of this token on the node. For atomic, removes the
 * default-target binding (or `options.target` if provided).
 */
export function removeToken(
  nodeId: string,
  token: TokenRef,
  options?: ApplyOptions,
): boolean {
  const graph = requireGraph();
  const node = graph.getNode(nodeId);
  if (!node) return false;

  if (compositePropertySourceTargetForToken(token.type) !== null) {
    const keys = findCompositeSubBindingKeys(node, token.name);
    if (keys.length === 0) return false;
    clearValueSourceEntries(graph, nodeId, keys);
    return true;
  }

  // Multi-default atomic types (sizing → W+H, borderWidth → every stroke)
  // need every default target's entry cleared in one batch — clearing
  // only the first would leave the token applied to the rest.
  const targets = options?.target
    ? [options.target]
    : defaultTargetsForToken(node, token.type);
  if (targets.length === 0) return false;
  clearValueSourceEntries(graph, nodeId, targets.map(bindingTargetKey));
  return true;
}

/**
 * Drop the value-source entry at this target without needing token info.
 * Used by the auto-detach-on-edit flow where the user typed a new value and
 * we kill whatever binding was driving the property.
 */
export function clearBindingAt(
  nodeId: string,
  target: BindingTarget,
  graph: SceneGraph = requireGraph(),
): void {
  clearValueSourceEntry(graph, nodeId, bindingTargetKey(target));
}

/**
 * Predicate: does this node have a target shape that can carry this
 * token? For composite, the plan must be non-empty (e.g. typography
 * needs a text node, border needs a stroke). For atomic, a default
 * target (or explicit override) must exist.
 *
 * Returns `false` for nodes where `applyToken` would also return
 * `false`. Used by toggle UX to filter the selection before computing
 * "all already bound".
 */
export function canApplyToken(
  nodeId: string,
  token: TokenRef,
  options?: ApplyOptions,
): boolean {
  const graph = requireGraph();
  const node = graph.getNode(nodeId);
  if (!node) return false;

  const compositeTarget = compositePropertySourceTargetForToken(token.type);
  if (compositeTarget !== null) {
    return nodeAcceptsCompositePropertySource(node, compositeTarget);
  }

  if (options?.target) return true;
  return defaultTargetsForToken(node, token.type).length > 0;
}

/**
 * Predicate used by toggle UX: would `removeToken` undo a complete
 * prior `applyToken`? For composite, every leg the current plan
 * produces must already be bound to this token. For atomic, the
 * default target (or explicit one) must be bound to this token.
 *
 * Returns `false` when the node can't carry the token at all (no plan
 * legs / no default target) — caller should pre-filter via
 * `canApplyToken` and treat `false` here as "skipped" rather than
 * "already bound".
 */
export function isTokenApplied(
  nodeId: string,
  token: TokenRef,
  options?: ApplyOptions,
): boolean {
  const graph = requireGraph();
  const node = graph.getNode(nodeId);
  if (!node || !hasComponent(node, 'valueSources')) return false;

  const sources = node.components.valueSources.sources;
  const boundTo = (key: string): boolean => {
    const entry = sources[key];
    return entry !== undefined && asPureReference(entry.source) === token.name;
  };

  if (compositePropertySourceTargetForToken(token.type) !== null) {
    return findCompositeSubBindingKeys(node, token.name).length > 0;
  }

  // Multi-default atomic: ALL fan-out targets must be bound for the toggle
  // to consider the token "applied" (otherwise click again should bind
  // the missing slot, not unbind the present one).
  const targets = options?.target
    ? [options.target]
    : defaultTargetsForToken(node, token.type);
  if (targets.length === 0) return false;
  return targets.every((target) => boundTo(bindingTargetKey(target)));
}
