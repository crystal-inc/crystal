import { eventIterator, oc } from '@orpc/contract';
import { FrontierDraftProjectionEventSchema } from '@repo/api-contracts';
import { z } from 'zod';

/**
 * The client's own view of the live draft stream.
 *
 * The public projection schema in `@repo/api-contracts` is the shared subset of the server's richer
 * event vocabulary. Server-only progress details are stripped here, while every field the live run
 * uses for ordering and ownership comes from the same runtime schema on both sides.
 */

/**
 * What a client can read off the wire.
 *
 * `z.object` strips unknown keys by default, which is the mechanism that makes this a subset rather
 * than a restatement — but the gateway rebuilds each event explicitly anyway, so the drop is visible
 * in code and not a property of a zod default.
 *
 * Revision payloads are checked for PRESENCE and nothing else, and those are two separate
 * decisions:
 *
 * Their SHAPES are not second-guessed here because the applier owns them — `parseCandidateOperations`
 * and the resource-bundle decoder in `@repo/workspace` validate them where they are used, and a
 * second opinion at this boundary could only be wrong in a way that rejects a candidate the applier
 * would have accepted.
 *
 * Their PRESENCE is this boundary's job, and requiring it does not violate the subset rule: the
 * server guarantees operations, snapshot and resources on every revision, plus
 * diagnostics on every revision. `z.unknown()` cannot express that — verified against this repo's
 * zod (3.25.76), an object key holding `z.unknown()` parses when the key is absent — hence
 * `z.custom`. The test is `!== undefined` rather than `!= null`, because `null` is a legitimate
 * payload and rejecting it would be this schema inventing a requirement about content it does not
 * read.
 */
export const DraftViewEventSchema = FrontierDraftProjectionEventSchema;

export type CandidateRevisionV1 = Readonly<{
  kind: 'candidate-revision';
  runId: string;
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
      sections: readonly Readonly<{ id: string; intent: string }>[];
    }>
  | Readonly<{ kind: 'section-complete'; sectionId: string }>
  | CandidateRevisionV1
  | CandidateReadyV1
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
      .output(eventIterator(DraftViewEventSchema)),
  },
};
