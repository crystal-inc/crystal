import { useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { useTourAnchor } from '../anchors/useTourAnchor';
import { TourCoachMark } from '../ui/TourCoachMark';
import { useTourBusy } from './conditions/useTourBusy';
import { holdAppNotices } from '@/shared/app-notices/appNoticeHold';
import type { TourRun, TourStep } from './tour.types';

/**
 * Runs one tour, step by step. Its steps are fixed as it starts, so an account change midway
 * does not shift them. Finishing and skipping both end it: a skipped tour counts as seen.
 */
export function TourRunner({
  run,
  onFinish,
}: {
  run: TourRun;
  onFinish: () => void;
}) {
  // App notices wait until the tour is over, so they never cover a step.
  useMountEffect(() => holdAppNotices());
  const [steps] = useState(run.steps);
  const [index, setIndex] = useState(0);
  const step = steps[index];
  if (!step) return null;
  const next = () => {
    if (index + 1 < steps.length) setIndex(index + 1);
    else onFinish();
  };
  const position = { index, total: steps.length };
  return step.useDone ? (
    <ActionStep
      key={step.id}
      step={step}
      useDone={step.useDone}
      position={position}
      onDone={next}
      onSkip={onFinish}
    />
  ) : (
    <ShownStep
      key={step.id}
      step={step}
      position={position}
      onNext={next}
      onSkip={onFinish}
    />
  );
}

interface StepProps {
  step: TourStep;
  position: { readonly index: number; readonly total: number };
  onSkip: () => void;
}

function ActionStep({
  useDone,
  onDone,
  ...props
}: StepProps & { useDone: () => boolean; onDone: () => void }) {
  // Already done as it comes up, or done now: it moves on without being shown.
  return useDone() ? <Advance onAdvance={onDone} /> : <ShownStep {...props} />;
}

function Advance({ onAdvance }: { onAdvance: () => void }) {
  useMountEffect(onAdvance);
  return null;
}

/** Shown once its element is on screen and the user is not in the middle of something. */
function ShownStep({
  step,
  position,
  onNext,
  onSkip,
}: StepProps & { onNext?: () => void }) {
  const anchor = useTourAnchor(step.anchor);
  const busy = useTourBusy();
  if (!anchor || busy) return null;
  return (
    <TourCoachMark
      anchor={anchor}
      title={step.title}
      body={step.body}
      placement={step.placement}
      position={position}
      onNext={onNext}
      onSkip={onSkip}
    />
  );
}
