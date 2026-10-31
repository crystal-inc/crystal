import type { CodeProjectReference } from '../code-projects/codeProjectPreviews';
import type {
  CodeProjectLocalInput,
  CodeProjectLocalResult,
} from '@repo/api-contracts';

type ProjectSnapshot = {
  readonly phase: 'idle' | 'starting' | 'opened' | 'failed' | 'unavailable';
  readonly error: string | null;
};
type OpenPreview = (
  project: CodeProjectReference,
  ephemeral: boolean,
) => boolean;
type ClosePreview = (project: CodeProjectReference) => Promise<void>;
interface ProjectPorts {
  workspaceId: string;
  execute?: (
    workspaceId: string,
    input: CodeProjectLocalInput,
    operationId: string,
    signal?: AbortSignal,
  ) => Promise<CodeProjectLocalResult>;
  isCurrent(): boolean;
  isVisible(): boolean;
  assertCanEdit(): void;
  openPreview?: OpenPreview;
  closePreview?: ClosePreview;
}
type Entry = {
  leaseId: string;
  ephemeral: boolean;
  selected: CodeProjectReference | null;
  opened: boolean;
  previewAttempted: boolean;
  cancelled: boolean;
  wake?: () => void;
  close?: ClosePreview;
  pending?: Promise<void>;
};

/** UI leases are temporary; the account-owned helper decides whether source edits retain a project. */
export function createCodeModeProject(ports: ProjectPorts) {
  const listeners = new Set<() => void>();
  let snapshot: ProjectSnapshot = {
    phase: ports.execute ? 'idle' : 'unavailable',
    error: null,
  };
  let preview = { open: ports.openPreview, close: ports.closePreview };
  let entry: Entry | null = null;
  let disposed = false;
  // Serialize bookkeeping even when a view retires while a native request is in flight.
  let queue = Promise.resolve();
  const retiring = new Set<Entry>();
  const enqueue = <T>(work: () => Promise<T>): Promise<T> => {
    const operation = queue.then(work);
    queue = operation.then(
      () => {},
      () => {},
    );
    return operation;
  };
  const active = (current: Entry) =>
    !disposed &&
    entry === current &&
    !current.cancelled &&
    ports.isCurrent() &&
    ports.isVisible();
  const publish = (next: ProjectSnapshot) => {
    if (disposed) return;
    snapshot = next;
    for (const listener of listeners) listener();
  };
  const fail = (error: unknown) =>
    publish({
      phase: 'failed',
      error:
        error instanceof Error ? error.message : 'Project could not start.',
    });
  // Do not abort allocation bookkeeping: a late reservation must receive its matching release.
  const request = (input: CodeProjectLocalInput) =>
    ports.execute!(ports.workspaceId, input, crypto.randomUUID());
  const retire = async (current: Entry) => {
    if (!current.ephemeral) {
      retiring.delete(current);
      return;
    }
    if (current.previewAttempted && current.selected) {
      if (!current.close)
        throw new Error('Project preview could not be closed.');
      await current.close(current.selected);
      current.previewAttempted = false;
      current.opened = false;
    }
    const result = await request({
      action: 'release',
      leaseId: current.leaseId,
      ...(current.selected ? { projectId: current.selected.id } : {}),
    });
    if (!('released' in result))
      throw new Error('Project reservation could not be released.');
    retiring.delete(current);
  };
  const wait = (current: Entry) =>
    new Promise<void>((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        current.wake = undefined;
        resolve();
      };
      const timer = setTimeout(finish, 500);
      current.wake = finish;
      if (!active(current)) finish();
    });
  const run = async (current: Entry) => {
    publish({ phase: 'starting', error: null });
    try {
      while (active(current) && !current.selected) {
        await enqueue(async () => {
          for (const previous of retiring) await retire(previous);
          if (!active(current)) return;
          ports.assertCanEdit();
          const result = await request({
            action: 'reserve',
            leaseId: current.leaseId,
          });
          if (!('reservation' in result))
            throw new Error('Project reservation is unavailable.');
          const reservation = result.reservation;
          if (
            reservation.leaseId !== null &&
            reservation.leaseId !== current.leaseId
          )
            throw new Error('Project reservation does not match this view.');
          current.ephemeral = reservation.leaseId !== null;
          if (reservation.project)
            current.selected = {
              id: reservation.project.id,
              name: reservation.project.name,
              workspaceId: ports.workspaceId,
            };
        });
        if (!current.selected && active(current)) await wait(current);
      }
      if (!active(current) || !current.selected) return;
      ports.assertCanEdit();
      current.close = preview.close;
      current.previewAttempted = true;
      if (!preview.open?.(current.selected, current.ephemeral))
        throw new Error('Project preview could not be opened.');
      current.opened = true;
      publish({ phase: 'opened', error: null });
    } catch (error) {
      if (active(current)) fail(error);
    }
  };
  const leave = () => {
    const current = entry;
    entry = null;
    if (!current) return Promise.resolve();
    current.cancelled = true;
    current.wake?.();
    publish({ phase: ports.execute ? 'idle' : 'unavailable', error: null });
    if (!ports.execute) return Promise.resolve();
    retiring.add(current);
    return enqueue(() => retire(current)).catch(fail);
  };
  return {
    bindPreview(open: OpenPreview, close?: ClosePreview) {
      const connection = { open, close };
      preview = connection;
      return () => {
        if (preview === connection)
          preview = { open: ports.openPreview, close: ports.closePreview };
      };
    },
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    ensure() {
      if (
        disposed ||
        !ports.execute ||
        !ports.isCurrent() ||
        !ports.isVisible()
      )
        return Promise.resolve();
      entry ??= {
        leaseId: crypto.randomUUID(),
        ephemeral: true,
        selected: null,
        opened: false,
        previewAttempted: false,
        cancelled: false,
      };
      const current = entry;
      if (current.opened) return Promise.resolve();
      current.pending ??= run(current).finally(() => {
        current.pending = undefined;
      });
      return current.pending;
    },
    leave,
    dispose() {
      disposed = true;
      listeners.clear();
      return leave();
    },
  };
}
