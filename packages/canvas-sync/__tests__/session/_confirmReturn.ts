/**
 * Answer the question a returning client now asks, the way a person would.
 *
 * A `session.reconnect` binds nothing on its own: Crystal answers
 * `session.returning` and holds the question until somebody there presses. So
 * every suite that reopens a client against a pairing has a decision in the
 * middle of it, exactly as a first pairing that removes content does.
 *
 * Deliberately not a bypass. It presses the button — `decideReturn`, the same
 * call the panel makes — so the suites below go through the pressed path rather
 * than around it, and a change that broke the press would break them. What it
 * hides is only the mechanics of finding the question and collecting the frames
 * that were PUSHED afterwards rather than returned.
 *
 * A suite about the press itself does not use this: it reads `returnRequests()`
 * and decides for itself, which is the point of the press having its own suite.
 */

import type { HostMessage } from '../../src/protocol';
import type { CanvasSyncReturnRequest } from '../../src/session';

/** The two session members this needs, so a harness can satisfy it structurally. */
export interface ReturnConfirmer {
  returnRequests(): readonly CanvasSyncReturnRequest[];
  decideReturn(requestId: string, allow: boolean): Promise<void>;
}

/**
 * Pass the replies to a `session.reconnect` through, pressing yes if one is held.
 *
 * `pushed` is the LIVE array the harness's `send` appends to — the frames a
 * pressed return produces are pushed rather than returned, because the frame
 * they answer was replied to with `session.returning`. Everything appended while
 * the press ran is what the caller would have received had nothing been held.
 */
export async function pressReturn(
  sync: ReturnConfirmer,
  replies: readonly HostMessage[],
  pushed: readonly HostMessage[],
  allow = true,
): Promise<readonly HostMessage[]> {
  if (!replies.some((reply) => reply.kind === 'session.returning')) return replies;
  const request = sync.returnRequests()[0];
  if (request === undefined) return replies;
  const mark = pushed.length;
  await sync.decideReturn(request.requestId, allow);
  return pushed.slice(mark);
}
