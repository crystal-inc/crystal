import { eventIterator, oc } from '@orpc/contract';
import { FrontierDraftProjectionEventSchema } from '@repo/api-contracts';
import { z } from 'zod';

export type CandidateRevisionV1 = Readonly<{
  kind: 'candidate-revision';
  runId: string;
  seq: number;
  itemId: string;
  provenance: 'model';
  candidateId: string;
  revision: number;
  baseRevision: number | null;
  sourceHash: string;
  revisionDigest: string;
  rootIds: readonly string[];
  operations: unknown;
  snapshot: unknown;
  resources: unknown;
  diagnostics: unknown;
}>;

export type CandidateReadyV1 = Readonly<{
  kind: 'candidate-ready';
  runId: string;
  seq: number;
  itemId: string;
  provenance: 'host';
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
  | Readonly<{
      kind: 'planned';
      runId: string;
      seq: number;
      itemId: string;
      provenance: 'host';
      sections: readonly Readonly<{ id: string; intent: string }>[];
    }>
  | Readonly<{
      kind: 'section-complete';
      runId: string;
      seq: number;
      itemId: string;
      provenance: 'host';
      sectionId: string;
    }>
  | Readonly<{
      kind: 'model-message';
      contentKind: 'assistant-text';
      runId: string;
      seq: number;
      itemId: string;
      provenance: 'model';
      messageId: string;
      phase: 'delta' | 'complete';
      text: string;
      sectionId?: string;
      attemptId?: string;
    }>
  | Readonly<{
      kind: 'activity';
      runId: string;
      seq: number;
      itemId: string;
      provenance: 'host';
      activityId: string;
      phase: 'started' | 'completed';
      label: string;
      sectionId?: string;
      attemptId?: string;
    }>
  | CandidateRevisionV1
  | CandidateReadyV1
  | Readonly<{
      kind: 'failed' | 'cancelled';
      runId: string;
      seq: number;
      itemId: string;
      provenance: 'host';
    }>
  | Readonly<{
      kind: 'partial';
      runId: string;
      seq: number;
      itemId: string;
      provenance: 'host';
      droppedSectionIds: readonly string[];
    }>
  | Readonly<{
      kind: 'unsupported';
      runId: string;
      seq: number;
      itemId: string;
      provenance: 'model' | 'host';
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
