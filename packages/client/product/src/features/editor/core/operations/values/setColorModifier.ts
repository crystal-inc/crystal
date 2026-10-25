import {
  resolveSceneTarget,
  textRangeReferenceForTarget,
  type SceneTarget,
} from '@repo/engine/scene';
import {
  setPropertySource,
  type WorkspaceDoc,
  type WorkspaceMutationContext,
} from '@repo/workspace';
import { findScenePage } from '../../engine/scenePage';
import type { WorkspaceSceneContext } from '../../workspace/workspaceSceneContext';
/**
 * Add / edit / remove a structured color modifier on a color — token-bound
 * OR plain. Plus `setColorBase` to rewrite a modified color's base hex while
 * keeping the modifier.
 *
 * A color `valueSources` entry is `{ source, subField?, modifier? }`. The
 * resolved paint the swatch shows is produced by `resolveAndWriteSource(...,
 * modifier)` (the engine applies `applyColorModifier`). The base/resolved split
 * is the subtle part:
 *
 *  - **Bound color:** `source` is a pure reference (`{brand}`). The modifier
 *    rides on the entry; the base is the resolved token color.
 *  - **Plain color:** no entry today — the hex lives directly on the fill paint.
 *    To add a modifier we CREATE an entry `{ source: '<currentHex>', modifier }`
 *    (the hex as a literal color source). The literal resolves via
 *    `resolveTokenSource` (color literal → base RGBA), then `applyColorModifier`.
 *
 * Capabilities (each one labeled `runWorkspaceAction(doc, 'Edit color modifier', …)`):
 *
 *  1. Add/edit modifier, entry EXISTS (bound or already-has-entry) — keep
 *     `source`, set `modifier`, resolve.
 *  2. Add modifier, NO entry (plain color) — `baseSource` given → create
 *     `{ source: baseSource, modifier }`, resolve.
 *  3. Remove modifier — pure-reference source (bound) → keep the entry
 *     `{ source }`; literal source (plain) → DROP the entry entirely (the
 *     resolved component paint is already the base hex).
 *
 * `setColorBase` (separate op) covers the picker's onChange while a modifier
 * exists: rewrite the entry's `source` to a new hex, keep the modifier, resolve.
 *
 * Mirrors `setValueSource.ts` / `apply.ts` wiring — `requireGraph()` for the
 * scene, `getCurrentDoc()` for the atomic boundary + flat context + base font
 * size (read BEFORE entering the pure `_op`).
 */

import {
  asPureReference,
  readTextFillSource,
  bindingTargetKey,
  clearValueSourceEntries,
  writeValueSourceEntries,
  resolveAndWriteSource,
  type BindingTarget,
  type ColorModifier,
  type Token,
} from '@repo/engine/tokens';
import type { OperationResult } from '@repo/workspace/operations';
import { requireGraph } from '../../stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { getBindingForTarget } from '@/features/editor/core/values/sources/valueSources';

export interface SetColorModifierInput {
  nodeId: string;
  target: BindingTarget;
  /** Exact instance layer when this control addresses a virtual text node. */
  sceneTarget?: SceneTarget;
  /** The structured modifier to write, or `null` to remove it. */
  modifier: ColorModifier | null;
  /**
   * The current resolved color as a literal source string (e.g. `#d9d9d9ff`)
   * for a PLAIN color that has no value-source entry yet. When adding a modifier
   * to such a color we create `{ source: baseSource, modifier }`. Ignored when an
   * entry already exists (bound or already-modified).
   */
  baseSource?: string;
}

export interface SetColorBaseInput {
  nodeId: string;
  target: BindingTarget;
  /** Exact instance layer when this control addresses a virtual text node. */
  sceneTarget?: SceneTarget;
  /** New base color as a literal source string (e.g. `#d9d9d9ff`). */
  source: string;
}

interface ResolveEnv {
  context: ReadonlyMap<string, Token>;
  baseFontSize: number;
}

/**
 * Internal logic for `setColorModifier` — pure work, no atomic boundary. Use
 * `setColorModifier` (without underscore) from external callers.
 */
