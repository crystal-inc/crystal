import { eventIterator, oc } from '@orpc/contract';
import { FrontierDraftProjectionEventSchema } from '@repo/api-contracts';
import { z } from 'zod';

export type DraftRunEventEnvelopeV1<
  Provenance extends 'model' | 'host' = 'model' | 'host',
> = Readonly<{
  runId: string;
  seq: number;
  itemId: string;
  provenance: Provenance;
}>;

type DraftRunEventV1<
  Provenance extends 'model' | 'host',
  Payload extends object,
> = DraftRunEventEnvelopeV1<Provenance> & Readonly<Payload>;

export type CandidateRevisionV1 = DraftRunEventV1<'model', {
  kind: 'candidate-revision';
  candidateId: string;
  revision: number;
  baseRevision: number | null;
  sourceHash: string;
  revisionDigest: string;
  plannedSectionCount?: number;
  sectionPreviews?: readonly CandidateSectionPreviewV1[];
  rootIds: readonly string[];
  operations: unknown;
  snapshot: unknown;
  resources: unknown;
  diagnostics: unknown;
}>;

export type CandidateSectionPreviewV1 = Readonly<{
  sectionId: string;
  ordinal: number;
  attemptId: string;
  fragmentHash: string;
  rootNodeId: string;
  sectionComplete: boolean;
}>;

export type CandidateReadyV1 = DraftRunEventV1<'host', {
  kind: 'candidate-ready';
  candidateId: string;
  revision: number;
  revisionDigest: string;
}>;

/**
 * A draft run, as the product sees it.
 *
 * `failed` carries no stage. The server distinguishes four and logs them; to a user they are one
 * fact — the draft could not be produced — and the other three would describe the generation
 * programme rather than their document. This is the same reasoning `assisted-draft/contracts.ts`
 * gives for its stageless `unavailable`.
 */
export type DraftViewEventV1 =
  | DraftRunEventV1<'host', {
      kind: 'planned';
      sections: readonly Readonly<{ id: string; intent: string }>[];
    }>
  | DraftRunEventV1<'host', {
      kind: 'section-complete';
      sectionId: string;
    }>
  | DraftRunEventV1<'model', {
      kind: 'model-message';
      contentKind: 'assistant-text';
      messageId: string;
      phase: 'delta' | 'complete';
      text: string;
      sectionId?: string;
      attemptId?: string;
    }>
  | DraftRunEventV1<'host', {
      kind: 'activity';
      activityId: string;
      phase: 'started' | 'completed';
      label: string;
      sectionId?: string;
      attemptId?: string;
    }>
  | DraftRunEventV1<'host', {
      kind: 'model-output-ended';
    }>
  | CandidateRevisionV1
  | CandidateReadyV1
  | DraftRunEventV1<'host', {
      kind: 'failed' | 'cancelled';
    }>
  | DraftRunEventV1<'host', {
      kind: 'partial';
      droppedSectionIds: readonly string[];
    }>
  | DraftRunEventV1<'model' | 'host', {
      kind: 'unsupported';
    }>
  | Readonly<{ kind: 'failed' }>;

/**
 * The transport seam.
 *
 * Narrow on purpose: a prompt, stable model id, and signal in, a stream of not-yet-trusted values
 * out. Keeping oRPC
 * on the far side of this interface is what lets the gateway's tests drive the mapping and the
 * cancellation without a server, a fetch, or an SSE parser.
 */
export interface DraftTransportV1 {
  generate(
    prompt: string,
    model: string,
    signal: AbortSignal,
  ): Promise<AsyncIterable<unknown>>;
}

export interface DraftGatewayV1 {
  generate(
    prompt: string,
    model: string,
    signal: AbortSignal,
  ): AsyncIterable<DraftViewEventV1>;
}

/**
 * The client's mirror of the ONE route it calls, declared locally so `@orpc/client` owns the wire
 * encoding — SSE framing, abort propagation, error events — instead of this package hand-parsing it.
 *
 * The nesting key is load-bearing: oRPC derives the wire path from the router key, so
 * `frontierDraft.generate` is what puts the call on `/rpc/frontierDraft/generate`, which is where
 * `main/router.ts` mounts the server's own contract.
 *
 * The input schema states no bound. The server's does, and it is the one that runs; a bound restated
 * here could only disagree with it.
 */
export const liveDraftContract = {
  frontierDraft: {
    generate: oc
      .input(z.object({ prompt: z.string(), model: z.string() }))
      .output(eventIterator(FrontierDraftProjectionEventSchema)),
  },
};
