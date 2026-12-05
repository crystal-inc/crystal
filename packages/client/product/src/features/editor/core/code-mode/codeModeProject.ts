import {
  sameCodeProjectPreview,
  type CodeProjectReference,
} from '../code-projects/codeProjectPreviews';
import type {
  CodeProjectLocalInput,
  CodeProjectLocalResult,
} from '@repo/api-contracts';

type ProjectSnapshot = {
  readonly phase:
    | 'idle'
    | 'choosing-source'
    | 'starting'
    | 'opened'
    | 'failed'
    | 'unavailable';
  readonly error: string | null;
};
type OpenPreview = (
  project: CodeProjectReference,
  ephemeral: boolean,
  alreadyStarted?: true,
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
  alreadyStarted?: true;
  leaseId: string;
  ephemeral: boolean;
  selected: CodeProjectReference | null;
  opened: boolean;
  previewAttempted: boolean;
  cancelled: boolean;
  discardPreview?: boolean;
  wake?: () => void;
  close?: ClosePreview;
  pending?: Promise<void>;
  signal?: AbortSignal;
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
  let connected: CodeProjectReference | null = null;
  let catalogueProject: CodeProjectReference | null = null;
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
    !current.signal?.aborted &&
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
    if (
      (current.ephemeral || current.discardPreview) &&
      current.previewAttempted &&
      current.selected
    ) {
      if (!current.close)
        throw new Error('Project preview could not be closed.');
      await current.close(current.selected);
      current.previewAttempted = false;
      current.opened = false;
    }
    if (!current.ephemeral) {
      retiring.delete(current);
      return;
    }
    const result = await request({
      action: 'release',
      leaseId: current.leaseId,
      ...(current.selected ? { projectId: current.selected.id } : {}),
    });
    if (!('released' in result))
      throw new Error('Project reservation could not be released.');
    if (result.retained && current.selected && !entry && !catalogueProject)
      connected = current.selected;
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
  const attach = (current: Entry, selected: CodeProjectReference) => {
    current.close = preview.close;
    current.previewAttempted = true;
    const opened = current.alreadyStarted
      ? preview.open?.(selected, current.ephemeral, true)
      : preview.open?.(selected, current.ephemeral);
    if (!opened) throw new Error('Project preview could not be opened.');
    if (!current.ephemeral) connected = selected;
    current.opened = true;
    publish({ phase: 'opened', error: null });
  };
  const run = async (current: Entry) => {
    publish({ phase: 'starting', error: null });
    try {
      await enqueue(async () => {
        for (const previous of retiring) await retire(previous);
      });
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
      if (
        !current.alreadyStarted &&
        catalogueProject?.id === current.selected.id
      ) {
        await request({ action: 'get', projectId: current.selected.id });
        if (!active(current)) return;
        ports.assertCanEdit();
      }
      attach(current, current.selected);
    } catch (error) {
      if (active(current)) fail(error);
    }
  };
  const leave = (discardPreview = false) => {
    const current = entry;
    entry = null;
    if (!current) {
      if (snapshot.phase === 'choosing-source')
        publish({ phase: 'idle', error: null });
      return Promise.resolve();
    }
    current.cancelled = true;
    current.discardPreview = discardPreview;
    current.wake?.();
    publish({ phase: ports.execute ? 'idle' : 'unavailable', error: null });
    if (!ports.execute) return Promise.resolve();
    retiring.add(current);
    return enqueue(() => retire(current)).catch((error) => {
      if (!entry) fail(error);
    });
  };
  const canStart = () =>
    !disposed && !!ports.execute && ports.isCurrent() && ports.isVisible();
  const createEntry = (
    selected: CodeProjectReference | null,
    alreadyStarted?: true,
    signal?: AbortSignal,
  ): Entry => ({
    leaseId: crypto.randomUUID(),
    ephemeral: !selected,
    selected,
    alreadyStarted,
    signal,
    opened: false,
    previewAttempted: false,
    cancelled: false,
  });
  const ensure = () => {
    if (!canStart()) return Promise.resolve();
    if (snapshot.phase === 'failed' && entry?.ephemeral && !entry.selected)
      void leave();
    entry ??= createEntry(null);
    const current = entry;
    if (current.opened) return Promise.resolve();
    current.pending ??= run(current).finally(() => {
      current.pending = undefined;
    });
    return current.pending;
  };
  const openConfirmed = (
    project: CodeProjectReference,
    alreadyStarted: true | undefined,
    signal: AbortSignal | undefined,
    confirm: () => Promise<boolean>,
  ) =>
    enqueue(async () => {
      // Keep the old guest and its saved identity while the replacement is checked.
      const previous = entry;
      if (
        !canStart() ||
        signal?.aborted ||
        !(await confirm()) ||
        !canStart() ||
        signal?.aborted ||
        previous !== entry
      )
        return;
      if (
        previous?.opened &&
        sameCodeProjectPreview(previous.selected ?? undefined, project)
      )
        return;
      const current = createEntry(project, alreadyStarted, signal);
      ports.assertCanEdit();
      attach(current, project);
      entry = current;
      if (previous) {
        previous.cancelled = true;
        previous.discardPreview = true;
        previous.wake?.();
        retiring.add(previous);
        void enqueue(() => retire(previous)).catch(() => {
          // Keep the guest owned so the next explicit operation can retry closure.
        });
      }
    });
  const openExisting = (
    project: CodeProjectReference,
    alreadyStarted?: true,
    signal?: AbortSignal,
    confirm?: () => Promise<boolean>,
  ) => {
    if (
      project.workspaceId !== ports.workspaceId ||
      !canStart() ||
      signal?.aborted
    )
      return Promise.resolve();
    if (confirm) return openConfirmed(project, alreadyStarted, signal, confirm);
    if (
      entry &&
      (entry.signal?.aborted ||
        !sameCodeProjectPreview(entry.selected ?? undefined, project))
    )
      void leave(true);
    entry ??= createEntry(project, alreadyStarted, signal);
    if (alreadyStarted) entry.alreadyStarted = true;
    return ensure();
  };
  const restoreExisting = (project: CodeProjectReference) => {
    if (project.workspaceId !== ports.workspaceId || !canStart()) return false;
    if (entry) {
      if (
        !entry.opened ||
        !sameCodeProjectPreview(entry.selected ?? undefined, project) ||
        preview.open?.(project, false, true) !== true
      )
        return false;
      entry.close = preview.close;
      return true;
    }
    const current = createEntry(project, true);
    current.close = preview.close;
    current.previewAttempted = true;
    if (!preview.open?.(project, false, true)) return false;
    current.opened = true;
    entry = current;
    connected = project;
    publish({ phase: 'opened', error: null });
    return true;
  };
  const discardProject = (project: CodeProjectReference) => {
    if (connected?.id === project.id) connected = null;
    if (entry?.selected?.id === project.id) return leave(true);
    // Code mode may still own the hidden browser from a previous visit.
    return enqueue(async () => preview.close?.(project)).catch((error) => {
      if (canStart() && !entry) fail(error);
    });
  };
  const syncConnected = (project: CodeProjectReference | null) => {
    if (
      disposed ||
      !ports.isCurrent() ||
      (project && project.workspaceId !== ports.workspaceId) ||
      catalogueProject?.id === project?.id
    )
      return Promise.resolve();
    const previous = catalogueProject;
    catalogueProject = project;
    const retirement = previous ? discardProject(previous) : undefined;
    if (!project) return retirement ?? Promise.resolve();
    connected = project;
    return openExisting(project);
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
    ensure,
    async resumeExisting() {
      // A retained pool project is known only after the previous lease returns.
      await queue;
      if (!entry && connected && snapshot.phase === 'idle' && canStart()) {
        entry = createEntry(connected);
        return ensure();
      }
    },
    chooseSource() {
      if (!canStart()) return Promise.resolve();
      const retirement = leave(true);
      publish({ phase: 'choosing-source', error: null });
      return retirement;
    },
    openExisting,
    restoreExisting,
    syncConnected,
    discardProject,
    leave: () => leave(),
    dispose() {
      disposed = true;
      listeners.clear();
      return leave();
    },
  };
}
