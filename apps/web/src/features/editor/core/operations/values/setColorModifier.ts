/**
 * Add / edit / remove a structured color modifier on a variable-bound color.
 *
 * A color `valueSources` entry is `{ source: '{brand}', modifier? }`. The
 * resolved paint the swatch shows is produced by `resolveAndWriteSource(...,
 * modifier)` (the engine applies `applyColorModifier`). This op edits the
 * STRUCTURED modifier on the bound entry and re-resolves so the component's
 * paint reflects it:
 *
 *  - `modifier` set — re-write the entry keeping its current `source`, stamp
 *    the new modifier, then resolve + write the modified paint.
 *  - `modifier: null` — drop the modifier from the entry (keep the source),
 *    then resolve + write the un-modified base paint.
 *
 * Guard: only valid when an entry with a non-empty `source` already exists at
 * the target — i.e. a bound color. Free-typed color-expression strings are out
 * of scope (the engine's color-expression evaluator is a stub); the modifier is
 * always edited structurally.
 *
 * Mirrors `setValueSource.ts` / `apply.ts` wiring — `requireGraph()` for the
 * scene, `getCurrentDoc()` for the atomic boundary + flat context + base font
 * size (read BEFORE entering the pure `_op`).
 */

import {
  bindingTargetKey,
  writeValueSourceEntries,
  resolveAndWriteSource,
  type BindingTarget,
  type ColorModifier,
  type Variable,
} from '@repo/engine/variables';
import type { OperationResult } from '@repo/workspace/operations';
import { requireGraph } from '../../stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { getBindingForTarget } from '@/features/editor/core/values/sources/valueSources';

export interface SetColorModifierInput {
  nodeId: string;
  target: BindingTarget;
  /** The structured modifier to write, or `null` to remove it. */
  modifier: ColorModifier | null;
}

interface ResolveEnv {
  context: ReadonlyMap<string, Variable>;
  baseFontSize: number;
}

/**
 * Internal logic for `setColorModifier` — pure work, no atomic boundary. Use
 * `setColorModifier` (without underscore) from external callers.
 */
function _setColorModifier(input: SetColorModifierInput, env: ResolveEnv): OperationResult {
  const { nodeId, target, modifier } = input;
  const graph = requireGraph();
  const node = graph.getNode(nodeId);
  if (!node) {
    return { ok: false, error: { code: 'no-node', message: `No node "${nodeId}"` } };
  }

  const sources = node.components.valueSources?.sources ?? {};
  const entry = getBindingForTarget(sources, target);
  if (!entry || !entry.source) {
    // Only meaningful on a bound color — nothing to attach the modifier to.
    return {
      ok: false,
      error: { code: 'no-binding', message: 'No bound color at this target' },
    };
  }

  // Re-write the entry: keep its source, set (or drop) the modifier. Passing
  // `modifier: undefined` to writeValueSourceEntries omits the field, so the
  // existing one would survive — so we re-build the entry explicitly (without a
  // `modifier` key) when clearing.
  if (modifier === null) {
    const next = { ...sources };
    next[bindingTargetKey(target)] = {
      source: entry.source,
      ...(entry.subField !== undefined && { subField: entry.subField }),
    };
    graph.updateComponent(nodeId, 'valueSources', { sources: next });
    // Pass `entry.subField` through so a composite color sub-binding (a single
    // color part of a typography/border composite) resolves against that part,
    // not the whole composite. Unreachable today (the modifier UI only mounts on
    // fill/stroke paint bindings, which have no subField), but cheap to keep
    // correct for a future composite-color path.
    resolveAndWriteSource(
      graph,
      nodeId,
      target,
      entry.source,
      env.context,
      env.baseFontSize,
      undefined,
      entry.subField,
    );
    return { ok: true };
  }

  writeValueSourceEntries(graph, nodeId, [
    { target, source: entry.source, subField: entry.subField, modifier },
  ]);
  resolveAndWriteSource(
    graph,
    nodeId,
    target,
    entry.source,
    env.context,
    env.baseFontSize,
    modifier,
    // See note above — keep the subField pass-through symmetric with the clear path.
    entry.subField,
  );
  return { ok: true };
}

/**
 * Canonical `setColorModifier` — edit / add / remove the structured modifier on
 * a variable-bound color, then re-resolve the component paint. One labeled undo
 * step.
 */
export async function setColorModifier(input: SetColorModifierInput): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  const env: ResolveEnv = {
    context: doc.variableStore.getFlatContext(),
    baseFontSize: doc.variableStore.getBaseFontSize(),
  };
  return doc.atomic('Edit color modifier', () => _setColorModifier(input, env));
}
