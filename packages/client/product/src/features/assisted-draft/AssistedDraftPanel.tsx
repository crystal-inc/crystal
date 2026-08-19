import { useState } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { Panel } from '@repo/ui-kit/containers/Panel';
import { ASSISTED_DRAFT_COPY } from './copy';
import {
  ASSISTED_DRAFT_DEV_MARKER,
  type AssistedDraftActionV1,
  type AssistedDraftCandidateV1,
  type AssistedDraftChecksV1,
  type AssistedDraftRejectionReasonV1,
  type AssistedDraftStageV1,
  type AssistedDraftStateV1,
} from './contracts';

function assertNever(value: never): never {
  throw new Error(`Unhandled assisted draft state: ${String(value)}`);
}

/**
 * Every visible string is looked up, never composed.
 *
 * The copy check walks the rendered DOM and compares what it finds against `ASSISTED_DRAFT_COPY`'s
 * values. Interpolating or concatenating copy would produce strings the check cannot match, and the
 * usual way to make that pass is to loosen the check.
 */
const STAGE_COPY: Readonly<Record<AssistedDraftStageV1, string>> = Object.freeze(
  {
    preparing: ASSISTED_DRAFT_COPY.stagePreparing,
    drafting: ASSISTED_DRAFT_COPY.stageDrafting,
  },
);

const REJECTION_COPY: Readonly<
  Record<AssistedDraftRejectionReasonV1, string>
> = Object.freeze({
  declined: ASSISTED_DRAFT_COPY.reasonDeclined,
  blocked: ASSISTED_DRAFT_COPY.reasonBlocked,
  'generation-failed': ASSISTED_DRAFT_COPY.reasonGenerationFailed,
  'render-mismatch': ASSISTED_DRAFT_COPY.reasonRenderMismatch,
  'commit-refused': ASSISTED_DRAFT_COPY.reasonCommitRefused,
});

const CHECK_COPY = Object.freeze({
  passed: ASSISTED_DRAFT_COPY.checkPassed,
  issues: ASSISTED_DRAFT_COPY.checkIssues,
  'not-applicable': ASSISTED_DRAFT_COPY.checkNotApplicable,
  cleared: ASSISTED_DRAFT_COPY.checkCleared,
  blocked: ASSISTED_DRAFT_COPY.checkBlocked,
  undetermined: ASSISTED_DRAFT_COPY.checkUndetermined,
});

function RetentionNotice({ consented }: Readonly<{ consented: boolean }>) {
  // Design §6: "the surface states plainly what is retained". Both branches are stated, because a
  // notice that only appears when retention is on teaches nothing about the case where it is off.
  return (
    <section className="rounded-lg border border-border bg-surface-hover p-3">
      <h3 className="text-section-label font-medium text-foreground-secondary">
        {consented
          ? ASSISTED_DRAFT_COPY.retentionOnTitle
          : ASSISTED_DRAFT_COPY.retentionOffTitle}
      </h3>
      <p className="mt-1 text-label text-foreground-muted">
        {consented
          ? ASSISTED_DRAFT_COPY.retentionOnBody
          : ASSISTED_DRAFT_COPY.retentionOffBody}
      </p>
    </section>
  );
}

function BriefForm({
  retentionConsented,
  repeatRefused,
  onAction,
}: Readonly<{
  retentionConsented: boolean;
  repeatRefused: boolean;
  onAction: (action: AssistedDraftActionV1) => void;
}>) {
  const [brief, setBrief] = useState('');

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        onAction({ kind: 'brief-submitted', brief });
      }}
    >
      <label className="block space-y-1">
        <span className="text-section-label font-medium text-foreground-secondary">
          {ASSISTED_DRAFT_COPY.briefLabel}
        </span>
        <textarea
          className="h-24 w-full rounded-md border border-border bg-[var(--panel-input-bg)] p-2 text-label text-foreground"
          onChange={(event) => setBrief(event.target.value)}
          value={brief}
        />
      </label>
      <p className="text-label text-foreground-muted">
        {ASSISTED_DRAFT_COPY.briefHint}
      </p>
      {repeatRefused ? (
        <p className="text-label text-foreground-secondary" role="alert">
          {ASSISTED_DRAFT_COPY.briefRepeatRefused}
        </p>
      ) : null}
      <Button type="submit" variant="primary">
        {ASSISTED_DRAFT_COPY.briefSubmit}
      </Button>
      <RetentionNotice consented={retentionConsented} />
    </form>
  );
}

