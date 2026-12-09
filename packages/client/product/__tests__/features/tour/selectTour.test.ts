import { describe, expect, it } from 'vitest';
import { selectTour } from '@/features/tour/core/selectTour';
import type {
  TourAccount,
  TourDefinition,
  TourDefinitions,
  TourStep,
} from '@/features/tour/core/tour.types';

const step = (id: string, extra: Partial<TourStep> = {}): TourStep => ({
  id,
  anchor: `#${id}`,
  title: id,
  body: id,
  ...extra,
});
const tour = (
  release: number,
  steps: readonly TourStep[],
  extra: Partial<TourDefinition> = {},
): TourDefinition => ({ track: 'main', release, steps, ...extra });

const free: TourAccount = { hasCapability: () => false, deviceAgent: false };
const pro: TourAccount = {
  hasCapability: (capability) => capability === 'crystal-ai',
  deviceAgent: true,
};
const proOnly = (account: TourAccount) => account.hasCapability('crystal-ai');

const definitions: TourDefinitions = {
  intro: tour(1, [step('canvas'), step('agent', { appliesTo: proOnly })]),
  announcements: [
    tour(2, [step('split')]),
    tour(4, [step('pro-feature')], { appliesTo: proOnly }),
    tour(3, [step('tokens')]),
  ],
};

describe('selectTour', () => {
  it('gives a new account the intro, recording the newest release it knows', () => {
    expect(selectTour({ seen: {} }, definitions, pro)).toEqual({
      track: 'main',
      release: 4,
      steps: definitions.intro.steps,
    });
  });

  it('leaves out the intro steps an account cannot use', () => {
    expect(
      selectTour({ seen: {} }, definitions, free)?.steps.map((s) => s.id),
    ).toEqual(['canvas']);
  });

  it('gives an account past the intro only the newest release it has not seen', () => {
    expect(selectTour({ seen: { main: 1 } }, definitions, pro)).toEqual({
      track: 'main',
      release: 4,
      steps: [step('pro-feature')],
    });
  });

  it('skips a newer release the account cannot use, for the newest it can', () => {
    expect(selectTour({ seen: { main: 1 } }, definitions, free)).toEqual({
      track: 'main',
      release: 3,
      steps: [step('tokens')],
    });
  });

  it('shows nothing once the newest usable release is seen', () => {
    expect(selectTour({ seen: { main: 3 } }, definitions, free)).toBeNull();
    expect(selectTour({ seen: { main: 4 } }, definitions, pro)).toBeNull();
  });

  it('never runs, or records, a tour without a step to show', () => {
    const empty: TourDefinitions = {
      intro: tour(1, []),
      announcements: [tour(2, [step('agent', { appliesTo: proOnly })])],
    };
    expect(selectTour({ seen: {} }, empty, pro)).toBeNull();
    expect(selectTour({ seen: { main: 1 } }, empty, free)).toBeNull();
  });
});
