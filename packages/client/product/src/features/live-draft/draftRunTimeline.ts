import type { DraftViewEventV1 } from './contract';

export type DraftRunEventV1 = Extract<
  DraftViewEventV1,
  { readonly runId: string }
>;

export type DraftTimelineItemV1 = Readonly<{
  itemId: string;
  seq: number;
  kind: 'message' | 'activity' | 'section' | 'artifact' | 'terminal';
  provenance: 'model' | 'host';
  status: 'active' | 'complete' | 'failed' | 'cancelled';
  text: string;
  sectionId?: string;
  attemptId?: string;
  revision?: number;
}>;

export type DraftRunIngressErrorCode = 'sequence-gap' | 'cross-run-event';

export class DraftRunIngressError extends Error {
  readonly code: DraftRunIngressErrorCode;

  constructor(code: DraftRunIngressErrorCode) {
    super(`Draft run ingress failed: ${code}`);
    this.name = 'DraftRunIngressError';
    this.code = code;
  }
}

export interface DraftRunIngressV1 {
  accept(event: DraftRunEventV1): 'accepted' | 'rejected';
}

/** One provider-neutral order check before events are dispatched to presentation lanes. */
export function createDraftRunIngress(): DraftRunIngressV1 {
  let runId: string | null = null;
  let lastSeq = 0;

  return {
    accept(event: DraftRunEventV1): 'accepted' | 'rejected' {
      if (runId === null) runId = event.runId;
      else if (event.runId !== runId) {
        throw new DraftRunIngressError('cross-run-event');
      }

      if (event.seq <= lastSeq) return 'rejected';
      if (event.seq !== lastSeq + 1) {
        throw new DraftRunIngressError('sequence-gap');
      }
      lastSeq = event.seq;
      return 'accepted';
    },
  };
}

function replaceItem(
  timeline: readonly DraftTimelineItemV1[],
  item: DraftTimelineItemV1,
): readonly DraftTimelineItemV1[] {
  const index = timeline.findIndex(({ itemId }) => itemId === item.itemId);
  if (index < 0) return Object.freeze([...timeline, Object.freeze(item)]);
  return Object.freeze(
    timeline.map((current, currentIndex) =>
      currentIndex === index ? Object.freeze(item) : current,
    ),
  );
}

function reconcileActiveLifecycleItems(
  timeline: readonly DraftTimelineItemV1[],
  status: Exclude<DraftTimelineItemV1['status'], 'active'>,
  scope: 'model' | 'all',
): readonly DraftTimelineItemV1[] {
  let changed = false;
  const reconciled = timeline.map((item) => {
    const inScope =
      item.status === 'active' &&
      (item.kind === 'message' || item.kind === 'activity') &&
      (scope === 'all' || item.provenance === 'model');
    if (!inScope) return item;
    changed = true;
    return Object.freeze({ ...item, status });
  });
  return changed ? Object.freeze(reconciled) : timeline;
}

/** Reduce accepted events into stable lifecycle items rather than a second event pipeline. */
export function reduceDraftTimeline(
  timeline: readonly DraftTimelineItemV1[],
  event: DraftRunEventV1,
): readonly DraftTimelineItemV1[] {
  const base = {
    itemId: event.itemId,
    seq: event.seq,
    provenance: event.provenance,
  } as const;

  switch (event.kind) {
    case 'planned':
      return replaceItem(timeline, {
        ...base,
        kind: 'activity',
        status: 'complete',
        text: 'Planned the design',
      });
    case 'section-complete':
      return replaceItem(timeline, {
        ...base,
        kind: 'section',
        status: 'complete',
        text: `Completed section ${event.sectionId}`,
        sectionId: event.sectionId,
      });
    case 'model-message': {
      const previous = timeline.find(({ itemId }) => itemId === event.itemId);
      return replaceItem(timeline, {
        ...base,
        kind: 'message',
        status: event.phase === 'complete' ? 'complete' : 'active',
        text: `${previous?.kind === 'message' ? previous.text : ''}${event.text}`,
        ...(event.sectionId === undefined
          ? {}
          : { sectionId: event.sectionId }),
        ...(event.attemptId === undefined
          ? {}
          : { attemptId: event.attemptId }),
      });
    }
    case 'activity':
      return replaceItem(timeline, {
        ...base,
        kind: 'activity',
        status: event.phase === 'completed' ? 'complete' : 'active',
        text: event.label,
        ...(event.sectionId === undefined
          ? {}
          : { sectionId: event.sectionId }),
        ...(event.attemptId === undefined
          ? {}
          : { attemptId: event.attemptId }),
      });
    case 'candidate-revision':
      return replaceItem(timeline, {
        ...base,
        kind: 'artifact',
        status: 'active',
        text: 'Updated the canvas draft',
        revision: event.revision,
      });
    case 'candidate-ready':
      return replaceItem(reconcileActiveLifecycleItems(timeline, 'complete', 'all'), {
        ...base,
        kind: 'terminal',
        status: 'complete',
        text: 'Draft ready',
        revision: event.revision,
      });
    case 'failed':
      return replaceItem(reconcileActiveLifecycleItems(timeline, 'failed', 'all'), {
        ...base,
        kind: 'terminal',
        status: 'failed',
        text: 'Draft failed',
      });
    case 'cancelled':
      return replaceItem(reconcileActiveLifecycleItems(timeline, 'cancelled', 'all'), {
        ...base,
        kind: 'terminal',
        status: 'cancelled',
        text: 'Draft cancelled',
      });
    case 'partial':
      return replaceItem(timeline, {
        ...base,
        kind: 'activity',
        status: 'failed',
        text: 'Some planned sections could not be produced',
      });
    case 'unsupported':
      return timeline;
    case 'model-output-ended':
      return reconcileActiveLifecycleItems(timeline, 'complete', 'model');
  }
}
