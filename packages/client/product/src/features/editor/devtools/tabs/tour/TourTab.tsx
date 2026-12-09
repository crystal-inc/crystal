import { TOUR_DEFINITIONS } from '@/features/tour/definitions';
import { replayTour, useTourReplay } from '@/features/tour/dev/tourReplay';

/**
 * Run the intro, or one later release, again on this account. Locally only: nothing is written
 * to the server, and the account's own progress is untouched.
 */
export function TourTab() {
  const replay = useTourReplay();
  const { intro, announcements } = TOUR_DEFINITIONS;
  const releases = [
    { release: 'intro' as const, label: 'Intro', steps: intro.steps.length },
    ...announcements.map((tour) => ({
      release: tour.release,
      label: `Release ${tour.release}`,
      steps: tour.steps.length,
    })),
  ];
  return (
    <div className='flex flex-col gap-3 p-3 text-section-label'>
      <span>{replay.active ? 'Replay running' : 'Tour'}</span>
      {releases.map(({ release, label, steps }) => (
        <div key={release} className='flex items-center justify-between gap-3'>
          <span>
            {label} · {steps} {steps === 1 ? 'step' : 'steps'}
          </span>
          <button
            type='button'
            disabled={steps === 0}
            onClick={() => replayTour(release)}
            className='rounded border border-border px-2 py-1 hover:bg-surface-hover disabled:opacity-50'
          >
            Replay
          </button>
        </div>
      ))}
      <p className='text-foreground-muted'>
        A step shows once its element is on screen. Steps this account cannot
        use are left out. Finishing or skipping a replay records nothing.
      </p>
    </div>
  );
}
