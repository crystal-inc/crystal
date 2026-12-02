/**
 * One budget for a tool call, from the outermost process inwards. Each layer
 * waits longer than the layer it forwards to, so the innermost deadline —
 * the relay's, with its "inspect the document" guidance — always answers
 * first, instead of an outer layer timing out with a bare transport error
 * while the editor may still apply the write.
 */
/** How long the relay waits for the editor to answer one call. */
export const HOST_CALL_MS = 60_000;
/** Slack for one hop between two processes on this machine. */
const HOP_SLACK_MS = 10_000;
/** How long the stdio worker waits for the relay. */
export const WORKER_CALL_MS = HOST_CALL_MS + HOP_SLACK_MS;
/** How long the reloadable stdio bridge waits for its worker. */
export const BRIDGE_CALL_MS = WORKER_CALL_MS + HOP_SLACK_MS;

export const CALL_TIMEOUT_MESSAGE = `Crystal did not answer within ${Math.round(HOST_CALL_MS / 1000)} seconds. Inspect the document before repeating a write.`;
