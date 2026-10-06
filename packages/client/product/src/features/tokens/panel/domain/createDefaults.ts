import type { TokenSetStatus } from '@repo/engine/tokens';

export interface CreateDefaultsInput {
  /** The Set the caller asked to create into (the Table's shown Set). */
  readonly requestedSetId?: string | null;
  readonly filterSetId: string | null;
  readonly lastUsedSetId: string | null;
  readonly orderedSetIds: readonly string[];
  readonly statuses: ReadonlyMap<string, TokenSetStatus>;
}

/**
 * The Set a new Token is created in (spec §4.5): the Set the caller asked for
 * (a create started in the Table lands in the Table's Set), else the narrowed
 * filter, else the last-used participating Set, else the first enabled Set,
 * else the first Set. `null` means there are no Sets and saving creates `Global`
 * (the existing store rule).
 */
export function defaultCreateSetId(input: CreateDefaultsInput): string | null {
  const exists = (id: string | null): id is string =>
    id !== null && input.orderedSetIds.includes(id);
  const requested = input.requestedSetId ?? null;
  if (exists(requested)) return requested;
  if (exists(input.filterSetId)) return input.filterSetId;
  if (
    exists(input.lastUsedSetId) &&
    input.statuses.get(input.lastUsedSetId) !== 'disabled'
  ) {
    return input.lastUsedSetId;
  }
  return (
    input.orderedSetIds.find((id) => input.statuses.get(id) === 'enabled') ??
    input.orderedSetIds[0] ??
    null
  );
}
