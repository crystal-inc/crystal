/**
 * valueSources keys that address a text fill range carry the range in the
 * key (`fill-range:{…}`). The persisted key holds only `{ from, to, id }`;
 * the CRDT anchor of each id lives in the node's valueSources anchor table
 * (see `textRangeAnchorStorage.ts`). These two functions convert between the
 * in-memory key and the persisted key; every other key passes through.
 */
import type * as Y from 'yjs';
import {
  bindingTargetKey,
  parseBindingTargetKey,
} from '../tokens/binding/targets';
import type { TextRange } from '../nodes/text/textRange';
import { VALUE_SOURCES_RANGE_ANCHOR_PREFIX } from './keys';
import {
  dehydrateTextRange,
  readTextRangeAnchor,
  rehydrateTextRange,
} from './textRangeAnchorStorage';

const RANGED_TEXT_KEY = 'fill-range:';

interface RangedTextTarget {
  readonly kind: 'fill';
  readonly fillKey: string;
  readonly field: 'paint' | 'opacity';
  readonly stopId?: string;
  readonly range: TextRange;
}

function rangedTextTarget(key: string): RangedTextTarget | undefined {
  if (!key.startsWith(RANGED_TEXT_KEY)) return undefined;
  try {
    const target = parseBindingTargetKey(key);
    return target.kind === 'fill' && target.range !== undefined
      ? { ...target, range: target.range }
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
    range: dehydrateTextRange(target.range, anchors),
  });
}

/** Persisted key → in-memory key, restoring the range's anchor. */
export function hydratedValueSourceKey(
  yNode: Y.Map<unknown>,
  key: string,
): string {
  const target = rangedTextTarget(key);
  if (!target || target.range.anchor !== undefined) return key;
  const range = rehydrateTextRange(target.range, (id) =>
    readTextRangeAnchor(yNode, VALUE_SOURCES_RANGE_ANCHOR_PREFIX, id),
  );
  return range === target.range ? key : bindingTargetKey({ ...target, range });
}
