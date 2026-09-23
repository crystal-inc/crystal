import type { BaseNode } from '@repo/engine/nodes';
import { IDENTITY_AFFINE, nodeWorldAffine } from '@repo/engine/geometry';
import { planEditIntents } from '@repo/engine/operations';
import {
  asPureReference,
  bindingTargetKey,
  parseSource,
  preparePropertySource,
  type BindingTarget,
} from '@repo/engine/tokens';
import { getNodeAwareResolutionSnapshot } from '@repo/workspace';
import {
  continuationNode,
  type CanvasSuggestion,
  type CanvasContinuation,
} from './continuation';
import {
  CONTINUATION_PROPERTIES,
  PROPERTY_LABELS,
  continuationIntent,
  readContinuationProperty,
  type ContinuationProperty,
} from './properties';
import {
  STYLE_RECIPES,
  styleValueKey,
  type StyleRecipe,
} from './styleProperties';
import {
  actionReferenceAvailable,
  actionRevision,
  type ActionHead,
  type ActionOption,
  type ActionSpaceInput,
  type OptionSupport,
} from './actionSpaceTypes';

function bindingTarget(property: ContinuationProperty): BindingTarget | null {
  switch (property) {
    case 'x':
    case 'y':
    case 'width':
    case 'height':
      return { kind: 'transform', field: property };
    case 'opacity':
      return { kind: 'appearance', field: 'opacity' };
    case 'cornerRadius':
      return { kind: 'cornerRadius', field: 'all' };
    case 'cornerSmoothing':
      return null;
  }
}
function sourceFor(node: BaseNode, property: ContinuationProperty) {
  const target = bindingTarget(property);
  return target
    ? node.components.valueSources?.sources[bindingTargetKey(target)]?.source
    : undefined;
}
function legalValue(property: ContinuationProperty, value: number) {
  if (!Number.isFinite(value) || Math.abs(value) > 1_000_000) return false;
  if (property === 'width' || property === 'height') return value > 0;
  if (property === 'opacity' || property === 'cornerSmoothing')
    return value >= 0 && value <= 1;
  return property !== 'cornerRadius' || value >= 0;
}
function hasStyleBinding(node: BaseNode, recipe: StyleRecipe) {
  return Object.keys(node.components.valueSources?.sources ?? {}).some((key) =>
    recipe.bindingPrefixes.some((prefix) => key.startsWith(prefix)),
  );
}
function currentTarget(
  input: ActionSpaceInput,
  id: string,
  authoredTransfer = false,
) {
  const graph = input.page.sceneGraph;
  const node = graph.getNode(id);
  if (
    !authoredTransfer &&
    !input.selectedIds.includes(id) &&
    !graph
      .getAncestors(id)
      .some((ancestor) => input.selectedIds.includes(ancestor.id))
  )
    return null;
  const target = node && continuationNode(graph, node);
  return node && target ? { node, target } : null;
}

function compileStyle(
  input: ActionSpaceInput,
  targetId: string,
  referenceId: string,
  recipe: StyleRecipe,
  id: string,
  authoredTransfer = false,
): CanvasSuggestion | null {
  const current = currentTarget(input, targetId, authoredTransfer);
  const source = input.page.sceneGraph.getNode(referenceId);
  if (
    !current ||
    !source ||
    !actionReferenceAvailable(input, source) ||
    input.protectedProperties.has(`${targetId}:${recipe.key}`) ||
    hasStyleBinding(current.node, recipe) ||
    hasStyleBinding(source, recipe)
  )
    return null;
  const before = styleValueKey(recipe.read(current.node));
  const after = styleValueKey(recipe.read(source));
  if (
    recipe.read(current.node) == null ||
    recipe.read(source) == null ||
    before === after ||
    after.length > 16_000 ||
    input.dismissed.has(`${targetId}:${recipe.key}:${after}`)
  )
    return null;
  const prepared = recipe.prepare(current.node, source);
  if (
    !prepared?.intents.length ||
    !planEditIntents(
      {
        pageId: input.page.id,
        graph: input.page.sceneGraph,
        components: input.doc.componentIndex,
      },
      prepared.intents,
    ).ok
  )
    return null;
  const label = `Match ${recipe.label} on “${current.node.name.slice(0, 80)}”`;
  const explanation = `Use ${recipe.label} from “${source.name.slice(0, 80)}”`;
  return {
    kind: 'style',
    id,
    pageId: input.page.id,
    revision: actionRevision(input),
    targetIds: [targetId],
    targets: [current.target],
    evidenceIds: [referenceId],
    property: recipe.key,
    before,
    after,
    label,
    explanation,
    description: `${label}. ${explanation}.`,
    context: '',
    selectionMode: 'contextual',
    intents: prepared.intents,
    preview: prepared.preview,
  };
}

