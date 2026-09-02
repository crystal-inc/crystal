import { eventIterator, oc } from '@orpc/contract';
import { FrontierDraftProjectionEventSchema } from '@repo/api-contracts';
import { z } from 'zod';

export type CanvasGenerationEventEnvelope<
  Provenance extends 'model' | 'host' = 'model' | 'host',
> = Readonly<{
  runId: string;
  seq: number;
  itemId: string;
  provenance: Provenance;
}>;

type CanvasGenerationRunEvent<
  Provenance extends 'model' | 'host',
  Payload extends object,
> = CanvasGenerationEventEnvelope<Provenance> & Readonly<Payload>;

export type CanvasCandidateSectionPreview = Readonly<{
  sectionId: string;
  ordinal: number;
  attemptId: string;
  fragmentHash: string;
  rootNodeId: string;
  sectionComplete: boolean;
}>;

export type CanvasCandidateRevision = CanvasGenerationRunEvent<
  'model',
  {
    kind: 'candidate-revision';
    candidateId: string;
    revision: number;
    baseRevision: number | null;
    sourceHash: string;
    revisionDigest: string;
    plannedSectionCount: number;
    sectionPreviews: readonly CanvasCandidateSectionPreview[];
    rootIds: readonly string[];
    operations: unknown;
    snapshot: unknown;
    resources: unknown;
    diagnostics: unknown;
  }
>;

export type CanvasCandidateReady = CanvasGenerationRunEvent<
  'host',
  {
    kind: 'candidate-ready';
    candidateId: string;
    revision: number;
    revisionDigest: string;
  }
>;

export type CanvasGenerationEvent =
  | CanvasGenerationRunEvent<
      'host',
      {
        kind: 'planned';
        sections: readonly Readonly<{ id: string; intent: string }>[];
      }
    >
  | CanvasGenerationRunEvent<
      'host',
      {
        kind: 'section-complete';
        sectionId: string;
      }
    >
  | CanvasGenerationRunEvent<
      'model',
      {
        kind: 'model-message';
        contentKind: 'assistant-text';
        messageId: string;
        phase: 'delta' | 'complete';
        text: string;
        sectionId?: string;
        attemptId?: string;
      }
    >
  | CanvasGenerationRunEvent<
      'host',
      {
        kind: 'activity';
        activityId: string;
        phase: 'started' | 'completed';
        label: string;
        sectionId?: string;
        attemptId?: string;
      }
    >
  | CanvasGenerationRunEvent<'host', { kind: 'model-output-ended' }>
  | CanvasCandidateRevision
  | CanvasCandidateReady
  | CanvasGenerationRunEvent<'host', { kind: 'failed' | 'cancelled' }>
  | CanvasGenerationRunEvent<
      'host',
      {
        kind: 'partial';
        droppedSectionIds: readonly string[];
      }
    >
  | CanvasGenerationRunEvent<'model' | 'host', { kind: 'unsupported' }>
  | Readonly<{ kind: 'failed' }>;

export interface CanvasGenerationTransport {
  generate(
    prompt: string,
    model: string,
    signal: AbortSignal,
  ): Promise<AsyncIterable<unknown>>;
}

export interface CanvasGenerationGateway {
  generate(
    prompt: string,
    model: string,
    signal: AbortSignal,
  ): AsyncIterable<CanvasGenerationEvent>;
}

// The private server module still owns this route name until its separate migration.
export const canvasGenerationContract = {
  frontierDraft: {
    generate: oc
      .input(z.object({ prompt: z.string(), model: z.string() }))
      .output(eventIterator(FrontierDraftProjectionEventSchema)),
  },
};
