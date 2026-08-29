import { describe, expect, it } from 'vitest';
import { createLiveDraftMetrics } from '@/features/live-draft/liveDraftMetrics';

describe('live draft metrics', () => {
  it('records visible milestones and bounded scheduling diagnostics using stable identities only', () => {
    let now = 100;
    const metrics = createLiveDraftMetrics({ now: () => now });
    metrics.recordIdentity({
      runId: 'run-1',
      sectionId: 'section-1',
      attemptId: 'attempt-1',
      artifactId: 'candidate-1',
    });
    metrics.recordLane('textActivity', {
      capacity: 8,
      accepted: 2,
      queued: 1,
      processing: 1,
      visiblyApplied: 0,
      discarded: 0,
      rejected: 0,
      retained: 2,
      oldestQueuedAgeMs: 12,
      state: 'open',
    });
    now = 125;
    metrics.recordFirstTextVisible();
    metrics.recordPhase('projection', 9);
    now = 140;
    metrics.recordCanvasVisible();
    now = 180;
    metrics.recordModelEnded();
    metrics.recordTerminalReconcileMismatch();
    metrics.recordTerminalProjectionFailure();
    now = 215;
    metrics.recordFinalCanvasVisible();

    expect(metrics.snapshot()).toEqual({
      runId: 'run-1',
      sectionIds: ['section-1'],
      attemptIds: ['attempt-1'],
      artifactIds: ['candidate-1'],
      identityOverflow: 0,
      timeToFirstTextVisibleMs: 25,
      timeToFirstCanvasVisibleMs: 40,
      modelEndedToFinalVisibleMs: 35,
      lanes: {
        textActivity: {
          capacity: 8,
          accepted: 2,
          visiblyApplied: 0,
          discarded: 0,
          rejected: 0,
          maxDepth: 1,
          maxRetained: 2,
          maxOldestQueuedAgeMs: 12,
        },
      },
      phases: {
        projection: { count: 1, totalDurationMs: 9, maxDurationMs: 9 },
      },
      previewFrequency: { count: 1, elapsedMs: 115, perSecond: 1000 / 115 },
      terminalReconcileMismatch: true,
      terminalProjectionFailures: 1,
    });
    expect(JSON.stringify(metrics.snapshot())).not.toContain('prompt');
  });
});