function ChecksList({ checks }: Readonly<{ checks: AssistedDraftChecksV1 }>) {
  return (
    <section className="space-y-2">
      <h3 className="text-section-label font-medium text-foreground-secondary">
        {ASSISTED_DRAFT_COPY.checksTitle}
      </h3>
      <dl className="space-y-1 text-label">
        <div className="flex justify-between gap-4">
          <dt className="text-foreground-muted">
            {ASSISTED_DRAFT_COPY.checkStructureLabel}
          </dt>
          <dd className="text-foreground">{CHECK_COPY[checks.structure]}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="text-foreground-muted">
            {ASSISTED_DRAFT_COPY.checkConventionsLabel}
          </dt>
          <dd className="text-foreground">{CHECK_COPY[checks.conventions]}</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="text-foreground-muted">
            {ASSISTED_DRAFT_COPY.checkReuseLabel}
          </dt>
          <dd className="text-foreground">{CHECK_COPY[checks.reuse]}</dd>
        </div>
      </dl>
    </section>
  );
}

function CandidateFigure({
  candidate,
}: Readonly<{ candidate: AssistedDraftCandidateV1 }>) {
  const [failed, setFailed] = useState(false);

  if (candidate.render.kind === 'unavailable' || failed) {
    return (
      <div
        aria-label={ASSISTED_DRAFT_COPY.renderUnavailable}
        className="flex aspect-video items-center justify-center rounded-lg border border-dashed border-border bg-bg text-label text-foreground-muted"
        role="img"
      >
        {ASSISTED_DRAFT_COPY.renderUnavailable}
      </div>
    );
  }

  return (
    <img
      alt={ASSISTED_DRAFT_COPY.renderLabel}
      className="aspect-video w-full rounded-lg border border-border bg-bg object-contain"
      onError={() => setFailed(true)}
      src={candidate.render.dataUrl}
    />
  );
}

function StartNewDraft({
  onAction,
}: Readonly<{ onAction: (action: AssistedDraftActionV1) => void }>) {
  return (
    <div className="space-y-2">
      <p className="text-label text-foreground-muted">
        {ASSISTED_DRAFT_COPY.newDraftHint}
      </p>
      <Button onClick={() => onAction({ kind: 'new-draft-requested' })}>
        {ASSISTED_DRAFT_COPY.startNewAction}
      </Button>
    </div>
  );
}

/**
 * The attended assisted-draft surface.
 *
 * Presentational by construction: state in, actions out. It renders exactly one candidate because
 * `AssistedDraftStateV1` can hold exactly one — there is no list to map over, so a portfolio cannot
 * be introduced here without changing the state type first (BA-3).
 */
