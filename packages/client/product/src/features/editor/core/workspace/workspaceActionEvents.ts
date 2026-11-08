import type { WorkspaceDoc } from '@repo/workspace';

export interface ProductActionEvent {
  readonly id: object;
  readonly label: string;
  readonly operationId?: string;
  readonly phase: 'started' | 'committed' | 'failed';
}

type Listener = (event: ProductActionEvent) => void;
const listeners = new WeakMap<WorkspaceDoc, Set<Listener>>();

/** Local authored action boundaries, excluding hydration, remote writes and undo. */
export function observeWorkspaceActions(
  doc: WorkspaceDoc,
  listener: Listener,
): () => void {
  const group = listeners.get(doc) ?? new Set<Listener>();
  listeners.set(doc, group);
  group.add(listener);
  return () => {
    group.delete(listener);
    if (group.size === 0) listeners.delete(doc);
  };
}

export function publishWorkspaceAction(
  doc: WorkspaceDoc,
  event: ProductActionEvent,
): void {
  for (const listener of listeners.get(doc) ?? []) {
    try {
      listener(event);
    } catch {
      // An observer must never turn a successful edit into a failed operation.
      console.error('Workspace action observer failed');
    }
  }
}
