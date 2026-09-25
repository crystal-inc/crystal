import type { ActionOption, OptionSupport } from '../actionSpaceTypes';

/** Where one reference sits in a target's relevance ranking; lower rank = closer. */
export interface ReferenceStanding {
  readonly rank: number;
  readonly sibling: boolean;
}
export type StandingLookup = (
  referenceId: string,
) => ReferenceStanding | undefined;

const DESCRIPTION_LIMIT = 600;
const NAMED_EXAMPLES = 3;
const UNRANKED = Number.MAX_SAFE_INTEGER;

const plural = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

/** Collapse options that produce the same change into one, ordered by how much
 * nearby evidence backs each outcome. The lead option still compiles the change. */
export function consolidateOutcomes(
  options: readonly ActionOption[],
  standing: StandingLookup,
  nameOf: (referenceId: string) => string,
): ActionOption[] {
  const rankOf = (id: string) => standing(id)?.rank ?? UNRANKED;
  const bestRank = (ids: readonly string[]) =>
    ids.reduce((best, id) => Math.min(best, rankOf(id)), UNRANKED);
  const groups = new Map<string, ActionOption[]>();
  for (const option of options) {
    const group = groups.get(option.outcomeKey);
    if (group) group.push(option);
    else groups.set(option.outcomeKey, [option]);
  }
  const merged = [...groups.values()].map((group) => {
    const lead = group.reduce((best, option) =>
      bestRank(option.evidenceIds) < bestRank(best.evidenceIds) ? option : best,
    );
    const evidenceIds = [...new Set(group.flatMap((o) => o.evidenceIds))].sort(
      (a, b) => rankOf(a) - rankOf(b),
    );
    const siblings = evidenceIds.filter((id) => standing(id)?.sibling).length;
    const familySupport = group.find((o) => o.support)?.support;
    const support: OptionSupport = familySupport ?? {
      siblings,
      others: evidenceIds.length - siblings,
    };
    const examples = evidenceIds.slice(0, NAMED_EXAMPLES).map(nameOf).join(', ');
    // A family-supplied support is a page-wide histogram; falling back to the
    // merged evidence is a narrower count, so it gets its own wording rather
    // than borrowing "support" for a different claim.
    const supportText =
      support.siblings + support.others === 0
        ? '; support: none (preset)'
        : familySupport
          ? `; support: ${plural(familySupport.siblings, 'sibling', 'siblings')}, ${plural(familySupport.others, 'other element', 'other elements')}${examples ? ` (${examples})` : ''}`
          : `; derived from ${plural(evidenceIds.length, 'element', 'elements')}${examples ? ` (${examples})` : ''}`;
    return {
      option: {
        ...lead,
        evidenceIds,
        support,
        description: `${lead.description.slice(0, DESCRIPTION_LIMIT - supportText.length)}${supportText}`,
      } satisfies ActionOption,
      rank: bestRank(evidenceIds),
    };
  });
  return merged
    .sort(
      (a, b) =>
        b.option.support!.siblings - a.option.support!.siblings ||
        a.rank - b.rank ||
        b.option.support!.others - a.option.support!.others,
    )
    .map(({ option }) => option);
}
