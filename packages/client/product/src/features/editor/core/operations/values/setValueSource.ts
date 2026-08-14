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
  resolveNumericBindingSource,
  findReferences,
  type BindingTarget,
  type ResolvedNumericBindingSource,
  type Variable,
  type VariableType,
} from '@repo/engine/variables';
import {
  discardUnchangedMaterialization,
  materializeInheritedTargetCollection,
} from './instanceCollectionOverride';
import type { OperationResult } from '@repo/workspace/operations';
import { setPropertySource as setWorkspacePropertySource } from '@repo/workspace';
import type { SceneTarget } from '@repo/engine/scene';
import type { PreparedPropertySource } from '@repo/engine/tokens';
import { requireGraph } from '../../stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';

export interface SetValueSourceInput {
  nodeId: string;
  target: BindingTarget;
  text: string;
}
interface ResolveEnv {
  context: ReadonlyMap<string, Variable>;
  baseFontSize: number;
}

export interface SetSizingPropertySourceInput {
  readonly sceneTarget: SceneTarget;
  readonly target: BindingTarget;
  readonly text: string | null;
}

/** Route the Sizing Width/Height tracer through the workspace-owned edit. */
export async function setSizingPropertySource(
  input: SetSizingPropertySourceInput,
): Promise<OperationResult<PreparedPropertySource>> {
  const propertyTarget = sizingPropertyTarget(input.target);
  if (!propertyTarget) {
    return {
      ok: false,
      error: {
        code: 'unsupported-property-source',
        message: 'Only Sizing Width/Height uses this property-source edit',
      },
    };
  }
  const doc = getCurrentDoc();
  if (!doc) {
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  }
  const page = doc.getPages().find(({ sceneGraph }) => {
    const nodeId =
      input.sceneTarget.kind === 'node'
        ? input.sceneTarget.nodeId
        : input.sceneTarget.instanceId;
    return sceneGraph.getNode(nodeId) !== undefined;
  });
  if (!page) {
    return {
      ok: false,
      error: {
        code: 'missing-scene-target',
        message: 'Property source target is not in the active workspace',
      },
    };
  }

  const prepared = await runWorkspaceAction(doc, 'Edit value', (mutation) =>
    setWorkspacePropertySource(doc, mutation, {
      pageId: page.id,
      sceneTarget: input.sceneTarget,
      propertyTarget,
      authoredSource: input.text,
    }),
  );
  return prepared.ok
    ? { ok: true, data: prepared.value }
    : {
        ok: false,
        error: {
          code: prepared.error.code,
          message: prepared.error.message,
        },
      };
}

function sizingPropertyTarget(
  target: BindingTarget,
): 'geometry.width' | 'geometry.height' | null {
  if (target.kind !== 'transform') return null;
  if (target.field === 'width') return 'geometry.width';
  if (target.field === 'height') return 'geometry.height';
  return null;
}

/** Resolve a numeric field source against the active document without writing. */
export function resolveNumericValueSource(
  target: BindingTarget,
  text: string,
): ResolvedNumericBindingSource | null {
  const doc = getCurrentDoc();
  if (!doc) return null;
  return resolveNumericBindingSource(
    target,
    text,
    doc.variableStore.getFlatContext(),
    doc.variableStore.getBaseFontSize(),
  );
}

/**
 * Internal logic for `setValueSource` — pure work, no atomic boundary. Use
 * `setValueSource` (without underscore) from external callers.
 */
function _setValueSource(
  input: SetValueSourceInput,
  env: ResolveEnv,
): OperationResult {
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

  const materialized = materializeInheritedTargetCollection(
    graph,
    nodeId,
    target,
  );

  if (isTrivial) {
    clearValueSourceEntries(graph, nodeId, [bindingTargetKey(target)]);
    resolveAndWriteSource(
      graph,
      nodeId,
      target,
      text,
      env.context,
      env.baseFontSize,
    );
    // Committing the value already shown is not an edit, and an override is
    // forever: nothing in the UI distinguishes an instance that owns its
    // appearance from one still following its component, so a stray focus and
    // blur on any number field would detach it silently and permanently. The
    // appearance hooks reject the same no-op before writing; this path cannot,
    // because the collection has to exist before the item can be addressed —
    // so it undoes the materialization afterwards instead.
    //
    // A source string is a different matter: typing `1rem` is an edit even when
    // it resolves to the pixel value already displayed, so only this literal
    // path discards.
    discardUnchangedMaterialization(graph, nodeId, materialized);
    return { ok: true };
  }

  // Non-trivial: keep the source string, then resolve + write the px.
  writeValueSourceEntries(graph, nodeId, [{ target, source: text }]);
  const wrote = resolveAndWriteSource(
    graph,
    nodeId,
    target,
    text,
    env.context,
    env.baseFontSize,
  );
  if (!wrote) {
    // The source parsed but couldn't resolve (e.g. a reference to a variable
    // that doesn't exist). The op RETURNS rather than throws, so doc.atomic
    // won't roll back — clear the entry we just wrote so no orphan
    // `valueSources` record (dead `=` glyph, stale index seed) is committed.
    clearValueSourceEntries(graph, nodeId, [bindingTargetKey(target)]);
    if (materialized !== null) graph.removeComponent(nodeId, materialized.key);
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
export async function setValueSource(
  input: SetValueSourceInput,
): Promise<OperationResult> {
  if (
    sizingPropertyTarget(input.target) &&
    usesSizingPropertySource(input.text)
  ) {
    return setSizingPropertySource({
      sceneTarget: { kind: 'node', nodeId: input.nodeId },
      target: input.target,
      text: input.text,
    });
  }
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

function usesSizingPropertySource(source: string): boolean {
  const references = findReferences(source);
  if (references.length === 0) return true;
  const context = getCurrentDoc()?.variableStore.getFlatContext();
  return (
    context !== undefined &&
    references.every((path) => context.get(path)?.type === 'sizing')
  );
}
