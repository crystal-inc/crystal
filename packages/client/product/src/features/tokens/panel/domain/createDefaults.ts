import type { TokenSetStatus } from '@repo/engine/tokens';

export interface CreateDefaultsInput {
  readonly filterSetId: string | null;
  readonly lastUsedSetId: string | null;
  readonly orderedSetIds: readonly string[];
  readonly statuses: ReadonlyMap<string, TokenSetStatus>;
}

/**
 * The Set a new Token is created in (spec §4.5): the narrowed filter, else the
 * last-used Set, else the first enabled Set, else the first Set. `null` means
 * there are no Sets and saving creates `Global` (the existing store rule).
 */
export function defaultCreateSetId(input: CreateDefaultsInput): string | null {
  const exists = (id: string | null): id is string =>
    id !== null && input.orderedSetIds.includes(id);
  if (exists(input.filterSetId)) return input.filterSetId;
  if (exists(input.lastUsedSetId)) return input.lastUsedSetId;
  return (
    input.orderedSetIds.find((id) => input.statuses.get(id) === 'enabled') ??
    input.orderedSetIds[0] ??
    null
  );
}
