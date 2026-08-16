import { useState, type FormEvent } from 'react';
import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import { TOOLBAR_SURFACE_RADIUS } from '@/features/editor/ui/toolbar/metrics';
import type { DraftSlotSpecV1 } from './draftSlots';
import { liveDraftDependencies } from './liveDraftDependencies';
import type { LiveDraftDependenciesV1, LiveDraftStateV1 } from './liveDraftRun';
import { useLiveDraft } from './useLiveDraft';

/**
 * The live-draft surface: describe a design, watch the planned sections appear on the canvas as
 * placeholders, and end up with the finished draft — or with an honest failure and an untouched
 * document.
 *
 * Presentational over `useLiveDraft`. Every decision the run makes — what to project, when the
 * document may be written, whether a cancel is honoured — lives in `liveDraftRun.ts`, and every
 * decision about WHERE things go lives in `slotPlacement` / `resolveDraftPage` /
 * `applyDraftCandidate`. What is left here is the reading of one state value.
 *
 * TWO THINGS THIS SURFACE DELIBERATELY DOES NOT SAY:
 *
 *  - There is no percentage, no estimate and no stage. The stream carries exactly two facts a user
 *    can act on — which sections were planned, and which of them finished — and a progress bar over
 *    a generation nobody measures would be an invention.
 *  - "Cancel" stops the projection and this client's consumption of the stream. The server ignores
 *    the transport's abort signal today, so the run it started keeps going and keeps spending its
 *    budget. That is a known gap (recorded in the plan), not something the copy should hedge about.
 */

interface LiveDraftComposerProps {
  /**
   * Injected for tests. The default is the product wiring, memoised — see `liveDraftDependencies`.
   * `useLiveDraft` reads it once when the run is created, so a later render passing a different bag
   * changes nothing.
   */
  readonly dependencies?: LiveDraftDependenciesV1;
}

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
 * Without this the surface says NOTHING for up to two minutes — an unchanged form, a disabled
 * button, no canvas change — and a screen-reader user gets less than that, because the only live
 * region on the surface is inside the section list that does not exist yet. Spec L4 requires this
 * window to be covered by a truthful status.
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
  return null;
}

export function LiveDraftComposer({
  dependencies = liveDraftDependencies(),
}: LiveDraftComposerProps = {}) {
  const { state, start, cancel } = useLiveDraft(dependencies);
  const [description, setDescription] = useState('');

  const described = description.trim();
  const drafting = state.kind === 'drafting';

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    // Field validity, not a rule about drafting: an empty description is not a request. A second
    // submit while a run is active needs no guard here — the run refuses it, and the disabled
    // button is what tells the user so.
    if (described.length === 0) return;
    start(described);
  };

  return (
    /*
     * The opaque editor-chrome card, the same primitive and radius the toolbar's own prompt input
     * uses (`ui/ai/AiChatInput.tsx`). Its fill and shadow come from `--floating-*`, which the app
     * actually defines — an earlier version of this file styled the surface with
     * `bg-editor-surface` and `--editor-surface-shadow`, neither of which exists anywhere in the
     * repo, so it rendered as a transparent, shadowless box over the canvas.
     */
    <FloatingContainer
      className='w-[min(520px,calc(100vw-32px))] p-2'
      radius={TOOLBAR_SURFACE_RADIUS}
    >
      <form
        aria-label='Draft a design'
        className='flex flex-col gap-2'
        onSubmit={handleSubmit}
      >
        <div className='flex items-center gap-2'>
          <label className='flex min-w-0 flex-1 items-center'>
            <span className='sr-only'>Describe a design</span>
            <input
              autoComplete='off'
              className='h-9 min-w-0 flex-1 rounded-xl border border-border bg-bg px-3 text-label text-foreground outline-none placeholder:text-foreground-muted focus-visible:ring-2 focus-visible:ring-primary/30'
              onChange={(event) => setDescription(event.currentTarget.value)}
              placeholder='Describe a design'
              type='text'
              value={description}
            />
          </label>
          <button
            className='h-9 shrink-0 rounded-xl bg-primary px-4 text-label font-medium text-primary-foreground transition-[background-color,transform,opacity] hover:bg-primary/90 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50'
            disabled={described.length === 0 || drafting}
            type='submit'
          >
            Start draft
          </button>
          {drafting ? (
            <button
              className='h-9 shrink-0 rounded-xl border border-border px-3 text-label text-foreground transition-colors hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-50'
              /* Disabled while the candidate is landing: the write is already under way and the run
               refuses the cancel, so an enabled control would do nothing and say otherwise. */
              disabled={state.committing}
              onClick={cancel}
              type='button'
            >
              Cancel draft
            </button>
          ) : null}
        </div>
        {drafting && state.slots.length === 0 ? <PlanningStatus /> : null}
        {drafting && state.slots.length > 0 ? (
          <PlannedSections slots={state.slots} />
        ) : null}
        <Outcome state={state} />
      </form>
    </FloatingContainer>
  );
}
