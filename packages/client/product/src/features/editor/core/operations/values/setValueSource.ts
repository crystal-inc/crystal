/**
 * Write a "value source" from a property field commit.
 *
 * A property field accepts advanced values — plain numbers (`100`), math
 * (`25 + 3`), unit literals (`1rem`, `50%`), and variable references
 * (`{spacing.base}`). This op classifies the typed text and routes it:
 *
 *  - **Trivial plain number** (a unitless dimension literal like `100`) — no
 *    source metadata is worth keeping: the component already stores resolved
 *    px and the renderer reads that number directly. We clear any prior
 *    `valueSources` entry for the target and write the number straight into
 *    the component. No entry remains.
 *  - **Everything else** (unit literal / expression / reference) — store a
 *    `valueSources` entry holding the raw source string, then resolve it and
 *    write the resulting px into the component. The entry is what lets a later
 *    edit/scrub re-read "this field is `1rem`", not a frozen `16`.
 *  - **Invalid** — no write at all. The caller reverts the field to its prior
 *    value.
 *
 * `clearValueSource` is the scrub-collapse companion: drop the source entry
 * but leave the current numeric component value untouched (it is already the
 * resolved px).
 *
 * Mirrors the doc/graph/context wiring of `apply.ts` — `requireGraph()` for
 * the scene, `getCurrentDoc()` for the atomic boundary + the flat resolution
 * context + the base font size (read BEFORE entering the pure `_op`).
 */

import {
  parseSource,
  expectedTypeForTarget,
  bindingTargetKey,
  writeValueSourceEntries,
  clearValueSourceEntries,
  resolveAndWriteSource,
  type BindingTarget,
  type Variable,
  type VariableType,
} from '@repo/engine/variables';
import {
  materializeInstanceCollectionOverride,
  resolveInstanceCollectionItems,
  type CollectionKey,
  type SceneGraph,
} from '@repo/engine/scene';
import type { OperationResult } from '@repo/workspace/operations';
import { requireGraph } from '../../stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';

export interface SetValueSourceInput {
  nodeId: string;
  target: BindingTarget;
  text: string;
}

export interface ClearValueSourceInput {
  nodeId: string;
  target: BindingTarget;
}

interface ResolveEnv {
  context: ReadonlyMap<string, Variable>;
  baseFontSize: number;
}

function collectionKeyForTarget(target: BindingTarget): CollectionKey | null {
  switch (target.kind) {
    case 'fill':
      return 'fills';
    case 'stroke':
    case 'borderSide':
      return 'strokes';
    case 'effect':
      return 'effects';
    default:
      return null;
  }
}

/**
 * Collection fields displayed by an inheriting instance are still sourced
 * from its active variant. A direct PropertyInput commit bypasses the
 * collection hooks, so establish the same whole-collection override here
 * before the generic value-source writer addresses one item.
 */
function materializeInheritedTargetCollection(
  graph: SceneGraph,
  nodeId: string,
  target: BindingTarget,
): CollectionKey | null {
  const key = collectionKeyForTarget(target);
  if (key === null) return null;
  const node = graph.getNode(nodeId);
  if (node === undefined) return null;
  // Whether this node is an instance that still inherits `key` is stated once,
  // inside `materializeInstanceCollectionOverride`, which returns false and
  // writes nothing for every other case. Restating it here would be a second
  // copy of the rule to keep in step with the first.
  const inherited = resolveInstanceCollectionItems(graph, node, key);
  return inherited !== undefined &&
    materializeInstanceCollectionOverride(graph, nodeId, key, inherited)
    ? key
    : null;
}

/**
 * Internal logic for `setValueSource` — pure work, no atomic boundary. Use
 * `setValueSource` (without underscore) from external callers.
 */
function _setValueSource(input: SetValueSourceInput, env: ResolveEnv): OperationResult {
  const { nodeId, target, text } = input;
  const graph = requireGraph();
  const type = expectedTypeForTarget(target) as VariableType;
  const parsed = parseSource(text, type);

  if (parsed.kind === 'invalid') {
    // No write — the caller reverts the field to its prior value.
    return {
      ok: false,
      error: { code: 'invalid-value', message: `Cannot parse "${text}"` },
    };
  }

  // A trivial plain number is a unitless dimension literal (`100`). Nothing to
  // remember — drop any prior source and land the bare number.
  const isTrivial =
    parsed.kind === 'literal' &&
    parsed.value.type === 'dimension' &&
    parsed.value.unit === null;

  const materializedKey = materializeInheritedTargetCollection(
    graph,
    nodeId,
    target,
  );

  if (isTrivial) {
    clearValueSourceEntries(graph, nodeId, [bindingTargetKey(target)]);
    resolveAndWriteSource(graph, nodeId, target, text, env.context, env.baseFontSize);
    return { ok: true };
  }

  // Non-trivial: keep the source string, then resolve + write the px.
  writeValueSourceEntries(graph, nodeId, [{ target, source: text }]);
  const wrote = resolveAndWriteSource(graph, nodeId, target, text, env.context, env.baseFontSize);
  if (!wrote) {
    // The source parsed but couldn't resolve (e.g. a reference to a variable
    // that doesn't exist). The op RETURNS rather than throws, so doc.atomic
    // won't roll back — clear the entry we just wrote so no orphan
    // `valueSources` record (dead `=` glyph, stale index seed) is committed.
    clearValueSourceEntries(graph, nodeId, [bindingTargetKey(target)]);
    if (materializedKey !== null)
      graph.removeComponent(nodeId, materializedKey);
    return {
      ok: false,
      error: { code: 'unresolved-value', message: `Cannot resolve "${text}"` },
    };
  }
  return { ok: true };
}

/**
 * Canonical `setValueSource` — classify the typed text and either store a
 * plain number (no entry) or a `valueSources` entry + resolved px. One labeled
 * undo step.
 */
export async function setValueSource(input: SetValueSourceInput): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  }
  const env: ResolveEnv = {
    context: doc.variableStore.getFlatContext(),
    baseFontSize: doc.variableStore.getBaseFontSize(),
  };
  return runWorkspaceAction(doc, 'Edit value', () =>
    _setValueSource(input, env),
  );
}

/**
 * Internal logic for `clearValueSource` — pure work, no atomic boundary. Use
 * `clearValueSource` (without underscore) from external callers.
 */
function _clearValueSource(input: ClearValueSourceInput): OperationResult {
  const graph = requireGraph();
  // Leave the numeric component value as-is — it's already the resolved px.
  clearValueSourceEntries(graph, input.nodeId, [bindingTargetKey(input.target)]);
  return { ok: true };
}

/**
 * Canonical `clearValueSource` — drop the source entry at the target without
 * touching the resolved numeric value. Used by scrub-collapse (the user grabs
 * a `1rem` field and drags: collapse to the bare resolved number).
 */
export async function clearValueSource(input: ClearValueSourceInput): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  }
  return runWorkspaceAction(doc, 'Edit value', () => _clearValueSource(input));
}
