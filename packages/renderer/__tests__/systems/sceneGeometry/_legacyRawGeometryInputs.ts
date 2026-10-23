/**
 * FROZEN REFERENCE — the geometry-input interpretation Scene Geometry made
 * before the engine owned a semantic change vocabulary (S1.8): raw Yjs events
 * copied into map/sequence facts, then raw Yjs keys normalized into ledger
 * keys. Kept verbatim (modulo the export shape) so the equivalence test can
 * prove the semantic path revises exactly the same inputs. Test support only;
 * this is the one place under `__tests__` allowed to read Yjs keys.
 */
import * as Y from 'yjs';

type RawFact =
  | {
      readonly kind: 'map';
      readonly nodeId: string;
      readonly path: readonly (string | number)[];
      readonly keys: readonly { readonly key: string }[];
    }
  | {
      readonly kind: 'node';
      readonly nodeId: string;
      readonly action: 'add' | 'update' | 'delete';
    }
  | {
      readonly kind: 'sequence';
      readonly nodeId: string;
      readonly path: readonly (string | number)[];
      readonly inserted: number;
      readonly deleted: number;
      readonly formatKeys: readonly string[];
    };

function copyWriteFacts(
  events: readonly Y.YEvent<Y.AbstractType<unknown>>[],
  yNodes: Y.Map<Y.Map<unknown>>,
): readonly RawFact[] {
  const facts: RawFact[] = [];
  for (const event of events) {
    if (event.target === yNodes) {
      for (const [nodeId, change] of event.changes.keys)
        facts.push({ kind: 'node', nodeId, action: change.action });
      continue;
    }
    const nodeId = String(event.path[0]);
    const path = event.path.slice(1);
    const keys = [...event.changes.keys].map(([key]) => ({ key }));
    if (keys.length) facts.push({ kind: 'map', nodeId, path, keys });
    let inserted = 0;
    let deleted = 0;
    const formatKeys = new Set<string>();
    const delta =
      event instanceof Y.YTextEvent ? event.delta : event.changes.delta;
    for (const part of delta) {
      if (part.insert !== undefined)
        inserted +=
          typeof part.insert === 'string' || Array.isArray(part.insert)
            ? part.insert.length
            : 1;
      deleted += part.delete ?? 0;
      if (
        (part.retain || part.insert !== undefined) &&
        'attributes' in part &&
        part.attributes
      )
        for (const key of Object.keys(part.attributes)) formatKeys.add(key);
    }
    if (inserted || deleted || formatKeys.size)
      facts.push({
        kind: 'sequence',
        nodeId,
        path,
        inserted,
        deleted,
        formatKeys: [...formatKeys],
      });
  }
  return facts;
}

const TEXT_GEOMETRY_KEYS = new Set([
  'fontSize',
  'fontFamily',
  'fontWeight',
  'fontStyle',
  'lineHeight',
  'letterSpacing',
  'textCase',
  'paragraphIndent',
  'listStyle',
  'bulletStyle',
  'paragraphSpacing',
  'textAlign',
]);

function hasQuantities(key: string): boolean {
  return (
    [
      'transform:width',
      'transform:height',
      'transform:x',
      'transform:y',
      'transform:basis',
    ].includes(key) ||
    (key.startsWith('text:mark:') &&
      TEXT_GEOMETRY_KEYS.has(key.slice('text:mark:'.length))) ||
    [
      'text:content',
      'text:doc',
      // The body document's carrier, set or removed as a whole.
      'text:body',
      'text:autoResize',
      'text:verticalAlign',
      'text:textTruncation',
      'text:maxLines',
      'text:leadingTrim',
      'text:hangingPunctuation',
      'text:hangingList',
      'appearance:visible',
      'children:flexLayout',
      'layoutChild',
      'constraints:present',
      'constraints:horizontal',
      'constraints:vertical',
      'sys:parentId',
      'sys:index',
      'node',
      'stroke',
      'strokes',
    ].includes(key)
  );
}

