import { createORPCClient } from '@orpc/client';
import type { ContractRouterClient } from '@orpc/contract';
import type { z } from 'zod';
import { rpcLink } from '@/shared/api/rpcLink';
import {
  DraftViewEventSchema,
  liveDraftContract,
  type DraftGatewayV1,
  type DraftTransportV1,
  type DraftViewEventV1,
} from './contract';

const FAILED: DraftViewEventV1 = Object.freeze({ kind: 'failed' });

/**
 * Rebuild the event the product carries from the event that arrived.
 *
 * Written out member by member rather than passing the parsed value along, so that every field the
 * client does NOT carry is dropped by a line of code someone can read — not by zod's default
 * unknown-key policy, which would drop them just as effectively and just as invisibly.
 */
function toDraftViewEvent(
  parsed: z.infer<typeof DraftViewEventSchema>,
): DraftViewEventV1 {
  switch (parsed.kind) {
    case 'planned':
      return {
        kind: 'planned',
        sections: parsed.sections.map((section) => ({
          id: section.id,
          intent: section.intent,
        })),
      };
    case 'section-complete':
      return { kind: 'section-complete', sectionId: parsed.sectionId };
    case 'candidate':
      return {
        kind: 'candidate',
        candidateId: parsed.candidateId,
        rootIds: parsed.rootIds,
        operations: parsed.operations,
        snapshot: parsed.snapshot,
        resources: parsed.resources,
      };
    case 'failed':
      return FAILED;
  }
}

async function* streamDraft(
  transport: DraftTransportV1,
  prompt: string,
  signal: AbortSignal,
): AsyncGenerator<DraftViewEventV1> {
  let iterator: AsyncIterator<unknown>;
  try {
    const stream = await transport.generate(prompt, signal);
    iterator = stream[Symbol.asyncIterator]();
  } catch {
    // A stream that never opened — a 403, a dead server — is the same fact as one that died: no
    // draft. The reason is the operator's to read in the server log, not the user's to act on.
    yield FAILED;
    return;
  }

  try {
    while (!signal.aborted) {
      const next = await iterator.next();
      if (next.done === true) return;
      const parsed = DraftViewEventSchema.safeParse(next.value);
      if (!parsed.success) {
        // An event this client cannot read is one it cannot act on, and continuing would leave the
        // surface waiting for a candidate it would not recognise if it arrived. Skipping instead
        // would make exactly that failure silent.
        yield FAILED;
        return;
      }
      yield toDraftViewEvent(parsed.data);
    }
  } catch {
    // An aborted request surfaces as a throw from the transport. The user cancelled; reporting that
    // back to them as a failed draft would be the surface inventing a problem.
    if (signal.aborted) return;
    yield FAILED;
  } finally {
    // Reached on abort, on an early return, and when the consumer abandons the generator at a
    // `yield` — so the underlying stream is closed rather than left open behind nobody.
    await iterator.return?.(undefined);
  }
}

type LiveDraftClient = ContractRouterClient<typeof liveDraftContract>;

function createRpcDraftTransport(): DraftTransportV1 {
  const client: LiveDraftClient = createORPCClient(rpcLink);
  return {
    generate: (prompt, signal) =>
      client.frontierDraft.generate({ prompt }, { signal }),
  };
}

export function createDraftGateway(
  transport: DraftTransportV1 = createRpcDraftTransport(),
): DraftGatewayV1 {
  return {
    generate: (prompt, signal) => streamDraft(transport, prompt, signal),
  };
}