export function compileScalarAction(
  input: ActionSpaceInput,
  targetId: string,
  property: ContinuationProperty,
  referenceId: string | null,
  preset: number | 'circular' | null,
  id: string,
  authoredTransfer = false,
): CanvasContinuation | null {
  const current = currentTarget(input, targetId, authoredTransfer);
  if (
    !current ||
    !current.target.eligible.includes(property) ||
    input.protectedProperties.has(`${targetId}:${property}`)
  )
    return null;
  const source = referenceId
    ? input.page.sceneGraph.getNode(referenceId)
    : null;
  if (referenceId && (!source || !actionReferenceAvailable(input, source)))
    return null;
  let after = source
    ? readContinuationProperty(source, property)
    : preset === 'circular'
      ? Math.min(
          current.node.components.transform.width,
          current.node.components.transform.height,
        ) / 2
      : preset;
  if (after === null) return null;
  let intents = [continuationIntent(targetId, property, after)];
  const authoredSource = source ? sourceFor(source, property) : undefined;
  if (
    authoredSource &&
    parseSource(authoredSource, 'number').kind !== 'literal'
  ) {
    const targetBinding = bindingTarget(property);
    if (!asPureReference(authoredSource) || !targetBinding) return null;
    const sceneTarget = { kind: 'node', nodeId: targetId } as const;
    const snapshot = getNodeAwareResolutionSnapshot(
      input.doc,
      input.page.id,
      sceneTarget,
    );
    const prepared = preparePropertySource({
      sceneTarget,
      bindingTarget: targetBinding,
      authoredSource,
      tokenSnapshot: {
        values: new Map(
          [...snapshot.flatContext].map(([path, token]) => [path, token.value]),
        ),
        enabledPaths: snapshot.enabledPaths,
      },
      environment: { baseFontSize: input.doc.tokenStore.getBaseFontSize() },
      currentNode: current.node,
    });
    if (!prepared.ok || typeof prepared.value.resolvedValue !== 'number')
      return null;
    after = prepared.value.resolvedValue;
    intents = [...prepared.value.intents];
  }
  const before = current.target.values[property];
  if (
    before === null ||
    !legalValue(property, after) ||
    before === after ||
    input.dismissed.has(`${targetId}:${property}:${after}`)
  )
    return null;
  if (
    !planEditIntents(
      {
        pageId: input.page.id,
        graph: input.page.sceneGraph,
        components: input.doc.componentIndex,
      },
      intents,
    ).ok
  )
    return null;
  const parentWorld = current.node.parentId
    ? nodeWorldAffine(input.page.sceneGraph, current.node.parentId)
    : IDENTITY_AFFINE;
  const delta = after - before;
  const previewWorld =
    property === 'x' || property === 'y'
      ? {
          ...current.target.world,
          tx:
            current.target.world.tx +
            delta * (property === 'x' ? parentWorld.a : parentWorld.c),
          ty:
            current.target.world.ty +
            delta * (property === 'x' ? parentWorld.b : parentWorld.d),
        }
      : current.target.world;
  const label = `Set ${PROPERTY_LABELS[property]} to ${after}`;
  const explanation = source
    ? `Use “${source.name.slice(0, 80)}”${authoredSource ? ` · ${authoredSource}` : ''}`
    : `Use ${preset === 'circular' ? 'circular corners' : 'preset'}`;
  return {
    id,
    pageId: input.page.id,
    revision: actionRevision(input),
    targetIds: [targetId],
    targets: [current.target],
    evidenceIds: referenceId ? [referenceId] : [],
    property,
    before,
    after,
    label,
    explanation,
    description: `${label}. ${explanation}.`,
    context: '',
    selectionMode: 'contextual',
    intents,
    previewWorld,
  };
}

