import {
  textFragmentToPmJson,
  textSchema,
  readTextFillRuns,
  resolveTextRange,
  captureTextRange,
  type ValueSource,
  type TextRange,
  type TextAbsoluteRange,
} from '@repo/engine/nodes';
import {
  textRangeReferenceForTarget,
  sceneTargetKey,
  type SceneTarget,
} from '@repo/engine/scene';
import {
  asPureReference,
  bindingTargetKey,
  parseBindingTargetKey,
  type BindingTarget,
} from '@repo/engine/tokens';
import { equalPaint, type Paint } from '@repo/paint';
import { canonicalJsonStringify, generateId } from '@repo/shared';
import {
  finishSelectionWork,
  walkSelectionScope,
  type SelectionScope,
} from '../walkSelectionSubtree';

export type SelectionColorScope = SelectionScope;

export type SelectionColorOccurrence =
  | {
      readonly kind: 'collection';
      readonly target: SceneTarget;
      readonly collection: 'fills' | 'strokes';
      readonly itemId: string;
      readonly itemIndex: number;
      readonly persistedItemId: boolean;
      readonly collectionLength: number;
      readonly gradientStopIds?: readonly string[];
      readonly paintBinding: BindingTarget;
      readonly opacityBinding: BindingTarget;
    }
  | {
      readonly kind: 'text';
      readonly target: SceneTarget;
      readonly range: TextRange;
      readonly itemId: string;
      readonly itemIndex: number;
      readonly persistedItemId: boolean;
      readonly collectionLength: number;
      readonly gradientStopIds?: readonly string[];
      readonly opacityBinding: Extract<BindingTarget, { kind: 'fill' }>;
      readonly paintBinding: Extract<BindingTarget, { kind: 'fill' }>;
      readonly displayedRange: TextAbsoluteRange;
      readonly textContentAtCapture: string;
    };

export interface SelectionColor {
  readonly key: string;
  readonly kind: 'token' | 'style' | 'paint';
  readonly boundPath: string | null;
  readonly paint: Exclude<Paint, { type: 'image' | 'program' }>;
  readonly opacity: number;
  readonly occurrences: readonly SelectionColorOccurrence[];
}

function selectionColorOccurrenceMatches(
  a: SelectionColorOccurrence,
  b: SelectionColorOccurrence,
): boolean {
  if (
    sceneTargetKey(a.target) !== sceneTargetKey(b.target) ||
    a.kind !== b.kind
  )
    return false;
  if (a.kind === 'text' && b.kind === 'text')
    return (
      a.itemId === b.itemId &&
      (a.range.anchor !== undefined && b.range.anchor !== undefined
        ? a.range.anchor === b.range.anchor
        : a.range.from === b.range.from && a.range.to === b.range.to)
    );
  if (
    a.kind !== 'collection' ||
    b.kind !== 'collection' ||
    a.collection !== b.collection
  )
    return false;
  return (
    a.itemId === b.itemId ||
    (!a.persistedItemId &&
      !b.persistedItemId &&
      a.collectionLength === b.collectionLength &&
      a.itemIndex === b.itemIndex)
  );
}

/**
 * Finds which slot of an open row an occurrence is. Indexed by layer: a row
 * can hold thousands of slots, and every slot of the selection is asked.
 */
export function pinnedSelectionColorSlots(
  pinned: SelectionColor,
): (
  occurrence: SelectionColorOccurrence,
) => SelectionColorOccurrence | undefined {
  const byTarget = new Map<string, SelectionColorOccurrence[]>();
  for (const slot of pinned.occurrences) {
    const key = sceneTargetKey(slot.target);
    const slots = byTarget.get(key);
    if (slots) slots.push(slot);
    else byTarget.set(key, [slot]);
  }
  return (occurrence) =>
    byTarget
      .get(sceneTargetKey(occurrence.target))
      ?.find((slot) => selectionColorOccurrenceMatches(slot, occurrence));
}

/** Ignore occurrence-local gradient stop handles when identifying a paint. */
function paintValue(paint: Exclude<Paint, { type: 'image' | 'program' }>) {
  return paint.type === 'solid'
    ? paint
    : {
        ...paint,
        stops: paint.stops.map(({ position, color }) => ({ position, color })),
      };
}

