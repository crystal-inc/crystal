/**
 * The compact property schema of a scene node, and the conversion of a node's
 * Yjs storage (`Y.Map`) into it.
 *
 * Property keys are the engine's storage keys. A nested CRDT structure becomes
 * one key per independently mergeable member, so last-writer-wins never
 * clobbers more than one member (the table lives with the wire schemas in
 * `@repo/api-contracts` `document-ops/contract.ts`):
 *
 * - `fills` / `strokes` / `effects` (`Y.Array` of rows) → `<c>:present` plus
 *   `<c>:item:<encodeURIComponent(referenceId)>` = the row's fields, its
 *   `sys:index` included and its `referenceId` in the key;
 * - `valueSources` / `themeOverrides` / `componentProperties` (`Y.Map`) →
 *   `<m>:present` plus `<m>:entry:<encodeURIComponent(key)>`;
 * - the text body carrier (`text:body`) → `text:body` = `true`, the body
 *   itself being the node's `text` ops (one Yjs update each);
 * - `sys:placement` → `{ parentId, parentKind?, index }`, a ROOT naming its
 *   page (`parentKind: 'page'`); `sys:id` and the legacy `sys:parentId` /
 *   `sys:index` pair are not properties.
 *
 * Every other key is stored as it is.
 */
import * as Y from 'yjs';
import type { JsonValue } from '@repo/document-ops';
import {
  COMPONENT_PROPERTIES,
  EFFECTS,
  FILLS,
  INSTANCE_OVERRIDES_RANGE_ANCHOR_PREFIX,
  STROKES,
  SYS_ID,
  SYS_INDEX,
  SYS_PARENT_ID,
  SYS_PLACEMENT,
  TEXT_BODY,
  TEXT_DOC,
  TOKEN_THEME_OVERRIDES,
  VALUE_SOURCES,
  VALUE_SOURCES_RANGE_ANCHOR_PREFIX,
} from '../scene/keys';
import {
  conversionClientId,
  initialTextBodyUpdate,
  isTextBodyCarrier,
  TEXT_BODY_FRAGMENT,
} from '../scene/textBodyStore';
import { textFragmentToPmJson } from '../nodes/text/textDocFragment';
import {
  captureTextRange,
  resolvePinnedTextRange,
} from '../nodes/text/textRange';

/** Node collections stored as one property per row. */
export const COMPACT_COLLECTIONS: ReadonlySet<string> = new Set([
  FILLS,
  STROKES,
  EFFECTS,
]);
/** Node members stored as one property per map entry. */
export const COMPACT_NESTED_MAPS: ReadonlySet<string> = new Set([
  VALUE_SOURCES,
  TOKEN_THEME_OVERRIDES,
  COMPONENT_PROPERTIES,
]);

/** The collection row field that carries its identity (in the key, not the value). */
export const ROW_ID = 'referenceId';

export const presentKey = (member: string): string => `${member}:present`;
export const itemPrefix = (collection: string): string => `${collection}:item:`;
export const itemKey = (collection: string, id: string): string =>
  `${collection}:item:${encodeURIComponent(id)}`;
export const entryPrefix = (map: string): string => `${map}:entry:`;
export const entryKey = (map: string, key: string): string =>
  `${map}:entry:${encodeURIComponent(key)}`;

/**
 * The nested member a compact key belongs to (`fills` for `fills:item:x`,
 * `valueSources` for `valueSources:present`), or `null` for a plain key.
 */
export function nestedMemberOf(key: string): string | null {
  const colon = key.indexOf(':');
  if (colon === -1) return null;
  const member = key.slice(0, colon);
  if (!COMPACT_COLLECTIONS.has(member) && !COMPACT_NESTED_MAPS.has(member))
    return null;
  const rest = key.slice(colon + 1);
  if (rest === 'present') return member;
  if (COMPACT_COLLECTIONS.has(member) && rest.startsWith('item:'))
    return member;
  if (COMPACT_NESTED_MAPS.has(member) && rest.startsWith('entry:'))
    return member;
  return null;
}

export class CompactNodeCodecError extends Error {
  override readonly name = 'CompactNodeCodecError';
}

/** A node's compact properties (placement excluded) and its body updates. */
export interface CompactNodeProps {
  readonly props: Record<string, JsonValue>;
  readonly text: readonly Uint8Array[];
}

