import type { TourProgress } from '@repo/api-contracts';
import type {
  TourAccount,
  TourDefinition,
  TourDefinitions,
  TourRun,
} from './tour.types';

const applies = (
  item: { readonly appliesTo?: (account: TourAccount) => boolean },
  account: TourAccount,
) => item.appliesTo?.(account) ?? true;

/** `definition` as this account would run it, or `null` with no step it can use. */
export function tourRunOf(
  definition: TourDefinition,
  account: TourAccount,
  release = definition.release,
): TourRun | null {
  if (!applies(definition, account)) return null;
  const steps = definition.steps.filter((step) => applies(step, account));
  return steps.length > 0 ? { track: definition.track, release, steps } : null;
}

/**
 * The tour this account meets now, or `null`. A new account meets the intro, and finishing it
 * records the newest release, since the intro already shows everything. An account past the
 * intro meets only the newest release it has not seen and can use. A tour without a step this
 * account can use never runs, so it is never recorded.
 */
export function selectTour(
  progress: TourProgress,
  { intro, announcements }: TourDefinitions,
  account: TourAccount,
): TourRun | null {
  const seen = progress.seen[intro.track];
  const track = announcements.filter((tour) => tour.track === intro.track);
  if (seen === undefined)
    return tourRunOf(
      intro,
      account,
      Math.max(intro.release, ...track.map((tour) => tour.release)),
    );
  const unseen = track
    .filter((tour) => tour.release > seen)
    .sort((a, b) => b.release - a.release);
  for (const tour of unseen) {
    const run = tourRunOf(tour, account);
    if (run) return run;
  }
  return null;
}