type ColorPaint = Exclude<Paint, { type: 'image' | 'program' }>;
type StopSources = readonly (ValueSource | null)[] | null;
type ColorGroup = SelectionColor & {
  occurrences: SelectionColorOccurrence[];
  readonly source: ValueSource | null;
  readonly stopSources: StopSources;
};

/** A source's canonical form, once per source object. */
function sourceIdentity(
  cache: WeakMap<ValueSource, string>,
  source: ValueSource,
): string {
  let identity = cache.get(source);
  if (identity === undefined) {
    identity = canonicalJsonStringify(source);
    cache.set(source, identity);
  }
  return identity;
}

/**
 * A cheap partition of color identity: equal identities always share it, so
 * only rows inside one bucket are compared field by field. The full canonical
 * key is built once per distinct color, never per occurrence: a large
 * selection repeats a handful of colors across every layer it holds.
 */
function colorBucket(
  kind: SelectionColor['kind'],
  paint: ColorPaint,
  opacity: number,
  source: ValueSource | null,
): string {
  const { r, g, b, a } =
    paint.type === 'solid'
      ? paint.color
      : (paint.stops[0]?.color ?? { r: 0, g: 0, b: 0, a: 0 });
  return `${kind}|${paint.type}|${r}|${g}|${b}|${a}|${opacity}|${source?.source ?? ''}`;
}

/** Paint identity includes alpha/opacity and the source that drives the color. */
export function collectSelectionColors(
  input: SelectionColorScope,
): readonly SelectionColor[] {
  return finishSelectionWork(collectSelectionColorSteps(input));
}