function plain(value: unknown, where: string): JsonValue {
  if (value instanceof Y.AbstractType || value instanceof Uint8Array) {
    throw new CompactNodeCodecError(
      `${where} holds a ${value.constructor.name}, which the compact model does not carry`,
    );
  }
  return value as JsonValue;
}

/** The id the engine derives for a legacy row stored without one (`collectionItems.ts`). */
function legacyRowId(row: Y.Map<unknown>): string {
  const item = row._item;
  if (!item)
    throw new CompactNodeCodecError('a detached collection row has no id');
  return `y${item.id.client.toString(36)}.${item.id.clock.toString(36)}`;
}

/**
 * Convert an INTEGRATED node map into compact properties. A body carrier
 * contributes its log as text updates; a legacy nested `text:doc` is moved
 * into a body of its own exactly as `convertLegacyTextBody` would, colour
 * range anchors re-anchored onto it.
 */
export function compactPropsOfYNode(
  yNode: Y.Map<unknown>,
  nodeId: string,
): CompactNodeProps {
  const props: Record<string, JsonValue> = {};
  let text: Uint8Array[] = [];
  let legacyBody: Y.XmlFragment | null = null;
  for (const [key, value] of yNode) {
    if (
      key === SYS_ID ||
      key === SYS_PARENT_ID ||
      key === SYS_INDEX ||
      key === SYS_PLACEMENT
    )
      continue;
    if (key === TEXT_BODY) {
      if (!isTextBodyCarrier(value))
        throw new CompactNodeCodecError(
          `${nodeId} ${TEXT_BODY} is not a body carrier`,
        );
      props[TEXT_BODY] = true;
      text = value.toArray();
      continue;
    }
    if (key === TEXT_DOC) {
      if (!(value instanceof Y.XmlFragment))
        throw new CompactNodeCodecError(
          `${nodeId} ${TEXT_DOC} is not a fragment`,
        );
      legacyBody = value;
      continue;
    }
    if (COMPACT_COLLECTIONS.has(key) && value instanceof Y.Array) {
      props[presentKey(key)] = true;
      for (const row of value.toArray() as Y.Map<unknown>[]) {
        const fields: Record<string, JsonValue> = {};
        for (const [field, fieldValue] of row) {
          if (field !== ROW_ID)
            fields[field] = plain(fieldValue, `${nodeId} ${key} row`);
        }
        const own = row.get(ROW_ID);
        const id =
          typeof own === 'string' && own.length > 0 ? own : legacyRowId(row);
        props[itemKey(key, id)] = fields;
      }
      continue;
    }
    if (COMPACT_NESTED_MAPS.has(key) && value instanceof Y.Map) {
      props[presentKey(key)] = true;
      for (const [entry, entryValue] of value)
        props[entryKey(key, entry)] = plain(entryValue, `${nodeId} ${key}`);
      continue;
    }
    props[key] = plain(value, `${nodeId} ${key}`);
  }
  if (legacyBody && !(TEXT_BODY in props)) {
    const json = textFragmentToPmJson(legacyBody);
    const update = initialTextBodyUpdate(json, conversionClientId(nodeId));
    props[TEXT_BODY] = true;
    text = [update];
    reanchorLegacyRanges(props, legacyBody, update);
  }
  return { props, text };
}

/** Move colour-range anchors from a legacy nested body onto its converted copy. */
function reanchorLegacyRanges(
  props: Record<string, JsonValue>,
  legacy: Y.XmlFragment,
  update: Uint8Array,
): void {
  const keys = Object.keys(props).filter(
    (key) =>
      key.startsWith(VALUE_SOURCES_RANGE_ANCHOR_PREFIX) ||
      key.startsWith(INSTANCE_OVERRIDES_RANGE_ANCHOR_PREFIX),
  );
  if (keys.length === 0) return;
  const doc = new Y.Doc({ gc: false, guid: 'compact-text-body-reanchor' });
  Y.applyUpdate(doc, update);
  const fragment = doc.getXmlFragment(TEXT_BODY_FRAGMENT);
  for (const key of keys) {
    const value = props[key];
    if (typeof value !== 'string') continue;
    const range = resolvePinnedTextRange(legacy, {
      from: 0,
      to: 0,
      anchor: value,
    });
    if (!range) continue;
    const anchor = captureTextRange(fragment, range).anchor;
    if (anchor !== undefined) props[key] = anchor;
  }
  doc.destroy();
}
