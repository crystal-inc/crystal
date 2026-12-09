import type { TourDefinition } from '../core/tour.types';

/** The whole tour, for an account that has seen none of it. No steps yet: it never runs. */
export const INTRO_TOUR: TourDefinition = {
  track: 'main',
  release: 1,
  steps: [],
};