const RELATION_OWNED: readonly ContinuationProperty[] = ['x', 'y'];

/** One pass over every readable node: how many already carry each outcome. */
function supportIndex(
  available: readonly BaseNode[],
  target: BaseNode,
  keyOf: (node: BaseNode) => string | null,
): Map<string, OptionSupport> {
  const index = new Map<string, { siblings: number; others: number }>();
  for (const node of available) {
    if (node.id === target.id) continue;
    const key = keyOf(node);
    if (key === null) continue;
    const entry = index.get(key) ?? { siblings: 0, others: 0 };
    if (node.parentId === target.parentId) entry.siblings++;
    else entry.others++;
    index.set(key, entry);
  }
  return index;
}

export function updateActionHeads(
  input: ActionSpaceInput,
  targetId: string,
  references: readonly BaseNode[],
  available: readonly BaseNode[],
): ActionHead[] {
  const current = currentTarget(input, targetId);
  if (!current) return [];
  const heads: ActionHead[] = [];
  for (const recipe of STYLE_RECIPES) {
    if (
      recipe.read(current.node) == null ||
      hasStyleBinding(current.node, recipe) ||
      input.protectedProperties.has(`${targetId}:${recipe.key}`)
    )
      continue;
    const before = styleValueKey(recipe.read(current.node));
    const styleSupport = supportIndex(available, current.node, (node) => {
      const value = recipe.read(node);
      return value == null || hasStyleBinding(node, recipe)
        ? null
        : `${recipe.key}:${styleValueKey(value)}`;
    });
    const options: ActionOption[] = [];
    for (const [index, source] of references.entries()) {
      const value = recipe.read(source);
      if (
        source.id === targetId ||
        value == null ||
        hasStyleBinding(source, recipe)
      )
        continue;
      const after = styleValueKey(value);
      if (
        after === before ||
        after.length > 16_000 ||
        input.dismissed.has(`${targetId}:${recipe.key}:${after}`)
      )
        continue;
      options.push({
        id: `r${index}`,
        description: `Use ${recipe.label} from ${source.name.slice(0, 80)} [${source.id.slice(0, 100)}]: ${after.slice(0, 240)}`,
        outcomeKey: `${recipe.key}:${after}`,
        evidenceIds: [source.id],
        support: styleSupport.get(`${recipe.key}:${after}`),
        compile: (id) => compileStyle(input, targetId, source.id, recipe, id),
      });
    }
    if (options.length)
      heads.push({ targetId, operation: recipe.key, options });
  }
  for (const property of CONTINUATION_PROPERTIES) {
    if (RELATION_OWNED.includes(property)) continue;
    if (
      !current.target.eligible.includes(property) ||
      input.protectedProperties.has(`${targetId}:${property}`)
    )
      continue;
    const scalarSupport = supportIndex(available, current.node, (node) => {
      const value = readContinuationProperty(node, property);
      return value === null
        ? null
        : `${property}:${sourceFor(node, property) ?? value}`;
    });
    const options: ActionOption[] = [];
    for (const [index, source] of references.entries()) {
      const value = readContinuationProperty(source, property);
      const authoredSource = sourceFor(source, property);
      if (
        source.id === targetId ||
        value === null ||
        !legalValue(property, value) ||
        (authoredSource &&
          parseSource(authoredSource, 'number').kind !== 'literal' &&
          !asPureReference(authoredSource)) ||
        (!authoredSource && value === current.target.values[property])
      )
        continue;
      options.push({
        id: `r${index}`,
        description: `Use ${PROPERTY_LABELS[property]} from ${source.name.slice(0, 80)} [${source.id.slice(0, 100)}]: ${authoredSource ?? value}${property === 'x' || property === 'y' ? ' (parent-local coordinate, not world alignment)' : ''}`,
        outcomeKey: `${property}:${authoredSource ?? value}`,
        evidenceIds: [source.id],
        support: scalarSupport.get(`${property}:${authoredSource ?? value}`),
        compile: (id) =>
          compileScalarAction(input, targetId, property, source.id, null, id),
      });
    }
    if (property === 'cornerRadius') {
      for (const preset of [0, 2, 4, 8, 12, 16, 24, 32, 'circular'] as const) {
        if (preset === current.target.values[property]) continue;
        options.push({
          id: `p${preset}`,
          description: `Use ${preset === 'circular' ? 'circular corners' : `${preset}px corner radius preset`}`,
          outcomeKey: `${property}:${
            preset === 'circular'
              ? Math.min(
                  current.node.components.transform.width,
                  current.node.components.transform.height,
                ) / 2
              : preset
          }`,
          evidenceIds: [],
          compile: (id) =>
            compileScalarAction(input, targetId, property, null, preset, id),
        });
      }
    }
    if (options.length) heads.push({ targetId, operation: property, options });
  }
  return heads;
}

