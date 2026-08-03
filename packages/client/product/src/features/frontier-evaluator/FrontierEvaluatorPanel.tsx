import { useState } from 'react';
import { Panel } from '@repo/ui-kit/containers/Panel';
import {
  FRONTIER_EVALUATOR_DEV_MARKER,
  type BlindedCandidateViewV1,
  type BlindedRenderViewV1,
  type FrontierEvaluatorViewStateV1,
} from './contracts';

function assertNever(value: never): never {
  throw new Error(`Unhandled frontier evaluator state: ${String(value)}`);
}

function ArtifactFigure({
  render,
}: Readonly<{ render: BlindedRenderViewV1 }>) {
  const [failedDataUrl, setFailedDataUrl] = useState<string | null>(null);
  const isUnavailable =
    render.kind === 'broken' || failedDataUrl === render.dataUrl;

  if (isUnavailable) {
    return (
      <div
        aria-label={`${render.altText}: artifact unavailable`}
        className="flex aspect-video items-center justify-center rounded-lg border border-dashed border-border bg-bg px-4 text-center text-label text-foreground-muted"
        role="img"
      >
        Artifact unavailable
      </div>
    );
  }

  return (
    <img
      alt={render.altText}
      className="aspect-video w-full rounded-lg border border-border bg-bg object-contain"
      onError={() => setFailedDataUrl(render.dataUrl)}
      src={render.dataUrl}
    />
  );
}

function CandidateCard({
  candidate,
  index,
}: Readonly<{ candidate: BlindedCandidateViewV1; index: number }>) {
  const candidateTitleId = `blinded-study-${index}-title`;

  return (
    <article aria-labelledby={candidateTitleId}>
      <Panel className="space-y-5 border border-border bg-bg/60">
        <header className="flex items-start justify-between gap-4 border-b border-border pb-3">
          <div>
            <p className="text-caption font-mono uppercase tracking-[0.16em] text-foreground-muted">
              Blinded study
            </p>
            <h3
              className="mt-1 text-title font-medium text-foreground"
              id={candidateTitleId}
            >
              {candidate.blindLabel}
            </h3>
          </div>
          <span className="shrink-0 rounded-full border border-border bg-surface-hover px-2.5 py-1 text-caption font-medium text-foreground-secondary">
            {candidate.floor.kind === 'not-evaluated'
              ? 'Unqualified · not evaluated'
              : assertNever(candidate.floor.kind)}
          </span>
        </header>

        <div className="grid gap-5 lg:grid-cols-2">
          <section aria-label="Canonical render" className="space-y-2">
            <h4 className="text-section-label font-medium text-foreground-secondary">
              Canonical render
            </h4>
            <ArtifactFigure render={candidate.canonical} />
          </section>
          <section aria-label="Contextual render" className="space-y-2">
            <h4 className="text-section-label font-medium text-foreground-secondary">
              Contextual render
            </h4>
            {candidate.contextual === null ? (
              <div className="flex aspect-video items-center justify-center rounded-lg border border-dashed border-border bg-bg px-4 text-center text-label text-foreground-muted">
                Contextual render unavailable
              </div>
            ) : (
              <ArtifactFigure render={candidate.contextual} />
            )}
          </section>
        </div>
      </Panel>
    </article>
  );
}

export function FrontierEvaluatorPanel({
  state,
}: Readonly<{ state: FrontierEvaluatorViewStateV1 }>) {
  let content: React.ReactNode;

  switch (state.kind) {
    case 'loading':
      content = (
        <p className="text-title text-foreground-muted" role="status">
          Loading blinded candidate renders…
        </p>
      );
      break;
    case 'empty':
      content = (
        <p className="text-title text-foreground-muted" role="status">
          No blinded candidate renders are available.
        </p>
      );
      break;
    case 'error':
      content = (
        <p className="rounded-lg border border-border bg-surface-hover p-3 text-title text-foreground-secondary" role="alert">
          Blinded candidate renders could not be loaded: {state.message}
        </p>
      );
      break;
    case 'ready':
      content = (
        <section aria-labelledby="blinded-studies-title" className="space-y-4">
          <h2
            className="text-section-label font-medium uppercase tracking-[0.12em] text-foreground-muted"
            id="blinded-studies-title"
          >
            Blinded studies
          </h2>
          <div className="space-y-4">
            {state.candidates.map((candidate, index) => (
              <CandidateCard candidate={candidate} index={index} key={candidate.blindLabel} />
            ))}
          </div>
        </section>
      );
      break;
    default:
      return assertNever(state);
  }

  return (
    <main
      aria-labelledby="frontier-evaluator-title"
      className="min-h-screen bg-bg px-6 py-12 text-foreground"
      data-development-surface={FRONTIER_EVALUATOR_DEV_MARKER}
    >
      <div className="mx-auto max-w-6xl space-y-8">
        <header className="max-w-2xl border-l-2 border-primary pl-4">
          <p className="text-caption font-mono uppercase tracking-[0.18em] text-foreground-muted">
            Internal research lab
          </p>
          <h1 className="mt-2 font-display text-display font-medium leading-tight" id="frontier-evaluator-title">
            Frontier blinded evaluator
          </h1>
          <p className="mt-3 text-title leading-relaxed text-foreground-secondary">
            Candidate renders are blinded and unqualified for neutral study. This is a read-only surface.
          </p>
        </header>
        {content}
      </div>
    </main>
  );
}
