import { resolveSceneTarget } from '@repo/engine/scene';
import type { WorkspaceSceneContext } from '../../workspace/workspaceSceneContext';
import type { SelectionSnapshot } from '../../workspace/selectionSnapshot';
/**
 * Write a "value source" from a property field commit.
 *
 * A property field accepts advanced values — plain numbers (`100`), math
 * (`25 + 3`), unit literals (`1rem`, `50%`), and token references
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
 *  - **Invalid direct Property** — retain the authored binding and its runtime
 *    diagnostic while keeping the last valid materialized field value.
 *
 * Mirrors the doc/graph/context wiring of `apply.ts` — `requireGraph()` for
 * the scene, `getCurrentDoc()` for the atomic boundary + the flat resolution
 * context + the base font size (read BEFORE entering the pure `_op`).
 */

import {
  bindingTargetKey,
  clearValueSourceEntries,
  expectedTypeForTarget,
  isPropertySourceTarget,
  parseSource,
  resolveAndWriteSource,
  resolveNumericBindingSource,
  writeValueSourceEntries,
  type BindingTarget,
  type PreparedPropertySource,
  type PropertySourceSceneTarget,
  type PropertySourceTarget,
  type ResolvedNumericBindingSource,
  type Token,
  type TokenType,
} from '@repo/engine/tokens';
import {
  discardUnchangedMaterialization,
  materializeInheritedTargetCollection,
} from './instanceCollectionOverride';
import {
  setPropertySource as setWorkspacePropertySource,
  setPropertySources as setWorkspacePropertySources,
  type WorkspaceDoc,
} from '@repo/workspace';
import type { OperationResult } from '@repo/workspace/operations';
import { requireGraph } from '../../stores/scene';
import { useActivePageStore } from '../../stores/activePage';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { resolveScenePageId } from '@/features/editor/core/engine/scenePage';
import {
  runWorkspaceAction,
  submitWorkspaceAction,
} from '@/features/editor/core/workspace/workspaceActions';
import { TOKEN_GEOMETRY_PROPAGATION } from '@/features/editor/core/tokens/tokenGeometryPropagation';

export interface SetValueSourceInput {
  nodeId: string;
  target: BindingTarget;
  text: string;
}
interface ResolveEnv {
  context: ReadonlyMap<string, Token>;
  baseFontSize: number;
}

export interface SetNumericPropertySourceInput {
  readonly doc: WorkspaceDoc;
  readonly pageId: string;
  readonly sceneTarget: PropertySourceSceneTarget;
  /** An atomic Property, or a composite style (Typography / Shadow / Stroke). */
  readonly target: PropertySourceTarget;
  readonly text: string | null;
  readonly captureSelection?: () => SelectionSnapshot;
  readonly invalidSourcePolicy?: 'retain' | 'discard';
}

