import {
  cloneNode,
  createStandaloneTextFragment,
  textFragmentToPmJson,
  type BaseNode,
  type TextDocJson,
} from '@repo/engine/nodes';
import { type CollectionItem, type CollectionKey } from '@repo/engine/scene';
import {
  parseBindingTargetKey,
  preparePropertySource,
  resolveAndWriteSource,
  type TokenResolutionSnapshot,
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
  const hasTextBindings = textJson !== null && hasTokenRef(textJson);
  if (!sources && !source.components.themeOverrides && !hasTextBindings)
    return source;

  const node = cloneNode(source, 'independent');
  const writer = detachedValueWriter(node);
  const resolvedTextFields = new Set<string>();
  for (const [key, value] of Object.entries(sources ?? {})) {
    const target = parseBindingTargetKey(key);
    if (
      !target ||
      !resolveAndWriteSource(
        writer,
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
    );
    node.components.text.doc = createStandaloneTextFragment(json);
  }
  delete node.components.valueSources;
  delete node.components.themeOverrides;
  return node;
}

function hasTokenRef(json: TextDocJson): boolean {
  return (
    (json.marks ?? []).some(
      (mark: { attrs?: Record<string, unknown> }) =>
        typeof mark.attrs?.tokenRef === 'string',
    ) || (json.content ?? []).some(hasTokenRef)
  );
}

function materializeTextMarks(
  json: TextDocJson,
  node: BaseNode,
  snapshot: TokenResolutionSnapshot,
  baseFontSize: number,
  resolvedTextFields: ReadonlySet<string>,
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
        tokenSnapshot: {
          values: new Map(
            [...snapshot.flatContext].map(([path, token]) => [
              path,
              token.value,
            ]),
          ),
          enabledPaths: snapshot.enabledPaths,
        },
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
    );
}

/** The canonical binding writer operating on a privately owned node snapshot. */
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
    findCollectionItemIndex: (_id, collection, key) =>
      items(collection).findIndex((item) => item.referenceId === key),
    getCollectionItem: (_id, collection, index) => items(collection)[index],
    updateCollectionItem: (_id, collection, index, patch) => {
      const current = items(collection)[index];
      if (current) Object.assign(current, patch);
    },
  };
}
