import { toPropertySourceTokenSnapshot } from '@repo/workspace';
import { cloneCanonicalJson } from '@repo/shared';
import {
  cloneNode,
  materializePropertyValueOnNode,
  createStandaloneTextFragment,
  editDetachedTextBody,
  textFragmentToPmJson,
  type BaseNode,
  type TextDocJson,
} from '@repo/engine/nodes';
import {
  collectionItemIndexByIdentity,
  nodeTextBody,
  type CollectionItem,
  type CollectionKey,
} from '@repo/engine/scene';
import type { EditIntent } from '@repo/engine/operations';
import {
  parseBindingTargetKey,
  asPureReference,
  isPropertySourceTarget,
  compositePropertySourceTargetForBinding,
  compositePropertySourceTargetForToken,
  preparePropertySource,
  resolveAndWriteSource,
  type TokenResolutionSnapshot,
  type PropertySourceTokenSnapshot,
  type ValueSourceWritePort,
  type TextField,
  TEXT_FIELD_SCHEMA,
} from '@repo/engine/tokens';

/** Resolve on detached clones only. No source graph or document writes. */
export function materializeClipboardTokens(
  source: BaseNode,
  snapshot: TokenResolutionSnapshot,
  baseFontSize: number,
): BaseNode {
  const sources = source.components.valueSources?.sources;
  const textJson = source.components.text
    ? textFragmentToPmJson(source.components.text.doc)
    : null;
  const hasTextBindings = textJson !== null && hasClipboardTextToken(textJson);
  if (!sources && !source.components.themeOverrides && !hasTextBindings)
    return source;

  let preparedSnapshot: PropertySourceTokenSnapshot | undefined;
  const tokenSnapshot = (): PropertySourceTokenSnapshot =>
    (preparedSnapshot ??= toPropertySourceTokenSnapshot(snapshot));
  let node = cloneNode(source, 'independent');
  const preparedComposites = new Set<string>();
  const resolvedTextFields = new Set<string>();
  for (const [key, value] of Object.entries(sources ?? {})) {
    const target = parseBindingTargetKey(key);
    if (!target)
      throw new Error(`Cannot transfer unresolved Property source '${key}'`);
    const pureRef = asPureReference(value.source);
    const referencedType =
      pureRef === null ? undefined : snapshot.flatContext.get(pureRef)?.type;
    const compositeTarget =
      referencedType === undefined
        ? value.subField === undefined
          ? null
          : compositePropertySourceTargetForBinding(target)
        : compositePropertySourceTargetForToken(referencedType);
    const canonicalTarget =
      value.subField !== undefined && compositeTarget !== null
        ? compositeTarget
        : isPropertySourceTarget(target) && value.subField === undefined
          ? target
          : null;
    if (canonicalTarget !== null) {
      if (value.subField !== undefined) {
        const compositeKey = JSON.stringify([
          value.source,
          compositeTarget?.property,
        ]);
        if (preparedComposites.has(compositeKey)) continue;
        preparedComposites.add(compositeKey);
      }
      const result = preparePropertySource({
        sceneTarget: { kind: 'node', nodeId: node.id },
        bindingTarget: canonicalTarget,
        authoredSource: value.source,
        tokenSnapshot: tokenSnapshot(),
        environment: { baseFontSize },
        currentNode: node,
        ...(value.modifier === undefined ? {} : { modifier: value.modifier }),
      });
      if (!result.ok)
        throw new Error(
          `Cannot transfer Property source '${key}': ${result.error.code}`,
        );
      for (const intent of result.value.intents) {
        node = materializeIntent(node, intent);
        if (
          intent.kind === 'set-property' &&
          intent.property.kind === 'text-field'
        )
          resolvedTextFields.add(intent.property.field);
      }
    } else if (
      (pureRef !== null && !snapshot.enabledPaths.has(pureRef)) ||
      !resolveAndWriteSource(
        detachedValueWriter(node),
        node.id,
        target,
        value.source,
        snapshot.flatContext,
        baseFontSize,
        value.modifier,
        value.subField,
      )
    ) {
      throw new Error(`Cannot transfer unresolved Property source '${key}'`);
    }
    if (target.kind === 'text') resolvedTextFields.add(target.field);
  }
  if (node.components.text) {
    const json = textFragmentToPmJson(node.components.text.doc);
    materializeTextMarks(
      json,
      node,
      snapshot,
      baseFontSize,
      resolvedTextFields,
      tokenSnapshot,
    );
    node.components.text.doc = createStandaloneTextFragment(json);
  }
  delete node.components.valueSources;
  delete node.components.themeOverrides;
  return node;
}