export function AssistedDraftPanel({
  state,
  onAction,
}: Readonly<{
  state: AssistedDraftStateV1;
  onAction: (action: AssistedDraftActionV1) => void;
}>) {
  let content: React.ReactNode;

  switch (state.kind) {
    case 'checking':
      content = (
        <p className="text-title text-foreground-muted" role="status">
          {ASSISTED_DRAFT_COPY.checkingStatus}
        </p>
      );
      break;

    case 'unavailable':
      // Design §2: with no published finalist the surface refuses to generate, honestly, rather than
      // falling back to a default representation. There is no brief field in this branch at all.
      content = (
        <section className="space-y-2" role="status">
          <h2 className="text-title font-medium text-foreground">
            {ASSISTED_DRAFT_COPY.unavailableTitle}
          </h2>
          <p className="text-label text-foreground-muted">
            {ASSISTED_DRAFT_COPY.unavailableBody}
          </p>
        </section>
      );
      break;

    case 'brief':
      content = (
        <BriefForm
          onAction={onAction}
          repeatRefused={state.repeatRefused}
          retentionConsented={state.retentionConsented}
        />
      );
      break;

    case 'generating':
      content = (
        <section className="space-y-2">
          <h2 className="text-title font-medium text-foreground">
            {ASSISTED_DRAFT_COPY.generatingTitle}
          </h2>
          {/* One line, reflecting a stage that is actually running — or a neutral line when none is
              observable. No progress bar: a percentage nobody measures is the fabricated progress
              §21 forbids. */}
          <p className="text-label text-foreground-muted" role="status">
            {state.observedStage === null
              ? ASSISTED_DRAFT_COPY.stageUnknown
              : STAGE_COPY[state.observedStage]}
          </p>
        </section>
      );
      break;

    case 'attest':
      content = (
        <section className="space-y-4">
          <h2 className="text-title font-medium text-foreground">
            {ASSISTED_DRAFT_COPY.attestTitle}
          </h2>
          <p className="text-label text-foreground-muted">
            {ASSISTED_DRAFT_COPY.attestBody}
          </p>
          <section className="space-y-1">
            <h3 className="text-section-label font-medium text-foreground-secondary">
              {ASSISTED_DRAFT_COPY.attestBriefLabel}
            </h3>
            <p className="text-label text-foreground">{state.brief}</p>
          </section>
          <CandidateFigure candidate={state.candidate} />
          <ChecksList checks={state.candidate.checks} />
          {state.commitInFlight ? (
            <p className="text-label text-foreground-muted" role="status">
              {ASSISTED_DRAFT_COPY.committingStatus}
            </p>
          ) : (
            <div className="flex gap-2">
              <Button
                onClick={() =>
                  onAction({
                    kind: 'placement-requested',
                    // The hash travels WITH the decision: what authorizes the placement is the
                    // render this view was built from, not whatever the candidate holds by then.
                    canonicalRenderHash: state.candidate.canonicalRenderHash,
                  })
                }
                variant="primary"
              >
                {ASSISTED_DRAFT_COPY.commitAction}
              </Button>
              <Button onClick={() => onAction({ kind: 'draft-declined' })}>
                {ASSISTED_DRAFT_COPY.declineAction}
              </Button>
            </div>
          )}
        </section>
      );
      break;

    case 'committed':
      content = (
        <section className="space-y-4">
          <h2 className="text-title font-medium text-foreground">
            {ASSISTED_DRAFT_COPY.committedTitle}
          </h2>
          <p className="text-label text-foreground-muted">
            {ASSISTED_DRAFT_COPY.committedBody}
          </p>
          <StartNewDraft onAction={onAction} />
        </section>
      );
      break;

    case 'rejected':
      // Design §4: "with the reason, in the user's terms, and no second candidate offered." The only
      // action offered is a NEW draft, and the reducer refuses it if the description has not changed.
      content = (
        <section className="space-y-4">
          <h2 className="text-title font-medium text-foreground">
            {ASSISTED_DRAFT_COPY.rejectedTitle}
          </h2>
          <p className="text-label text-foreground-muted" role="alert">
            {REJECTION_COPY[state.reason]}
          </p>
          <StartNewDraft onAction={onAction} />
        </section>
      );
      break;

    default:
      return assertNever(state);
  }

  return (
    <main
      aria-labelledby="assisted-draft-title"
      className="min-h-screen bg-bg px-6 py-12 text-foreground"
      data-development-surface={ASSISTED_DRAFT_DEV_MARKER}
    >
      <div className="mx-auto max-w-2xl space-y-8">
        <header className="border-l-2 border-primary pl-4">
          <h1
            className="font-display text-display font-medium leading-tight"
            id="assisted-draft-title"
          >
            {ASSISTED_DRAFT_COPY.surfaceTitle}
          </h1>
          <p className="mt-3 text-title leading-relaxed text-foreground-secondary">
            {ASSISTED_DRAFT_COPY.surfaceIntro}
          </p>
        </header>
        <Panel className="space-y-5 border border-border bg-bg/60">
          {content}
        </Panel>
      </div>
    </main>
  );
}
