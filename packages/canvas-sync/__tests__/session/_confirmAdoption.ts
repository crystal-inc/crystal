/**
 * Answer the one question a first pairing may now ask, the way a person would.
 *
 * A `file.pair` whose mode would REMOVE content from the open Crystal document
 * is answered `file.proposed` and held: no pairing, no record, no write, until
 * somebody in Crystal confirms it. Every suite that pairs a client against a
 * document that already holds something therefore has a decision in the middle
 * of it now.
 *
 * This is deliberately not a bypass. It presses the button — `decideAdoption`,
 * the same call the panel makes — so the tests below go through the confirmed
 * path rather than around it, and a change that broke confirmation would break
 * them. What it hides is only the mechanics of finding the proposal and
 * collecting the frames that were PUSHED afterwards rather than returned, which
 * is bookkeeping every one of those suites would otherwise spell out.
 *
 * A suite about the gate itself does not use this: it reads `proposals()` and
 * decides for itself, which is the point of the gate having its own suite.
 */

import type { HostMessage, PageAdoption } from '../../src/protocol';
import type { CanvasSyncProposal } from '../../src/session';

/** The two session members this needs, so a harness can satisfy it structurally. */
export interface AdoptionConfirmer {
  proposals(): readonly CanvasSyncProposal[];
  decideAdoption(proposalId: string, mode: PageAdoption | null): Promise<void>;
}

/**
 * Pass the replies to a `file.pair` through, confirming one if it was held.
 *
 * `pushed` is the LIVE array the harness's `send` appends to — the frames a
 * confirmed pairing produces are pushed rather than returned, because the frame
 * they answer was replied to long ago. Everything appended while the decision
 * ran is what the caller would have received had nothing been held.
 */
export async function confirmPending(
  sync: AdoptionConfirmer,
  replies: readonly HostMessage[],
  pushed: readonly HostMessage[],
  mode?: PageAdoption,
): Promise<readonly HostMessage[]> {
  if (!replies.some((reply) => reply.kind === 'file.proposed')) return replies;
  const proposal = sync.proposals()[0];
  if (proposal === undefined) return replies;
  const mark = pushed.length;
  await sync.decideAdoption(proposal.proposalId, mode ?? proposal.requested);
  return pushed.slice(mark);
}
