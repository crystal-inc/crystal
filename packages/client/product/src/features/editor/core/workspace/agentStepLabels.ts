/**
 * The undo label of each agent-authored step, keyed by the canonical row it landed as.
 *
 * The design-agent runtime publishes a step's label as soon as it knows the row's
 * `serverSequence`; the realtime client reads it when it applies that row, so the undo entry
 * says what the step did. A row applied before (or without) its label reads `'Agent'`.
 *
 * Owner: this module, for the process lifetime. Validity: a label never changes once its row
 * exists. Capacity: the oldest entry is evicted past `MAX_LABELS`, so a long session cannot
 * grow it without bound — an evicted step only falls back to the default label.
 */

const MAX_LABELS = 10_000;
const DEFAULT_LABEL = 'Agent';
const labels = new Map<string, string>();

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
}

export function agentStepLabel(
  documentId: string,
  serverSequence: number,
): string {
  return labels.get(key(documentId, serverSequence)) ?? DEFAULT_LABEL;
}