export function* collectSelectionColorSteps(
  input: SelectionColorScope,
): Generator<void, readonly SelectionColor[]> {
  const groups: Record<SelectionColor['kind'], ColorGroup[]> = {
    token: [],
    style: [],
    paint: [],
  };
  const buckets = new Map<string, ColorGroup[]>();
  const sourceIdentities = new WeakMap<ValueSource, string>();
  const sameSource = (a: ValueSource | null, b: ValueSource | null) =>
    a === b ||
    (a !== null &&
      b !== null &&
      sourceIdentity(sourceIdentities, a) ===
        sourceIdentity(sourceIdentities, b));
  const sameStopSources = (a: StopSources, b: StopSources) =>
    a === b ||
    (a !== null &&
      b !== null &&
      a.length === b.length &&
      a.every((source, index) => sameSource(source, b[index]!)));
  const add = (
    paint: Paint,
    opacity: number,
    found: ValueSource | undefined,
    occurrence: SelectionColorOccurrence,
    stopSources: StopSources = null,
  ) => {
    if (paint.type === 'image' || paint.type === 'program') return;
    const source = found ?? null;
    const boundPath = source ? asPureReference(source.source) : null;
    const kind =
      boundPath === null
        ? 'paint'
        : source?.subField === undefined
          ? 'token'
          : 'style';
    const bucketKey = colorBucket(kind, paint, opacity, source);
    let bucket = buckets.get(bucketKey);
    if (!bucket) buckets.set(bucketKey, (bucket = []));
    const group = bucket.find(
      (candidate) =>
        candidate.kind === kind &&
        candidate.opacity === opacity &&
        equalPaint(candidate.paint, paint) &&
        sameSource(candidate.source, source) &&
        sameStopSources(candidate.stopSources, stopSources),
    );
    if (group) {
      group.occurrences.push(occurrence);
      return;
    }
    const created: ColorGroup = {
      key: canonicalJsonStringify([
        kind,
        source,
        stopSources,
        paintValue(paint),
        opacity,
      ]),
      kind,
      boundPath,
      paint,
      opacity,
      occurrences: [occurrence],
      source,
      stopSources,
    };
    bucket.push(created);
    groups[kind].push(created);
  };
  for (const resolved of walkSelectionScope(input)) {
    yield;
    if (!resolved) continue;
    const { target, node, instance } = resolved;
    for (const collection of ['fills', 'strokes'] as const) {
      if (collection === 'fills' && node.components.text) continue;
      const items =
        collection === 'fills'
          ? node.components.fills?.fills
          : node.components.strokes?.strokes;
      if (!items) continue;
      for (const [itemIndex, item] of items.entries()) {
        yield;
        if (
          !item.visible ||
          item.paint.type === 'image' ||
          item.paint.type === 'program'
        )
          continue;
        const itemId = item.referenceId ?? generateId();
        const paintBinding: BindingTarget =
          collection === 'fills'
            ? { kind: 'fill', fillKey: itemId, field: 'paint', itemIndex }
            : { kind: 'stroke', strokeKey: itemId, field: 'paint', itemIndex };
        const opacityBinding: BindingTarget =
          collection === 'fills'
            ? { kind: 'fill', fillKey: itemId, field: 'opacity', itemIndex }
            : {
                kind: 'stroke',
                strokeKey: itemId,
                field: 'opacity',
                itemIndex,
              };
        add(
          item.paint,
          item.opacity,
          node.components.valueSources?.sources[bindingTargetKey(paintBinding)],
          {
            kind: 'collection',
            target,
            collection,
            itemId,
            itemIndex,
            persistedItemId: item.referenceId !== undefined,
            collectionLength: items.length,
            ...(item.paint.type === 'solid'
              ? {}
              : { gradientStopIds: item.paint.stops.map((stop) => stop.id) }),
            paintBinding,
            opacityBinding,
          },
          item.paint.type === 'solid'
            ? null
            : item.paint.stops.map(
                (stop) =>
                  node.components.valueSources?.sources[
                    bindingTargetKey({ ...paintBinding, stopId: stop.id })
                  ] ?? null,
              ),
        );
      }
    }
    const text = node.components.text;
    if (!text) continue;
    const sourceFragment =
      (instance && textRangeReferenceForTarget(instance)) ?? text.doc;
    const sourceText = textSchema.nodeFromJSON(
      textFragmentToPmJson(sourceFragment),
    ).textContent;
    const textContent = textSchema.nodeFromJSON(
      textFragmentToPmJson(text.doc),
    ).textContent;
    for (const run of readTextFillRuns(
      text.doc,
      node.components.fills?.fills ?? [],
    )) {
      yield;
      const displayedRange = { from: run.from, to: run.to };
      const range: TextRange =
        sourceText === textContent
          ? captureTextRange(sourceFragment, displayedRange)
          : displayedRange;
      for (const [itemIndex, fill] of run.fills.entries()) {
        yield;
        if (
          !fill.visible ||
          fill.paint.type === 'image' ||
          fill.paint.type === 'program'
        )
          continue;
        const itemId = fill.referenceId ?? generateId();
        const paintBinding: BindingTarget = {
          kind: 'fill',
          fillKey: itemId,
          field: 'paint',
          itemIndex,
          range,
        };
        const opacityBinding: BindingTarget = {
          ...paintBinding,
          field: 'opacity',
        };
        const sourceFor = (
          binding: Extract<BindingTarget, { kind: 'fill' }>,
        ) => {
          const sources = node.components.valueSources?.sources ?? {};
          for (const [key, value] of Object.entries(sources)) {
            let candidate: BindingTarget;
            try {
              candidate = parseBindingTargetKey(key);
            } catch {
              continue;
            }
            if (
              candidate.kind !== 'fill' ||
              candidate.fillKey !== binding.fillKey ||
              candidate.field !== binding.field ||
              candidate.stopId !== binding.stopId ||
              candidate.range === undefined
            )
              continue;
            const covered = resolveTextRange(sourceFragment, candidate.range);
            if (covered.from <= run.from && covered.to >= run.to) return value;
          }
          return run.inherited
            ? sources[bindingTargetKey({ ...binding, range: undefined })]
            : undefined;
        };
        add(
          fill.paint,
          fill.opacity,
          sourceFor(paintBinding),
          {
            kind: 'text',
            target,
            range,
            itemId,
            itemIndex,
            persistedItemId: fill.referenceId !== undefined,
            collectionLength: run.fills.length,
            ...(fill.paint.type === 'solid'
              ? {}
              : { gradientStopIds: fill.paint.stops.map((stop) => stop.id) }),
            paintBinding,
            opacityBinding,
            displayedRange,
            textContentAtCapture: textContent,
          },
          fill.paint.type === 'solid'
            ? null
            : fill.paint.stops.map(
                (stop) =>
                  sourceFor({ ...paintBinding, stopId: stop.id }) ?? null,
              ),
        );
      }
    }
  }
  const result: SelectionColor[] = [];
  for (const group of [groups.token, groups.style, groups.paint]) {
    for (const {
      source: _source,
      stopSources: _stopSources,
      ...color
    } of group) {
      result.push(color);
      yield;
    }
  }
  return result;
}
