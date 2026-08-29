import type { DraftSlotSpecV1 } from './draftSlots';
import type { LiveDraftStateV1 } from './liveDraftRun';
import type { DraftTimelineItemV1 } from './draftRunTimeline';

/**
 * What a running draft is doing, for the left panel's AI space.
 *
 * Presentational over `LiveDraftStateV1`. It owns no prompt field: the editor already has two — the
 * toolbar's AI input and this panel's — and generation is entered through the panel's own input,
 * not through a surface of its own.
 *
 * TWO THINGS THIS SURFACE DELIBERATELY DOES NOT SAY:
 *
 *  - There is no percentage, no estimate and no stage. The stream carries exactly two facts a user
 *    can act on — which sections were planned, and which of them finished — and a progress bar over
 *    a generation nobody measures would be an invention.
 *  - "Cancel" stops the projection and aborts the stream. The server propagates that abort into the
 *    active Claude subprocess, so cancellation is one lifecycle rather than a client-only illusion.
 */

const SECTION_STATUS = Object.freeze({
  finished: 'Finished',
  unfinished: 'Not finished',
});

function PlannedSections({
  slots,
}: Readonly<{ slots: readonly DraftSlotSpecV1[] }>) {
  return (
    <ul
      aria-label='Planned sections'
      // This list IS the feature's progress display, and its updates are in-place: a section
      // completing flips one trailing word inside a list already in the DOM. Without a live region
      // a screen-reader user gets the plan, then silence, then an outcome — the honest progress in
      // between would be visible only to sighted users. `polite` because a section completing is
      // never urgent enough to interrupt.
      aria-live='polite'
      className='m-0 flex list-none flex-col gap-1 p-0'
    >
      {slots.map((slot) => (
        <li
          className='flex items-baseline justify-between gap-3 text-label'
          key={slot.sectionId}
        >
          {/* Truncated, so the full intent has to stay reachable — an SR user hears all of it and
              a sighted user would otherwise be the only one who cannot read it. */}
          <span
            className='min-w-0 truncate text-foreground'
            title={slot.intent}
          >
            {slot.intent}
          </span>
          <span className='shrink-0 text-foreground-muted'>
            {slot.complete
              ? SECTION_STATUS.finished
              : SECTION_STATUS.unfinished}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * The window between submitting and the plan arriving, which the planner's own deadline bounds at
 * 120 seconds.
 *
 * Without this the panel says NOTHING for up to two minutes — no canvas change, no transcript
 * change — and a screen-reader user gets less than that, because the only live region here is
 * inside the section list that does not exist yet.
 *
 * A statement about what is running, and deliberately not a spinner or a percentage: nothing here
 * knows how far along the planner is, and the rest of this surface refuses to invent that.
 * `role='status'` is an implicit polite live region, so it is announced when it appears.
 */
function PlanningStatus() {
  return (
    <p className='text-label text-foreground-muted' role='status'>
      Planning your design…
    </p>
  );
}

function RunTimeline({
  items,
}: Readonly<{ items: readonly DraftTimelineItemV1[] }>) {
  const visible = items.filter(
    (item) => item.kind === 'message' || item.kind === 'activity',
  );
  if (visible.length === 0) return null;

  return (
    <ol
      aria-label='Generation timeline'
      className='m-0 list-none space-y-1 p-0'
    >
      {visible.map((item) => (
        <li
          className={
            item.provenance === 'model'
              ? 'text-body text-foreground'
              : 'text-label text-foreground-muted'
          }
          data-provenance={item.provenance}
          key={item.itemId}
        >
          {item.provenance === 'host' ? (
            <span className='sr-only'>Crystal activity: </span>
          ) : null}
          {item.text}
        </li>
      ))}
    </ol>
  );
}

function Outcome({ state }: Readonly<{ state: LiveDraftStateV1 }>) {
  if (state.kind === 'failed') {
    // Coloured, unlike the success line. On a surface whose whole premise is not overstating what
    // happened, a failure that reads exactly like a success is the same kind of small lie.
    return (
      <p className='text-label text-danger' role='alert'>
        That draft could not be produced. Nothing was added to your canvas.
      </p>
    );
  }
  if (state.kind === 'kept') {
    return (
      <p className='text-label text-foreground-muted' role='status'>
        The draft was added to your canvas.
      </p>
    );
  }
  if (state.kind === 'ready') {
    return (
      <p className='text-label text-foreground-muted' role='status'>
        {state.committing ? 'Keeping draft…' : 'Draft ready to keep.'}
      </p>
    );
  }
  return null;
}

export interface LiveDraftStatusProps {
  readonly state: LiveDraftStateV1;
  onFinish(): void;
  onCancel(): void;
}

const ACTION_CLASS =
  'h-8 rounded-xl border border-border px-3 text-label text-foreground transition-colors hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-50';

export function LiveDraftStatus({
  state,
  onFinish,
  onCancel,
}: LiveDraftStatusProps) {
  if (state.kind === 'idle') return null;
  const drafting = state.kind === 'drafting';
  const ready = state.kind === 'ready';
  const timeline = drafting || ready ? state.timeline : [];

  return (
    <section aria-label='Draft progress' className='flex flex-col gap-2'>
      <RunTimeline items={timeline} />
      {drafting && state.slots.length === 0 ? <PlanningStatus /> : null}
      {drafting && state.slots.length > 0 ? (
        <PlannedSections slots={state.slots} />
      ) : null}
      <Outcome state={state} />
      {ready ? (
        <div className='flex gap-2'>
          <button
            className={ACTION_CLASS}
            disabled={state.committing}
            onClick={onFinish}
            type='button'
          >
            Keep draft
          </button>
          <button
            className={ACTION_CLASS}
            disabled={state.committing}
            onClick={onCancel}
            type='button'
          >
            Cancel draft
          </button>
        </div>
      ) : drafting ? (
        <button
          className={`${ACTION_CLASS} self-start`}
          onClick={onCancel}
          type='button'
        >
          Cancel draft
        </button>
      ) : null}
    </section>
  );
}