function _setColorModifier(
  input: SetColorModifierInput,
  env: ResolveEnv,
  scene?: WorkspaceSceneContext,
): OperationResult {
  const { nodeId, target, modifier, baseSource } = input;
  const graph = scene?.graph ?? requireGraph();
  const node = graph.getNode(nodeId);
  if (!node) {
    return {
      ok: false,
      error: { code: 'no-node', message: `No node "${nodeId}"` },
    };
  }

  const sources = node.components.valueSources?.sources ?? {};
  const entry = getBindingForTarget(sources, target);

  // No entry yet — a PLAIN color. Adding a modifier creates an entry from the
  // current hex (baseSource). Removing on a plain color is a no-op (nothing to
  // remove). Editing a plain color with no baseSource has nothing to attach to.
  if (!entry || !entry.source) {
    if (modifier === null) return { ok: true };
    if (!baseSource) {
      return {
        ok: false,
        error: {
          code: 'no-base',
          message: 'No bound color or base source at this target',
        },
      };
    }
    writeValueSourceEntries(graph, nodeId, [
      { target, source: baseSource, modifier },
    ]);
    resolveAndWriteSource(
      graph,
      nodeId,
      target,
      baseSource,
      env.context,
      env.baseFontSize,
      modifier,
    );
    return { ok: true };
  }

  // An entry exists — bound (pure reference) or already-modified plain (literal).
  if (modifier === null) {
    // Bound: keep the binding entry (just drop the modifier key). Plain literal:
    // drop the entry entirely — restoring a plain fill paint at the base hex.
    if (asPureReference(entry.source) === null) {
      // Resolve the bare base source FIRST, while the entry (and the fill item's
      // `referenceId`) still exist — `writeResolvedValue` locates the collection
      // item by that `referenceId`. Clearing the entry strips the orphan
      // `referenceId`, so a resolve AFTER the clear would fail its lookup and
      // leave the darkened paint in place.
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
      clearValueSourceEntries(graph, nodeId, [bindingTargetKey(target)]);
      return { ok: true };
    }

    // Bound — keep the source, drop the modifier. `writeValueSourceEntries` with
    // `modifier: undefined` omits the field, so re-build the entry explicitly.
    const next = { ...sources };
    next[bindingTargetKey(target)] = {
      source: entry.source,
      ...(entry.subField !== undefined && { subField: entry.subField }),
    };
    graph.updateComponent(nodeId, 'valueSources', { sources: next });
    resolveAndWriteSource(
      graph,
      nodeId,
      target,
      entry.source,
      env.context,
      env.baseFontSize,
      undefined,
      // Pass `entry.subField` through so a composite color sub-binding (a single
      // color part of a typography/border composite) resolves against that part,
      // not the whole composite. Unreachable today (the modifier UI only mounts
      // on fill/stroke paint bindings, which have no subField), but cheap to keep
      // correct for a future composite-color path.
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
 * Internal logic for `setColorBase` — pure work, no atomic boundary.
 */
function _setColorBase(
  input: SetColorBaseInput,
  env: ResolveEnv,
  scene?: WorkspaceSceneContext,
): OperationResult {
  const { nodeId, target, source } = input;
  const graph = scene?.graph ?? requireGraph();
  const node = graph.getNode(nodeId);
  if (!node) {
    return {
      ok: false,
      error: { code: 'no-node', message: `No node "${nodeId}"` },
    };
  }

  const sources = node.components.valueSources?.sources ?? {};
  const entry = getBindingForTarget(sources, target);
  if (!entry || !entry.source) {
    // No entry → no modifier in play; the caller should write the paint directly.
    return {
      ok: false,
      error: { code: 'no-entry', message: 'No color entry at this target' },
    };
  }

  // Rewrite the entry's source to the new base, keeping the modifier, then
  // resolve `modifier(newBase)` into the component paint.
  writeValueSourceEntries(graph, nodeId, [
    { target, source, subField: entry.subField, modifier: entry.modifier },
  ]);
  resolveAndWriteSource(
    graph,
    nodeId,
    target,
    source,
    env.context,
    env.baseFontSize,
    entry.modifier,
    entry.subField,
  );
  return { ok: true };
}

/** Text controls read effective range ownership and commit through the Property planner. */
function textFillContext(
  input: SetColorBaseInput | SetColorModifierInput,
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  scene?: WorkspaceSceneContext,
) {
  if (input.target.kind !== 'fill') return undefined;
  const graph = scene?.graph ?? requireGraph();
  const pageId = scene?.page.id ?? findScenePage(doc, graph)?.id;
  if (pageId === undefined) return undefined;
  const sceneTarget = input.sceneTarget ?? {
    kind: 'node' as const,
    nodeId: input.nodeId,
  };
  const resolved = resolveSceneTarget({
    pageId,
    graph: mutation.scene(pageId),
    components: doc.componentIndex,
    target: sceneTarget,
  });
  if (resolved?.node.components.text === undefined) return undefined;
  return {
    pageId,
    sceneTarget,
    entry: readTextFillSource(
      resolved.node,
      input.target,
      textRangeReferenceForTarget(resolved),
    ),
  };
}

function setTextColorSource(
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  context: NonNullable<ReturnType<typeof textFillContext>>,
  target: BindingTarget,
  source: string,
  modifier: ColorModifier | undefined,
  removeLiteralSource = false,
): OperationResult {
  const prepared = setPropertySource(doc, mutation, {
    pageId: context.pageId,
    sceneTarget: context.sceneTarget,
    bindingTarget: target,
    authoredSource: source,
    textFillScope: true,
    ...(modifier === undefined ? {} : { modifier }),
  });
  if (!prepared.ok && prepared.error.code !== 'no-op')
    return {
      ok: false,
      error: { code: prepared.error.code, message: prepared.error.message },
    };
  if (removeLiteralSource) {
    const cleared = setPropertySource(doc, mutation, {
      pageId: context.pageId,
      sceneTarget: context.sceneTarget,
      bindingTarget: prepared.ok ? prepared.value.bindingTarget : target,
      authoredSource: null,
    });
    if (!cleared.ok && cleared.error.code !== 'no-op')
      throw new Error(cleared.error.message);
  }
  return { ok: true };
}

function readEnv(scene?: WorkspaceSceneContext): ResolveEnv | null {
  const doc = scene?.doc ?? getCurrentDoc();
  if (!doc) return null;
  return {
    context: doc.tokenStore.getFlatContext(),
    baseFontSize: doc.tokenStore.getBaseFontSize(),
  };
}

/**
 * Canonical `setColorModifier` — edit / add / remove the structured modifier on
 * a bound OR plain color, then re-resolve the component paint. One labeled undo
 * step.
 */
export async function setColorModifier(
  input: SetColorModifierInput,
  scene?: WorkspaceSceneContext,
): Promise<OperationResult> {
  const doc = scene?.doc ?? getCurrentDoc();
  const env = readEnv(scene);
  if (!doc || !env) {
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  }
  return runWorkspaceAction(
    doc,
    'Edit color modifier',
    (mutation): OperationResult => {
      const context = textFillContext(input, doc, mutation, scene);
      if (context === undefined) return _setColorModifier(input, env, scene);
      const source = context.entry?.source ?? input.baseSource;
      if (input.modifier === null && context.entry === undefined)
        return { ok: true };
      if (!source)
        return {
          ok: false,
          error: {
            code: 'no-base',
            message: 'No bound color or base source at this target',
          },
        };
      return setTextColorSource(
        doc,
        mutation,
        context,
        input.target,
        source,
        input.modifier ?? undefined,
        input.modifier === null && asPureReference(source) === null,
      );
    },
    scene?.captureSelection,
  );
}

/**
 * Canonical `setColorBase` — rewrite a modified color's base hex while keeping
 * its modifier, then re-resolve. One labeled undo step. Used by the color
 * picker's onChange when a modifier is present (editing the base, not the
 * resolved color).
 */
export async function setColorBase(
  input: SetColorBaseInput,
  scene?: WorkspaceSceneContext,
): Promise<OperationResult> {
  const doc = scene?.doc ?? getCurrentDoc();
  const env = readEnv(scene);
  if (!doc || !env) {
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  }
  return runWorkspaceAction(
    doc,
    'Edit color modifier',
    (mutation): OperationResult => {
      const context = textFillContext(input, doc, mutation, scene);
      if (context === undefined) return _setColorBase(input, env, scene);
      if (context.entry === undefined)
        return {
          ok: false,
          error: { code: 'no-entry', message: 'No color entry at this target' },
        };
      return setTextColorSource(
        doc,
        mutation,
        context,
        input.target,
        input.source,
        context.entry.modifier,
      );
    },
    scene?.captureSelection,
  );
}
