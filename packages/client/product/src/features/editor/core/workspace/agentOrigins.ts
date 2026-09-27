import type { LocalOrigin } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';

/**
 * The transaction origin of an update a design run wrote on behalf of this client's user.
 * Registered with the document's undo manager, so Cmd+Z undoes the run's steps.
 */
export interface AgentOrigin extends LocalOrigin {
  readonly kind: 'agent';
  readonly runId: string;
  label: string;
  readonly host: WorkspaceDoc;
}

// Keyed weakly by the owning document, so a destroyed document releases its origins.
const byDoc = new WeakMap<WorkspaceDoc, Map<string, AgentOrigin>>();

/**
 * ONE origin object per (document, run): Y.UndoManager tracks origins by reference, and one
 * object per run is what keeps a run's entries identifiable on the stack by `runId`.
 *
 * `label` is the one deliberate mutation: it is set to the step's label here, right before the
 * caller applies that step, because `Undo` copies `origin.label` onto the stack item the
 * apply creates.
 */
export function agentOriginFor(
  doc: WorkspaceDoc,
  runId: string,
  label: string,
): AgentOrigin {
  let origins = byDoc.get(doc);
  if (!origins) {
    origins = new Map();
    byDoc.set(doc, origins);
  }
  let origin = origins.get(runId);
  if (!origin) {
    origin = { kind: 'agent', runId, label, host: doc };
    origins.set(runId, origin);
    doc.undo.addTrackedOrigin(origin);
  }
  origin.label = label;
  return origin;
}

export function isAgentOrigin(origin: unknown): origin is AgentOrigin {
  if (typeof origin !== 'object' || origin === null) return false;
  const candidate = origin as { kind?: unknown; runId?: unknown };
  return candidate.kind === 'agent' && typeof candidate.runId === 'string';
}

/** Stops tracking every run origin of `doc`; a later run registers afresh. */
export function releaseAgentOrigins(doc: WorkspaceDoc): void {
  const origins = byDoc.get(doc);
  if (!origins) return;
  for (const origin of origins.values()) doc.undo.removeTrackedOrigin(origin);
  byDoc.delete(doc);
}