/** Apply canonical materialized edits to the private clone; bindings are cleared later. */
function materializeIntent(node: BaseNode, intent: EditIntent): BaseNode {
  switch (intent.kind) {
    case 'set-property':
      return materializePropertyValueOnNode(
        node,
        intent.property,
        intent.value,
      );
    case 'clear-binding':
    case 'set-binding-source':
      return node;
    case 'replace-collection':
      switch (intent.collection) {
        case 'fills':
          node.components.fills = {
            fills: cloneCanonicalJson([...intent.items]),
          };
          break;
        case 'strokes':
          node.components.strokes = {
            strokes: cloneCanonicalJson([...intent.items]),
          };
          break;
        case 'effects':
          node.components.effects = {
            effects: cloneCanonicalJson([...intent.items]),
          };
          break;
      }
      return node;
    case 'update-collection-item': {
      const items =
        intent.collection === 'fills'
          ? node.components.fills?.fills
          : intent.collection === 'strokes'
            ? node.components.strokes?.strokes
            : node.components.effects?.effects;
      const index = collectionItemIndexByIdentity(
        items ?? [],
        intent.itemId,
        intent.itemIndex,
      );
      if (index < 0)
        throw new Error('Cannot transfer missing Property collection item');
      Object.assign(items![index]!, cloneCanonicalJson(intent.changes), {
        referenceId: intent.itemId,
      });
      return node;
    }
    default:
      throw new Error(`Unsupported prepared Property intent '${intent.kind}'`);
  }
}

export function hasClipboardTextToken(
  json: TextDocJson,
  fields?: ReadonlySet<string>,
): boolean {
  return (
    (json.marks ?? []).some(
      (mark: { type: string; attrs?: Record<string, unknown> }) =>
        typeof mark.attrs?.tokenRef === 'string' &&
        (!fields || fields.has(mark.type)),
    ) ||
    (json.content ?? []).some((child: TextDocJson) =>
      hasClipboardTextToken(child, fields),
    )
  );
}

function materializeTextMarks(
  json: TextDocJson,
  node: BaseNode,
  snapshot: TokenResolutionSnapshot,
  baseFontSize: number,
  resolvedTextFields: ReadonlySet<string>,
  tokenSnapshot: () => PropertySourceTokenSnapshot,
): void {
  for (const mark of json.marks ?? []) {
    const tokenRef = mark.attrs?.tokenRef;
    if (typeof tokenRef !== 'string') continue;
    if (!resolvedTextFields.has(mark.type)) {
      if (!(mark.type in TEXT_FIELD_SCHEMA))
        throw new Error(`Unsupported text Token mark '${mark.type}'`);
      const result = preparePropertySource({
        sceneTarget: { kind: 'node', nodeId: node.id },
        bindingTarget: { kind: 'text', field: mark.type as TextField },
        authoredSource: `{${tokenRef}}`,
        tokenSnapshot: tokenSnapshot(),
        environment: { baseFontSize },
        currentNode: node,
      });
      if (!result.ok)
        throw new Error(`Cannot transfer unresolved text Token '${tokenRef}'`);
      mark.attrs = {
        ...mark.attrs,
        value: result.value.resolvedValue,
        tokenRef: null,
      };
    } else {
      mark.attrs = { ...mark.attrs, tokenRef: null };
    }
  }
  for (const child of json.content ?? [])
    materializeTextMarks(
      child,
      node,
      snapshot,
      baseFontSize,
      resolvedTextFields,
      tokenSnapshot,
    );
}

/** Legacy-only binding writer operating on a privately owned node snapshot. */
function detachedValueWriter(node: BaseNode): ValueSourceWritePort {
  const items = <K extends CollectionKey>(
    collection: K,
  ): CollectionItem<K>[] => {
    switch (collection) {
      case 'fills':
        return (node.components.fills?.fills ?? []) as CollectionItem<K>[];
      case 'strokes':
        return (node.components.strokes?.strokes ?? []) as CollectionItem<K>[];
      case 'effects':
        return (node.components.effects?.effects ?? []) as CollectionItem<K>[];
    }
  };
  return {
    getNode: (id) => (id === node.id ? node : undefined),
    updateComponent: (_id, key, patch) => {
      Object.assign(node.components, {
        [key]: { ...node.components[key], ...patch },
      });
    },
    getCollectionItem: (_id, collection, itemId) =>
      items(collection).find((item) => item.referenceId === itemId),
    ensureCollectionItemId: (_id, collection, index, preferredId) => {
      const current = items(collection)[index];
      if (!current) return undefined;
      // A legacy item without an id: this snapshot is private, so it simply
      // adopts the key the write addresses it by.
      if (current.referenceId === undefined && preferredId !== undefined)
        Object.assign(current, { referenceId: preferredId });
      return current.referenceId;
    },
    updateCollectionItem: (_id, collection, itemId, patch) => {
      const current = items(collection).find(
        (item) => item.referenceId === itemId,
      );
      if (current) Object.assign(current, patch, { referenceId: itemId });
    },
    editTextBody: (id, edit) => {
      const body = id === node.id ? nodeTextBody(node) : undefined;
      if (body === undefined) return false;
      editDetachedTextBody(body, edit);
      return true;
    },
  };
}
