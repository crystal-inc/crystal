/**
 * The undo label of each agent-authored step, keyed by the canonical row it landed as.
 *
 * The design-agent runtime publishes a step's label as soon as it knows the row's
 * `serverSequence`; the realtime client reads it when it applies that row, so the undo entry
 * says what the step did. The row usually arrives on the workspace socket BEFORE the run's
 * event stream names it, so a row applied without its label reads `'Agent'` until the label is
 * published — the client waits for it through `whenAgentStepLabelPublished` and relabels.
 *
 * Owner: this module, for the process lifetime. Validity: a label never changes once its row
 * exists. Capacity: the oldest entry is evicted past `MAX_LABELS`, so a long session cannot
 * grow it without bound — an evicted step only falls back to the default label.
 */

const MAX_LABELS = 10_000;
export const DEFAULT_AGENT_STEP_LABEL = 'Agent';
const labels = new Map<string, string>();
/**
 * One-shot listeners waiting for a label. A listener registry, not a cache: each entry is
 * removed when its label is published or when its registrant unsubscribes.
 */
const waiting = new Map<string, Set<(label: string) => void>>();

const key = (documentId: string, serverSequence: number): string =>
  `${documentId}\u0000${serverSequence}`;

export function publishAgentStepLabel(
  documentId: string,
  serverSequence: number,
  label: string,
): void {
  const entry = key(documentId, serverSequence);
  labels.delete(entry);
  labels.set(entry, label);
  if (labels.size > MAX_LABELS) {
    const oldest = labels.keys().next().value;
    if (oldest !== undefined) labels.delete(oldest);
  }
  const listeners = waiting.get(entry);
  if (!listeners) return;
  waiting.delete(entry);
  for (const listener of listeners) listener(label);
}

/**
 * Calls `listener` once, when the label of this row is next published. Returns the
 * unsubscribe; call it if the label is no longer wanted.
 */
export function whenAgentStepLabelPublished(
  documentId: string,
  serverSequence: number,
  listener: (label: string) => void,
): () => void {
  const entry = key(documentId, serverSequence);
  let listeners = waiting.get(entry);
  if (!listeners) {
    listeners = new Set();
    waiting.set(entry, listeners);
  }
  listeners.add(listener);
  return () => {
    const current = waiting.get(entry);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) waiting.delete(entry);
  };
}

export function agentStepLabel(
  documentId: string,
  serverSequence: number,
): string {
  return (
    labels.get(key(documentId, serverSequence)) ?? DEFAULT_AGENT_STEP_LABEL
  );
}