/** One head per demonstrated property; Jev chooses the recipient, not a local
 * matching heuristic. This is the only operation allowed outside selection scope. */
export function authoredTransferHeads(
  input: ActionSpaceInput,
  sourceId: string,
  references: readonly BaseNode[],
): ActionHead[] {
  if (!input.selectedIds.includes(sourceId)) return [];
  const latest = [...input.history]
    .reverse()
    .find((action) => action.kind === 'edited' && action.nodeId === sourceId);
  const source = input.page.sceneGraph.getNode(sourceId);
  if (!latest || !source || !actionReferenceAvailable(input, source)) return [];
  const heads: ActionHead[] = [];
  for (const recipe of STYLE_RECIPES) {
    if (
      !latest.changes[recipe.key] ||
      recipe.read(source) == null ||
      hasStyleBinding(source, recipe)
    )
      continue;
    const after = styleValueKey(recipe.read(source));
    const options: ActionOption[] = [];
    for (const [index, target] of references.entries()) {
      if (
        target.id === sourceId ||
        !currentTarget(input, target.id, true) ||
        input.protectedProperties.has(`${target.id}:${recipe.key}`) ||
        recipe.read(target) == null ||
        hasStyleBinding(target, recipe) ||
        styleValueKey(recipe.read(target)) === after ||
        input.dismissed.has(`${target.id}:${recipe.key}:${after}`)
      )
        continue;
      options.push({
        id: `t${index}`,
        description: `Apply latest authored ${recipe.label} from ${source.name.slice(0, 60)} to ${target.name.slice(0, 80)} [${target.id.slice(0, 100)}]: ${after.slice(0, 180)}`,
        outcomeKey: `${target.id}:${recipe.key}:${after}`,
        evidenceIds: [sourceId],
        compile: (id) =>
          compileStyle(input, target.id, sourceId, recipe, id, true),
      });
    }
    if (options.length)
      heads.push({
        targetId: sourceId,
        operation: `propagate:${recipe.key}`,
        options,
      });
  }
  for (const property of CONTINUATION_PROPERTIES) {
    const changed =
      property === 'cornerRadius'
        ? (latest.changes.radius ?? latest.changes.radiusSource)
        : latest.changes[property];
    if (!changed) continue;
    const value = readContinuationProperty(source, property);
    const authoredSource = sourceFor(source, property);
    if (
      value === null ||
      !legalValue(property, value) ||
      (authoredSource &&
        parseSource(authoredSource, 'number').kind !== 'literal' &&
        !asPureReference(authoredSource))
    )
      continue;
    const options: ActionOption[] = [];
    for (const [index, target] of references.entries()) {
      const current = currentTarget(input, target.id, true);
      if (
        target.id === sourceId ||
        !current?.target.eligible.includes(property) ||
        input.protectedProperties.has(`${target.id}:${property}`) ||
        current.target.values[property] === value ||
        input.dismissed.has(`${target.id}:${property}:${value}`)
      )
        continue;
      options.push({
        id: `t${index}`,
        description: `Apply latest authored ${PROPERTY_LABELS[property]} from ${source.name.slice(0, 60)} to ${target.name.slice(0, 80)} [${target.id.slice(0, 100)}]: ${authoredSource ?? value}${property === 'x' || property === 'y' ? ' (parent-local coordinate)' : ''}`,
        outcomeKey: `${target.id}:${property}:${authoredSource ?? value}`,
        evidenceIds: [sourceId],
        compile: (id) =>
          compileScalarAction(
            input,
            target.id,
            property,
            sourceId,
            null,
            id,
            true,
          ),
      });
    }
    if (options.length)
      heads.push({
        targetId: sourceId,
        operation: `propagate:${property}`,
        options,
      });
  }
  return heads;
}
