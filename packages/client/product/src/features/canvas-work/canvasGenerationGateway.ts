import { createORPCClient } from '@orpc/client';
import type { ContractRouterClient } from '@orpc/contract';
import {
  FrontierDraftProjectionEventSchema,
  FrontierDraftRunEventEnvelopeSchema,
} from '@repo/api-contracts';
import type { z } from 'zod';
import { rpcLink } from '@/shared/api/rpcLink';
import {
  canvasGenerationContract,
  type CanvasGenerationGateway,
  type CanvasGenerationTransport,
  type CanvasGenerationEvent,
} from './canvasGenerationContract';

const FAILED: CanvasGenerationEvent = { kind: 'failed' };

/**
 * Did this event fail to parse because its `kind` is one we do not have, rather than because a kind
 * we DO have arrived misshapen?
 *
 * Verified against this repo's zod (3.25.76): a discriminated union reports an unrecognised
 * discriminant as `invalid_union_discriminator` and never descends into a member, whereas a matched
 * member's own failures come back as `invalid_type` / `custom` with a `path`. So the distinction is
 * already in the error and does not need a second parse to recover.
 */
function unknownEventKind(error: z.ZodError): boolean {
  return error.issues[0]?.code === 'invalid_union_discriminator';
}

/**
 * Rebuild the event the product carries from the event that arrived.
 *
 * Written out member by member rather than passing the parsed value along, so that every field the
 * client does NOT carry is dropped by a line of code someone can read — not by zod's default
 * unknown-key policy, which would drop them just as effectively and just as invisibly.
 */
function toCanvasGenerationEvent(
  parsed: z.infer<typeof FrontierDraftProjectionEventSchema>,
): CanvasGenerationEvent {
  const identity = {
    runId: parsed.runId,
    seq: parsed.seq,
    itemId: parsed.itemId,
  };
  switch (parsed.kind) {
    case 'planned':
      return {
        ...identity,
        kind: 'planned',
        provenance: 'host',
        sections: parsed.sections.map((section) => ({
          id: section.id,
          intent: section.intent,
        })),
      };
    case 'section-complete':
      return {
        ...identity,
        kind: 'section-complete',
        provenance: 'host',
        sectionId: parsed.sectionId,
      };
    case 'model-message':
      return {
        ...identity,
        kind: 'model-message',
        contentKind: parsed.contentKind,
        provenance: 'model',
        messageId: parsed.messageId,
        phase: parsed.phase,
        text: parsed.text,
        ...(parsed.sectionId === undefined
          ? {}
          : { sectionId: parsed.sectionId }),
        ...(parsed.attemptId === undefined
          ? {}
          : { attemptId: parsed.attemptId }),
      };
    case 'activity':
      return {
        ...identity,
        kind: 'activity',
        provenance: 'host',
        activityId: parsed.activityId,
        phase: parsed.phase,
        label: parsed.label,
        ...(parsed.sectionId === undefined
          ? {}
          : { sectionId: parsed.sectionId }),
        ...(parsed.attemptId === undefined
          ? {}
          : { attemptId: parsed.attemptId }),
      };
    case 'model-output-ended':
      return {
        ...identity,
        kind: 'model-output-ended',
        provenance: 'host',
      };
    case 'candidate-revision':
      return {
        ...identity,
        kind: 'candidate-revision',
        provenance: 'model',
        candidateId: parsed.candidateId,
        revision: parsed.revision,
        baseRevision: parsed.baseRevision,
        sourceHash: parsed.sourceHash,
        revisionDigest: parsed.revisionDigest,
        plannedSectionCount: parsed.plannedSectionCount,
        sectionPreviews: parsed.sectionPreviews.map((preview) => ({
          ...preview,
        })),
        rootIds: parsed.rootIds,
        operations: parsed.operations,
        snapshot: parsed.snapshot,
        resources: parsed.resources,
        diagnostics: parsed.diagnostics,
      };
    case 'candidate-ready':
      return {
        ...identity,
        kind: 'candidate-ready',
        provenance: 'host',
        candidateId: parsed.candidateId,
        revision: parsed.revision,
        revisionDigest: parsed.revisionDigest,
      };
    case 'failed':
    case 'cancelled':
      return { ...identity, kind: parsed.kind, provenance: 'host' };
    case 'partial':
      return {
        ...identity,
        kind: 'partial',
        provenance: 'host',
        droppedSectionIds: parsed.droppedSectionIds,
      };
  }
}

