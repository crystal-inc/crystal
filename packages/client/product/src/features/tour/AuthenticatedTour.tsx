import { useState } from 'react';
import { useSession } from '@/features/auth/core/hooks/useSession';
import { selectTour, tourRunOf } from './core/selectTour';
import { TourRunner } from './core/TourRunner';
import type { TourDefinitions, TourRun } from './core/tour.types';
import { useTourAccount } from './core/useTourAccount';
import { TOUR_DEFINITIONS } from './definitions';
import {
  endTourReplay,
  useTourReplay,
  type TourReplay,
} from './dev/tourReplay';
import { useMarkTourSeenMutation } from './mutations/useMarkTourSeenMutation';
import { useTourProgress } from './queries/useTourProgress';

/** The signed-in account's tour, past sign-in and onboarding. */
export function AuthenticatedTour({
  definitions = TOUR_DEFINITIONS,
}: {
  definitions?: TourDefinitions;
}) {
  const session = useSession();
  if (session.status !== 'authenticated') return null;
  const { userId } = session.principal;
  return <AccountTour key={userId} userId={userId} definitions={definitions} />;
}

function replayRun(
  replay: TourReplay,
  { intro, announcements }: TourDefinitions,
  account: ReturnType<typeof useTourAccount>,
): TourRun | null {
  const definition =
    replay.release === 'intro'
      ? intro
      : announcements.find((tour) => tour.release === replay.release);
  return definition ? tourRunOf(definition, account) : null;
}

function AccountTour({
  userId,
  definitions,
}: {
  userId: string;
  definitions: TourDefinitions;
}) {
  const { data: progress } = useTourProgress(userId);
  const markSeen = useMarkTourSeenMutation(userId);
  const account = useTourAccount();
  const replay = useTourReplay();
  // A tour ended in this session stays ended, even if recording it failed.
  const [ended, setEnded] = useState<string | null>(null);
  const run = replay.active
    ? replayRun(replay, definitions, account)
    : progress
      ? selectTour(progress, definitions, account)
      : null;
  if (!run) return null;
  const key = replay.active
    ? `replay:${replay.generation}`
    : `${run.track}:${run.release}`;
  if (key === ended) return null;
  const finish = () => {
    setEnded(key);
    if (replay.active) endTourReplay();
    else markSeen.mutate({ track: run.track, release: run.release });
  };
  return <TourRunner key={key} run={run} onFinish={finish} />;
}
