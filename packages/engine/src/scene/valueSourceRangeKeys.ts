/**
 * valueSources keys that address a text-colour range carry the range in the
 * key (`text:color:{…}`). The persisted key holds only `{ from, to, id }`;
 * the CRDT anchor of each id lives in the node's valueSources anchor table
 * (see `textRangeAnchorStorage.ts`). These two functions convert between the
 * in-memory key and the persisted key; every other key passes through.
 */
import type * as Y from 'yjs';
import {
  bindingTargetKey,
  parseBindingTargetKey,
} from '../tokens/binding/targets';
import type { TextColorRange } from '../nodes/text/textColorRange';
import { VALUE_SOURCES_RANGE_ANCHOR_PREFIX } from './keys';
import {
  dehydrateTextColorRange,
  readTextRangeAnchor,
  rehydrateTextColorRange,
} from './textRangeAnchorStorage';

const RANGED_TEXT_KEY = 'text:color';

interface RangedTextTarget {
  readonly kind: 'text';
  readonly field: 'color' | 'colorOpacity';
  readonly range: TextColorRange;
}

function rangedTextTarget(key: string): RangedTextTarget | undefined {
  if (!key.startsWith(RANGED_TEXT_KEY)) return undefined;
  try {
    const target = parseBindingTargetKey(key);
    return target.kind === 'text' &&
      (target.field === 'color' || target.field === 'colorOpacity') &&
      target.range !== undefined
      ? { kind: 'text', field: target.field, range: target.range }
      : undefined;
  } catch {
    // An unparseable key is stored and read verbatim.
    return undefined;
  }
}

/** In-memory key → persisted key, recording the range's anchor. */
export function persistedValueSourceKey(
  key: string,
  anchors: Map<string, string>,
): string {
  const target = rangedTextTarget(key);
  if (target?.range.anchor === undefined) return key;
  return bindingTargetKey({
    ...target,
    range: dehydrateTextColorRange(target.range, anchors),
  });
}

/** Persisted key → in-memory key, restoring the range's anchor. */
export function hydratedValueSourceKey(
  yNode: Y.Map<unknown>,
  key: string,
): string {
  const target = rangedTextTarget(key);
  if (!target || target.range.anchor !== undefined) return key;
  const range = rehydrateTextColorRange(target.range, (id) =>
    readTextRangeAnchor(yNode, VALUE_SOURCES_RANGE_ANCHOR_PREFIX, id),
  );
  return range === target.range ? key : bindingTargetKey({ ...target, range });
}
