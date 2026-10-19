import {
  clampBehaviorNumber,
  MAX_BEHAVIOR_ENTRIES_PER_NODE,
  validateBehaviorEntry,
  validateBehaviorParam,
  type BehaviorEntry,
  type BehaviorParam,
  type BehaviorParamValue,
} from '@repo/engine/nodes';

/** Fields of one entry an edit may change; the id is the entry's identity. */
export type BehaviorEntryPatch = Partial<Omit<BehaviorEntry, 'id'>>;

/** Append one entry; `null` once the node already holds the per-node maximum. */
export function withBehaviorEntryAdded(
  entries: readonly BehaviorEntry[],
  entry: BehaviorEntry,
): readonly BehaviorEntry[] | null {
  if (entries.length >= MAX_BEHAVIOR_ENTRIES_PER_NODE) return null;
  return [...entries, entry];
}

/**
 * Merge `patch` into the entry `entryId`. `null` when no entry has that id or
 * the merged entry fails the engine's validation (a too-long title, oversized
 * code, a malformed navigate target). A field patched to `undefined` is removed.
 */
export function withBehaviorEntryUpdated(
  entries: readonly BehaviorEntry[],
  entryId: string,
  patch: BehaviorEntryPatch,
): readonly BehaviorEntry[] | null {
  const index = entries.findIndex((entry) => entry.id === entryId);
  if (index < 0) return null;
  const merged = validateBehaviorEntry({
    ...entries[index],
    ...patch,
    id: entryId,
  });
  if (merged === null) return null;
  return entries.map((entry, i) => (i === index ? merged : entry));
}

/** Drop the entry `entryId`; an unknown id leaves the list as it was. */
export function withBehaviorEntryRemoved(
  entries: readonly BehaviorEntry[],
  entryId: string,
): readonly BehaviorEntry[] {
  return entries.filter((entry) => entry.id !== entryId);
}

/**
 * Set the value of param `key` on the entry `entryId`. A number is clamped into
 * the param's own range first, so what is written is what the field shows.
 * `null` when the entry or param is missing, or the value does not fit the
 * param's type (a colour that is not hex, an option the select does not offer).
 */
export function withBehaviorParamValue(
  entries: readonly BehaviorEntry[],
  entryId: string,
  key: string,
  value: BehaviorParamValue,
): readonly BehaviorEntry[] | null {
  const entry = entries.find((candidate) => candidate.id === entryId);
  const params = entry?.params;
  const index = params?.findIndex((param) => param.key === key) ?? -1;
  if (!params || index < 0) return null;
  const current = params[index]!;
  if (typeof value !== typeof current.value) return null;
  const next =
    current.type === 'number'
      ? { ...current, value: clampBehaviorNumber(current, value as number) }
      : { ...current, value };
  const checked = validateBehaviorParam(next);
  if (!checked.ok) return null;
  const nextParams: BehaviorParam[] = params.map((param, i) =>
    i === index ? checked.param : param,
  );
  return withBehaviorEntryUpdated(entries, entryId, { params: nextParams });
}