async function* streamCanvasGeneration(
  transport: CanvasGenerationTransport,
  prompt: string,
  model: string,
  signal: AbortSignal,
): AsyncGenerator<CanvasGenerationEvent> {
  let iterator: AsyncIterator<unknown>;
  try {
    const stream = await transport.generate(prompt, model, signal);
    iterator = stream[Symbol.asyncIterator]();
  } catch (error) {
    // The abort case comes FIRST, because it is the likeliest one here: oRPC awaits the fetch before
    // it hands back an iterator, so a user who cancels between pressing generate and the first SSE
    // event — a long window on a generation this slow — rejects `transport.generate` rather than
    // interrupting the loop below. An already-aborted signal (React's StrictMode remount) lands here
    // too. Neither is a failed canvas generation, and saying so would be the surface inventing a problem — nor
    // is it worth a warning, which is why the log sits below the check rather than above it.
    if (signal.aborted) return;
    // Everything else — a 403, a dead server — is the same fact as a stream that died: no canvas generation. The
    // user is told only that, because the reason is not theirs to act on; but it has to reach the
    // console, or a whole vertical fails with no evidence anywhere that it ran.
    console.warn('Canvas generation could not open its stream', error);
    yield FAILED;
    return;
  }

  try {
    while (!signal.aborted) {
      const next = await iterator.next();
      if (next.done === true) return;
      const parsed = FrontierDraftProjectionEventSchema.safeParse(next.value);
      if (!parsed.success) {
        // Two different facts, and zod tells them apart for free. A kind this client has never heard
        // of is an ADDITIVE server change: client and server ship independently — the server lives in
        // a private repo on its own deploy, and a web session outlives both — so ending the stream
        // here would let a new event kind regress every already-loaded client. Skip it.
        //
        // Anything else is a kind we DO know whose shape has moved, and that must never go silent:
        // continuing would leave the surface waiting for a candidate it would no longer recognise if
        // it arrived.
        if (unknownEventKind(parsed.error)) {
          const envelope = FrontierDraftRunEventEnvelopeSchema.safeParse(
            next.value,
          );
          if (envelope.success) {
            yield { ...envelope.data, kind: 'unsupported' };
          }
          continue;
        }
        // The `ZodError` is the ONLY description of which field violated the shared projection
        // contract. Dropping it would turn a precise protocol failure into an unexplained canvas generation
        // failure.
        console.warn(
          'Canvas generation received a known event whose shape it no longer recognises',
          parsed.error,
        );
        yield FAILED;
        return;
      }
      yield toCanvasGenerationEvent(parsed.data);
    }
  } catch (error) {
    // An aborted request surfaces as a throw from the transport. The user cancelled; reporting that
    // back to them as a failed canvas generation would be the surface inventing a problem.
    if (signal.aborted) return;
    console.warn('Canvas generation stream ended in an error', error);
    yield FAILED;
  } finally {
    // Reached on abort, on an early return, and when the consumer abandons the generator at a
    // `yield` — so the underlying stream is closed rather than left open behind nobody. A close path
    // that throws is swallowed: it would otherwise surface at the consumer's `break`, masking the
    // outcome this generator had already decided on.
    try {
      await iterator.return?.(undefined);
    } catch (error) {
      // How badly the stream closes changes nothing the consumer can act on, so this is never
      // rethrown — but on a run nobody cancelled it is still an anomaly, and the console is the
      // only place it can be seen. A cancelled run closing roughly is ordinary and stays quiet.
      if (!signal.aborted) {
        console.warn('Canvas generation stream did not close cleanly', error);
      }
    }
  }
}

type CanvasGenerationClient = ContractRouterClient<
  typeof canvasGenerationContract
>;

export function createRpcCanvasGenerationTransport(
  client: CanvasGenerationClient = createORPCClient(rpcLink),
): CanvasGenerationTransport {
  return {
    generate: (prompt, model, signal) =>
      client.frontierDraft.generate({ prompt, model }, { signal }),
  };
}

export function createCanvasGenerationGateway(
  transport: CanvasGenerationTransport = createRpcCanvasGenerationTransport(),
): CanvasGenerationGateway {
  return {
    generate: (prompt, model, signal) =>
      streamCanvasGeneration(transport, prompt, model, signal),
  };
}