function normalizedKeys(fact: RawFact): readonly string[] {
  if (fact.kind === 'node') return ['node'];
  if (fact.kind === 'sequence') {
    if (fact.path[0] === 'strokes') return ['stroke'];
    if (fact.path[0] !== 'text:doc') return [];
    if (fact.inserted || fact.deleted) return ['text:content'];
    return fact.formatKeys
      .filter((key) => TEXT_GEOMETRY_KEYS.has(key))
      .map((key) => `text:mark:${key}`);
  }
  if (fact.path[0] === 'text:doc') {
    return fact.keys
      .filter(({ key }) => TEXT_GEOMETRY_KEYS.has(key))
      .map(({ key }) => `text:mark:${key}`);
  }
  if (fact.path.length > 0) return fact.path[0] === 'strokes' ? ['stroke'] : [];
  return fact.keys.map(({ key }) => key).filter(hasQuantities);
}

/** The legacy ledger key's name under the semantic vocabulary's labels. */
export function semanticLabelOf(key: string): string {
  if (key === 'sys:parentId') return 'placement.parent';
  if (key === 'sys:index') return 'placement.order';
  if (key === 'stroke' || key === 'strokes') return 'strokes';
  if (key === 'text:doc' || key === 'text:body') return 'text.body';
  if (key === 'text:content') return 'text.content';
  if (key.startsWith('text:mark:'))
    return `text.format.${key.slice('text:mark:'.length)}`;
  return key.replace(':', '.');
}

export interface GeometryInputRecord {
  readonly nodeId: string;
  readonly label: string;
  readonly partial: boolean;
}

/** Everything one batch asked of the geometry ledger and its two siblings. */
export interface GeometryBatchEffects {
  /** Every node the ledger re-snapshots, and every node it drops. */
  readonly changed: readonly string[];
  readonly removed: readonly string[];
  /** Nodes whose facts revise a container's flow membership. */
  readonly membership: readonly string[];
  readonly inputs: readonly GeometryInputRecord[];
  /** `node → replaced top-level properties` (constraints + retirement). */
  readonly replaced: Readonly<Record<string, readonly string[]>>;
}

const MEMBERSHIP = new Set([
  'node',
  'sys:parentId',
  'sys:index',
  'appearance:visible',
  'layoutChild',
]);

/** The legacy interpretation of one observer batch. */
export function legacyGeometryEffects(
  events: readonly Y.YEvent<Y.AbstractType<unknown>>[],
  yNodes: Y.Map<Y.Map<unknown>>,
): GeometryBatchEffects {
  const changed: string[] = [];
  const removed: string[] = [];
  const membership: string[] = [];
  const inputs: GeometryInputRecord[] = [];
  const replaced: Record<string, string[]> = {};
  for (const fact of copyWriteFacts(events, yNodes)) {
    const keys = normalizedKeys(fact);
    if (keys.some((key) => MEMBERSHIP.has(key))) membership.push(fact.nodeId);
    changed.push(fact.nodeId);
    if (fact.kind === 'node' && fact.action === 'delete')
      removed.push(fact.nodeId);
    const partial =
      fact.kind === 'sequence' || (fact.kind === 'map' && fact.path.length > 0);
    for (const key of keys)
      inputs.push({
        nodeId: fact.nodeId,
        label: semanticLabelOf(key),
        partial,
      });
    if (fact.kind === 'map' && fact.path.length === 0)
      for (const { key } of fact.keys)
        // Component properties only: identity, the text body and the
        // collections are their own fact kinds in the semantic vocabulary.
        if (
          !key.startsWith('sys:') &&
          !['ext', 'text:doc', 'text:body', 'fills', 'strokes', 'effects'].includes(key)
        )
          (replaced[fact.nodeId] ??= []).push(key.replace(':', '.'));
  }
  return { changed, removed, membership, inputs, replaced };
}
