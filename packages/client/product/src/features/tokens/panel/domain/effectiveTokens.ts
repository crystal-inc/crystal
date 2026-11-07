/**
 * The Tokens a designer sees in the panel list: what resolves under the active
 * Themes across every participating Set, or — narrowed to one Set — that Set's
 * Tokens with the reason any of them cannot be applied.
 *
 * Pure. Applicability is the engine's `getEnabledPaths()` answer, never a second
 * reading of Set statuses; the status only EXPLAINS a refusal.
 */
import type {
  MaterializedToken,
  MaterializedTokenSet,
  TokenSetStatus,
} from '@repo/engine/tokens';

export type InactiveReason =
  | 'set-disabled'
  | 'set-reference-only'
  | 'path-not-enabled';

export interface EffectiveTokenEntry {
  readonly token: MaterializedToken;
  readonly setId: string;
  readonly setName: string;
  /** A click may bind this Token's path to the selection. */
  readonly applicable: boolean;
  /** Why `applicable` is false; `null` while it is true. */
  readonly inactiveReason: InactiveReason | null;
  /** The Set whose Token wins this path, when it is not this entry's Set. */
  readonly shadowedBy: string | null;
}

export interface EffectiveTokensInput {
  readonly orderedSets: readonly MaterializedTokenSet[];
  /** Winners per path, grouped by Set, in cascade order. */
  readonly participating: ReadonlyMap<string, MaterializedTokenSet>;
  readonly enabledPaths: ReadonlySet<string>;
  readonly statuses: ReadonlyMap<string, TokenSetStatus>;
  readonly filterSetId: string | null;
}

export function deriveEffectiveTokens(
  input: EffectiveTokensInput,
): readonly EffectiveTokenEntry[] {
  const winnerByPath = new Map<string, MaterializedTokenSet>();
  for (const winnerSet of input.participating.values()) {
    for (const winner of winnerSet.tokens.values()) {
      winnerByPath.set(winner.path, winnerSet);
    }
  }

  const narrowed =
    input.filterSetId === null
      ? undefined
      : input.orderedSets.find(
          (candidate) => candidate.id === input.filterSetId,
        );

  if (narrowed === undefined) {
    const entries: EffectiveTokenEntry[] = [];
    for (const winnerSet of input.participating.values()) {
      for (const winner of winnerSet.tokens.values()) {
        if (!input.enabledPaths.has(winner.path)) continue;
        entries.push({
          token: winner,
          setId: winnerSet.id,
          setName: winnerSet.name,
          applicable: true,
          inactiveReason: null,
          shadowedBy: null,
        });
      }
    }
    return entries;
  }

  const status = input.statuses.get(narrowed.id) ?? 'enabled';
  return [...narrowed.tokens.values()].map((member): EffectiveTokenEntry => {
    const inactiveReason: InactiveReason | null =
      status === 'disabled'
        ? 'set-disabled'
        : status === 'reference-only'
          ? 'set-reference-only'
          : input.enabledPaths.has(member.path)
            ? null
            : 'path-not-enabled';
    const winner = winnerByPath.get(member.path);
    return {
      token: member,
      setId: narrowed.id,
      setName: narrowed.name,
      applicable: inactiveReason === null,
      inactiveReason,
      shadowedBy:
        winner !== undefined && winner.id !== narrowed.id ? winner.name : null,
    };
  });
}
