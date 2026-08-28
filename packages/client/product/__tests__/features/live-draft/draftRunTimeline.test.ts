import { describe, expect, it } from 'vitest';
import {
  reduceDraftTimeline,
  type DraftRunEventV1,
  type DraftTimelineItemV1,
} from '@/features/live-draft/draftRunTimeline';

const envelope = <Provenance extends 'model' | 'host'>(
  seq: number,
  itemId: string,
  provenance: Provenance,
) => ({ runId: 'run-1', seq, itemId, provenance }) as const;

function activeTimeline(): readonly DraftTimelineItemV1[] {
  const message = reduceDraftTimeline([], {
    ...envelope(1, 'message-interrupted', 'model'),
    kind: 'model-message',
    contentKind: 'assistant-text',
    messageId: 'message-interrupted',
    phase: 'delta',
    text: 'The provider stopped after this prose.',
    sectionId: 'section-two',
    attemptId: 'attempt-two',
  });
  return reduceDraftTimeline(message, {
    ...envelope(2, 'activity-layout', 'host'),
    kind: 'activity',
    activityId: 'activity-layout',
    phase: 'started',
    label: 'Laying out the partial candidate',
  });
}

function terminal(
  kind: 'candidate-ready' | 'failed' | 'cancelled',
): DraftRunEventV1 {
  if (kind === 'candidate-ready') {
    return {
      ...envelope(4, 'run-1:terminal', 'host'),
      kind,
      candidateId: 'candidate-1',
      revision: 1,
      revisionDigest: `sha256:${'a'.repeat(64)}`,
    };
  }
  return { ...envelope(4, 'run-1:terminal', 'host'), kind };
}

describe('draft run timeline terminal reconciliation', () => {
  it('uses the aggregate output-ended checkpoint to close interrupted model prose', () => {
    const reconciled = reduceDraftTimeline(activeTimeline(), {
      ...envelope(3, 'run-1:activity:model-output-ended', 'host'),
      kind: 'model-output-ended',
    });

    expect(reconciled).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          itemId: 'message-interrupted',
          status: 'complete',
        }),
        expect.objectContaining({
          itemId: 'activity-layout',
          status: 'active',
        }),
      ]),
    );
  });

  it.each([
    ['candidate-ready', 'complete'],
    ['failed', 'failed'],
    ['cancelled', 'cancelled'],
  ] as const)(
    'leaves no active message or activity after %s',
    (kind, expectedStatus) => {
      const reconciled = reduceDraftTimeline(activeTimeline(), terminal(kind));
      const lifecycleItems = reconciled.filter(
        (item) => item.kind === 'message' || item.kind === 'activity',
      );

      expect(lifecycleItems).toHaveLength(2);
      expect(lifecycleItems.every(({ status }) => status === expectedStatus)).toBe(
        true,
      );
    },
  );
});