/** Route every direct atomic Property or composite style through the workspace-owned edit. */
export async function setNumericPropertySource(
  input: SetNumericPropertySourceInput,
): Promise<OperationResult<PreparedPropertySource>> {
  if (!isPropertySourceTarget(input.target)) {
    return {
      ok: false,
      error: {
        code: 'unsupported-property-source',
        message: 'This Property has no executable source contract',
      },
    };
  }
  const page = input.doc.getPage(input.pageId);
  const ownerId =
    input.sceneTarget.kind === 'node'
      ? input.sceneTarget.nodeId
      : input.sceneTarget.instanceId;
  if (!page?.sceneGraph.getNode(ownerId)) {
    return {
      ok: false,
      error: {
        code: 'missing-scene-target',
        message: 'Property source target is not in the active workspace',
      },
    };
  }

  const prepared = await submitWorkspaceAction(
    input.doc,
    'Edit value',
    (mutation) => {
      if (
        input.invalidSourcePolicy === 'discard' &&
        input.text !== null &&
        input.target.kind !== 'composite'
      ) {
        // The batch writer rejects invalid sources before writing either the
        // source or its diagnostic. X/Y use it to restore the prior value.
        const result = setWorkspacePropertySources(
          input.doc,
          mutation,
          {
            pageId: input.pageId,
            sceneTarget: input.sceneTarget,
            bindingTargets: [input.target],
            authoredSource: input.text,
          },
          TOKEN_GEOMETRY_PROPAGATION,
        );
        return result.ok
          ? { ok: true as const, value: result.value[0]! }
          : result;
      }
      // A Fill control addresses its displayed text scope. Normalize that
      // scope atomically with an explicit binding; later Token refreshes keep
      // their default-vs-range ownership and never run this UI preparation.
      const textFillScope =
        input.target.kind === 'fill' &&
        resolveSceneTarget({
          pageId: input.pageId,
          graph: mutation.scene(input.pageId),
          components: input.doc.componentIndex,
          target: input.sceneTarget,
        })?.node.components.text !== undefined;
      const result = setWorkspacePropertySource(
        input.doc,
        mutation,
        {
          pageId: input.pageId,
          sceneTarget: input.sceneTarget,
          bindingTarget: input.target,
          authoredSource: input.text,
          ...(textFillScope ? { textFillScope: true } : {}),
        },
        TOKEN_GEOMETRY_PROPAGATION,
      );
      return result;
    },
    input.captureSelection,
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

/** Resolve a numeric field source against the active document without writing. */
export function resolveNumericValueSource(
  target: BindingTarget,
  text: string,
  document: WorkspaceDoc | null = getCurrentDoc(),
): ResolvedNumericBindingSource | null {
  const doc = document;
  if (!doc) return null;
  return resolveNumericBindingSource(
    target,
    text,
    doc.tokenStore.getFlatContext(),
    doc.tokenStore.getBaseFontSize(),
  );
}

/**
 * Internal logic for `setValueSource` — pure work, no atomic boundary. Use
 * `setValueSource` (without underscore) from external callers.
 */
function _setValueSource(
  input: SetValueSourceInput,
  env: ResolveEnv,
  context?: WorkspaceSceneContext,
): OperationResult {
  const { nodeId, target, text } = input;
  const graph = context?.graph ?? requireGraph();
  const type = expectedTypeForTarget(target) as TokenType;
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
    // The source parsed but couldn't resolve (e.g. a reference to a token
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
  context?: WorkspaceSceneContext,
  topLevel = false,
): Promise<OperationResult> {
  const doc = context?.doc ?? getCurrentDoc();
  if (!doc) {
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  }
  const graph = context?.graph ?? requireGraph();
  if (
    isPropertySourceTarget(input.target) &&
    ownsDirectTargetCollection(graph, input.nodeId, input.target)
  ) {
    const pageId = resolveScenePageId(
      doc,
      graph,
      useActivePageStore.getState().activePageId,
    );
    if (!pageId) {
      return {
        ok: false,
        error: {
          code: 'missing-scene-target',
          message: 'Property source target is not in the active workspace',
        },
      };
    }
    return setNumericPropertySource({
      doc,
      pageId,
      sceneTarget: { kind: 'node', nodeId: input.nodeId },
      target: input.target,
      text: input.text,
      captureSelection: context?.captureSelection,
    });
  }
  const env: ResolveEnv = {
    context: doc.tokenStore.getFlatContext(),
    baseFontSize: doc.tokenStore.getBaseFontSize(),
  };
  return (topLevel ? submitWorkspaceAction : runWorkspaceAction)(
    doc,
    'Edit value',
    () => _setValueSource(input, env, context),
    context?.captureSelection,
  );
}

/**
 * Instance-owned collection materialization remains on the established
 * inherited-appearance operation until the scene-target API can address a
 * virtual instance layer. Direct nodes (and all scalar Properties) use the
 * canonical Property contract immediately.
 */
function ownsDirectTargetCollection(
  graph: ReturnType<typeof requireGraph>,
  nodeId: string,
  target: BindingTarget,
): boolean {
  const node = graph.getNode(nodeId);
  if (!node) return true;
  if (target.kind === 'fill') return node.components.fills !== undefined;
  if (target.kind === 'stroke') return node.components.strokes !== undefined;
  if (target.kind === 'effect') return node.components.effects !== undefined;
  return true;
}
