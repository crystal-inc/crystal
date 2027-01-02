import { getWorkspaceDocumentRef } from '@/features/workspace-runtime/workspaceDocumentReferences';
import { CrystalProjection, fromWorkspace } from '@repo/crystal-format';
import { acquireProjection } from '@/features/agent/local/docProjection';
import { workspaceWritesLanded } from '@/features/editor/core/workspace/applyWorkspaceUpdateInParts';
import { workspaceHeadRegistry } from '@/features/editor/core/workspace/workspaceHeadRegistry';
import type { WorkspaceDoc } from '@repo/workspace';
import type { LocalAgentHost } from '@/platform';
import { LocalAgentEditorRequestError } from '@/platform';
import {
  HOSTED_AGENT_LIBRARY,
  type HostedDocumentRequest,
  type HostedAgentDocumentResult,
} from '@repo/api-contracts';
import type {
  LocalAgentEditorWorkObservation,
  LocalAgentEditorResult,
} from '@repo/api-contracts/local-ai/helper';
import { bytesToBase64, measureDevWork, sha256 } from '@repo/shared';
import { getWorkspaceEditAuthority } from '@/features/editor/core/workspace/workspaceEditAuthority';
import {
  attachLocalAgentDocument,
  type LocalAgentSyncStatus,
  type PrepareWhen,
} from './localAgentDocumentBridge';
import {
  createLocalAgentEditorRequestHandler,
  retainLocalAgentEditorWork,
  type LocalAgentEditorRequestHandler,
} from './editor-requests/handleLocalAgentEditorRequest';
import { untilAborted } from './untilAborted';

/**
 * Where a document stands with the on-device agent:
 * - `unavailable`: not a local document open here on a host with an on-device agent;
 * - `detached`: open, but not mirrored into the helper (nothing asked for the agent yet);
 * - `opening`: being mirrored for the first time;
 * - then the bridge's own `in-sync` / `recovering` / `too-large`.
 */
export type LocalAgentDocumentStatus =
  'unavailable' | 'detached' | 'opening' | LocalAgentSyncStatus;

type Registered = {
  readonly doc: WorkspaceDoc;
  readonly host: LocalAgentHost;
  readonly accountId: string;
  readonly libraryId: string;
  readonly lifetime: AbortController;
  readonly hosted?: HostedDocumentHandler;
  detach?: ReturnType<typeof attachLocalAgentDocument>;
  closing?: Promise<void>;
  readonly readyWithEditor: boolean;
  readonly prepareWhen?: PrepareWhen;
  holds: number;
  pinned: boolean;
  /** Somebody waits for the copy, so it no longer waits for its own moment. */
  awaited: boolean;
  /** The first copy is on its way: what it needed of this thread is done. */
  copySent: boolean;
  releaseRequests?: () => void;
  /** The live projection hosted reads answer from, held while editor requests are served. */
  projection?: ReturnType<typeof acquireProjection>;
  status: LocalAgentDocumentStatus;
};

/** The longest a read of the interface leaves the copy to its own moment. */
const READ_WAITS_MS = 5_000;

type HostedDocumentHandler = (
  request: HostedDocumentRequest,
  signal: AbortSignal,
) => Promise<HostedAgentDocumentResult>;

export function hostedAgentLibraryId(endpoint: string): string {
  return `${HOSTED_AGENT_LIBRARY}${sha256(new URL(endpoint).href)}`;
}

/** The helper holds no copy of this file yet. */
const firstCopyPending = ({ status }: Registered): boolean =>
  status === 'detached' || status === 'opening';

/** A failure the agent panel maps to its own copy; `code` is the helper's vocabulary. */
function localAgentError(code: 'NOT_OPEN' | 'UNAVAILABLE' | 'TOO_LARGE') {
  return Object.assign(new Error(`LOCAL_AGENT_${code}`), { code });
}

/** Resource registration and actual editor ownership are independent, exact-document lifetimes.
 * Panel holds and request pins can mirror only while at least one editor owns that document.
 */
export function createLocalAgentDocuments(
  options: {
    /**
     * Builds the handler answering what the agent asks of the editor (geometry, a rendered
     * look) for the documents registered here. It is installed on a host while any of that
     * host's documents has an editor, and removed when the last editor closes.
     */
    editorRequestHandler?: (
      findDocument: (documentId: string) => WorkspaceDoc | undefined,
    ) => LocalAgentEditorRequestHandler;
    /** Holds host work the handler relies on (a warm geometry worker) for as long as it is installed. */
    retainEditorWork?: () => () => void;
  } = {},
) {
  const registered = new Map<string, Registered>();
  // Retiring resources remain owned until their final publication has drained.
  const retiring = new Set<Registered>();
  const retiredHosts = new WeakSet<LocalAgentHost>();
  type EditorRequestAnswer = Parameters<
    LocalAgentHost['handleEditorRequests']
  >[0];
  const editorRequests = new Map<
    LocalAgentHost,
    {
      documents: number;
      answer: EditorRequestAnswer;
      release: () => void;
      releaseWork?: () => void;
    }
  >();
  /**
   * The host whose handler was installed last. A host keeps one handler, and two host
   * objects can share one (a leased host over the shell's own): the last installed answers.
   */
  let answering: LocalAgentHost | undefined;
  // Canonical view ownership, including views constructed before resource registration.
  const editors = new WeakMap<WorkspaceDoc, number>();
  const hasEditor = (entry: Registered) => (editors.get(entry.doc) ?? 0) > 0;
  const retainEditorRequests = (entry: Registered) => {
    if (entry.releaseRequests || !hasEditor(entry)) return;
    const handler = options.editorRequestHandler;
    if (!handler) return;
    const host = entry.host;
    const held = editorRequests.get(host);
    if (held) held.documents += 1;
    else {
      const answer: EditorRequestAnswer = async (request, signal, observe) => {
        const entry = registered.get(request.documentId);
        if (
          !entry ||
          entry.host !== host ||
          !hasEditor(entry) ||
          entry.libraryId !== request.libraryId
        )
          throw localAgentError('NOT_OPEN');
        entry.detach?.use();
        entry.detach?.start();
        const lifetime = AbortSignal.any([signal, entry.lifetime.signal]);
        const note = (event: LocalAgentEditorWorkObservation) => {
          try {
            observe?.(event);
          } catch {
            /* Observations never fail document work. */
          }
        };
        lifetime.throwIfAborted();
        if (request.op === 'hosted-snapshot') {
          if (!entry.hosted) throw localAgentError('NOT_OPEN');
          await untilAborted(entry.doc.loadRemainingPages(), lifetime);
          // Read the projection and head in the same turn after the writes
          // received before this read publish their applied head.
          const landed = workspaceWritesLanded(entry.doc);
          if (landed) await untilAborted(landed, lifetime);
          lifetime.throwIfAborted();
          const access = getWorkspaceEditAuthority(entry.doc)?.getSnapshot()
            .status;
          if (access !== 'edit' && access !== 'view')
            throw new LocalAgentEditorRequestError(
              'document-access-denied',
              'The hosted document is not accessible.',
            );
          const { generation, serverSequence, stateHash, connectivity } =
            workspaceHeadRegistry.storeFor(entry.doc.id).getSnapshot();
          // A draft is visible to the agent before it becomes eligible for sync.
          const pending = entry.doc.compactDocument?.effectiveBatches.length;
          const head =
            connectivity === 'online' &&
            !pending &&
            generation !== null &&
            serverSequence !== null &&
            stateHash !== null
              ? { generation, serverSequence, stateHash }
              : null;
          const revision = entry.doc.getRevision();
          if (request.knownRevision === revision)
            return { op: request.op, head, revision, document: null };
          const projectionStarted = performance.now();
          note({
            stage: 'snapshot',
            state: 'started',
            execution: 'sync',
            elapsedMs: 0,
          });
          const {
            version,
            baseFontSize,
            tokenSets,
            themeGroups,
            pages,
            nodes,
            childOrder,
            programs,
          } = measureDevWork('agent.hosted.snapshot-project', () => {
            // Held only while requests are served, so releasing them releases it.
            if (entry.releaseRequests)
              entry.projection ??= acquireProjection(entry.doc);
            const live = entry.projection?.projection.current();
            if (!live) return fromWorkspace(entry.doc);
            // A live projection that cannot prove it shows this revision falls back to a full one.
            return CrystalProjection.revisionOf(live) === revision
              ? live
              : fromWorkspace(entry.doc);
          });
          const snapshot: Extract<
            LocalAgentEditorResult,
            { op: 'hosted-snapshot' }
          > = {
            op: request.op,
            head,
            revision,
            document: {
              version,
              baseFontSize,
              tokenSets: tokenSets.map((set) => ({ ...set })),
              themeGroups: themeGroups.map((group) => ({ ...group })),
              pages: pages.map((page) => ({ ...page })),
              nodes: Array.from(nodes, ([id, node]) => [id, { ...node }]),
              childOrder: Array.from(childOrder, ([id, ids]) => [id, [...ids]]),
              // Only when present: a document without programs projects exactly as before.
              ...(programs?.size
                ? {
                    programs: Array.from(
                      programs,
                      ([id, definition]) =>
                        [
                          id,
                          structuredClone(definition) as unknown as Record<
                            string,
                            unknown
                          >,
                        ] as [string, Record<string, unknown>],
                    ),
                  }
                : {}),
            },
          };
          note({
            stage: 'snapshot',
            state: 'completed',
            execution: 'sync',
            elapsedMs: performance.now() - projectionStarted,
            itemCount: nodes.size,
          });
          return snapshot;
        }
        if (request.op === 'hosted-document') {
          if (
            !entry.hosted ||
            request.request.documentId !== request.documentId
          )
            throw new LocalAgentEditorRequestError(
              'document-access-denied',
              'The hosted document is not attached.',
            );
          return {
            op: request.op,
            result: await entry.hosted(request.request, lifetime),
          };
        }
        if (request.op === 'hosted-access') {
          const status =
            entry.hosted &&
            getWorkspaceEditAuthority(entry.doc)?.getSnapshot().status;
          return {
            op: request.op,
            role:
              status === 'edit'
                ? 'editor'
                : status === 'view'
                  ? 'viewer'
                  : null,
          };
        }
        if (request.op === 'hosted-image') {
          if (!entry.hosted) throw localAgentError('NOT_OPEN');
          const authority = getWorkspaceEditAuthority(entry.doc);
          const assertCanView = () => {
            const status = authority?.getSnapshot().status;
            if (status !== 'view' && status !== 'edit')
              throw new LocalAgentEditorRequestError(
                'document-access-denied',
                'The hosted document is not accessible.',
              );
          };
          assertCanView();
          const started = performance.now();
          note({
            stage: 'images',
            state: 'started',
            execution: 'async',
            elapsedMs: 0,
            itemCount: 1,
          });
          try {
            const bytes = await entry.doc.loadImage(request.hash);
            lifetime.throwIfAborted();
            assertCanView();
            const result: Extract<
              LocalAgentEditorResult,
              { op: 'hosted-image' }
            > = {
              op: request.op,
              bytesBase64: bytes ? bytesToBase64(bytes) : null,
            };
            note({
              stage: 'images',
              state: 'completed',
              execution: 'async',
              elapsedMs: performance.now() - started,
              byteCount: bytes?.byteLength ?? 0,
              itemCount: 1,
            });
            return result;
          } catch (error) {
            note({
              stage: 'images',
              state: lifetime.aborted ? 'cancelled' : 'failed',
              execution: 'async',
              elapsedMs: performance.now() - started,
              itemCount: 1,
            });
            throw error;
          }
        }
        const readsCanvas =
          request.op === 'geometry' || request.op === 'render';
        const pending = readsCanvas
          ? workspaceWritesLanded(entry.doc)
          : undefined;
        // A revisioned geometry or render request already carries the helper's
        // design snapshot. If the editor is mid-write, answer from that snapshot
        // without reading a partially integrated canvas.
        const requestSnapshotOnly =
          pending !== undefined &&
          readsCanvas &&
          request.revision !== undefined;
        if (pending) {
          if (requestSnapshotOnly) {
            // A snapshot read may never need the write, or need it only for a later image lookup.
            // Observe rejection now while preserving it for that lookup.
            pending.catch(() => undefined);
          } else {
            await untilAborted(pending, lifetime);
            lifetime.throwIfAborted();
          }
        }
        return handler((documentId) => {
          const current = registered.get(documentId);
          return current?.host === host && hasEditor(current)
            ? current.doc
            : undefined;
        })(
          request,
          lifetime,
          observe,
          requestSnapshotOnly
            ? {
                requestSnapshotOnly,
                ...(request.op === 'render' ? { pendingAssets: pending } : {}),
              }
            : undefined,
        );
      };
      editorRequests.set(host, {
        documents: 1,
        answer,
        releaseWork: options.retainEditorWork?.(),
        release: host.handleEditorRequests(answer),
      });
      answering = host;
    }
    entry.releaseRequests = () => {
      entry.releaseRequests = undefined;
      entry.projection?.release();
      entry.projection = undefined;
      const held = editorRequests.get(host);
      if (!held || --held.documents > 0) return;
      editorRequests.delete(host);
      held.release();
      held.releaseWork?.();
      if (answering !== host) return;
      // Its handler had replaced the one of a host still holding documents: give it back,
      // or the agent's looks at those documents go unanswered until they all close.
      answering = [...editorRequests.keys()].at(-1);
      const restored = answering && editorRequests.get(answering);
      if (restored)
        restored.release = answering!.handleEditorRequests(restored.answer);
    };
  };
  const listeners = new Map<string, Set<() => void>>();

  const notify = (documentId: string) => {
    for (const listener of [...(listeners.get(documentId) ?? [])]) listener();
  };
  const setStatus = (entry: Registered, status: LocalAgentDocumentStatus) => {
    if (entry.status === status) return;
    entry.status = status;
    notify(entry.doc.id);
  };
  const detach = (entry: Registered): Promise<void> => {
    const release = entry.detach;
    entry.detach = undefined;
    // An unused copy is dropped at once, but the view before it can still have a write to land.
    if (release)
      entry.closing = Promise.all([entry.closing, release()]).then(() => {});
    return entry.closing ?? Promise.resolve();
  };
  const reconcile = (entry: Registered) => {
    if (registered.get(entry.doc.id) !== entry) return;
    if (hasEditor(entry)) retainEditorRequests(entry);
    else entry.releaseRequests?.();
    const used = entry.holds > 0 || entry.pinned;
    if (hasEditor(entry) && (entry.readyWithEditor || used)) {
      if (entry.detach) {
        if (used) entry.detach.use();
        if (entry.awaited) entry.detach.start();
        return;
      }
      const release = attachLocalAgentDocument(entry.doc, entry.host, {
        libraryId: entry.libraryId,
        prepareOnly: entry.readyWithEditor && !used,
        ...(entry.prepareWhen && !entry.awaited
          ? { prepareWhen: entry.prepareWhen }
          : {}),
        ...(entry.hosted ? { hosted: true } : {}),
        onSent: () => {
          if (entry.copySent) return;
          entry.copySent = true;
          notify(entry.doc.id);
        },
        onStatus: (status) => {
          if (
            registered.get(entry.doc.id) === entry &&
            entry.detach === release
          )
            setStatus(entry, status);
        },
      });
      entry.detach = release;
      setStatus(entry, 'opening');
    } else {
      void detach(entry);
      setStatus(entry, 'detached');
    }
  };
  const close = (entry: Registered): Promise<void> => {
    entry.lifetime.abort();
    if (registered.get(entry.doc.id) === entry) {
      registered.delete(entry.doc.id);
      entry.pinned = false;
      entry.awaited = false;
      entry.releaseRequests?.();
      notify(entry.doc.id);
    }
    retiring.add(entry);
    const closing = detach(entry);
    void closing.then(() => retiring.delete(entry));
    return closing;
  };

  function subscribe(documentId: string, listener: () => void): () => void {
    let set = listeners.get(documentId);
    if (!set) listeners.set(documentId, (set = new Set()));
    set.add(listener);
    return () => {
      set.delete(listener);
      if (set.size === 0 && listeners.get(documentId) === set)
        listeners.delete(documentId);
    };
  }

  return {
    /**
     * An editor of the exact document owns it until its signal aborts: a view, or the MCP host
     * working on the file in the background (`features/mcp-host`), which answers the agent's
     * looks the same way with no canvas.
     */
    retainEditor(doc: WorkspaceDoc, signal: AbortSignal): () => void {
      if (signal.aborted) return () => {};
      editors.set(doc, (editors.get(doc) ?? 0) + 1);
      const entry = registered.get(doc.id);
      if (entry?.doc === doc) reconcile(entry);
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        signal.removeEventListener('abort', release);
        const remaining = (editors.get(doc) ?? 1) - 1;
        if (remaining > 0) editors.set(doc, remaining);
        else editors.delete(doc);
        const current = registered.get(doc.id);
        if (current?.doc !== doc) return;
        if (!remaining) {
          current.pinned = false;
          current.awaited = false;
        }
        reconcile(current);
        notify(doc.id);
      };
      signal.addEventListener('abort', release, { once: true });
      return release;
    },

    /** Register a resource; release waits for final helper delivery before local IO closes. */
    register(
      doc: WorkspaceDoc,
      host: LocalAgentHost,
      hosted?: HostedDocumentHandler,
      {
        readyWithEditor = false,
        prepareWhen,
      }: {
        /** The copy is made for every editor of the document, before anybody asks for it. */
        readyWithEditor?: boolean;
        /** When the copy starts; a request somebody waits for starts it at once. */
        prepareWhen?: PrepareWhen;
      } = {},
    ): () => Promise<void> {
      if (retiredHosts.has(host)) return () => Promise.resolve();
      const ref = getWorkspaceDocumentRef(doc);
      if (
        !ref ||
        ref.workspaceId !== doc.id ||
        (ref.origin.kind === 'hosted' && !hosted)
      )
        return () => Promise.resolve();
      const entry: Registered = {
        doc,
        host,
        accountId: ref.origin.accountId,
        libraryId:
          ref.origin.kind === 'local'
            ? ref.origin.libraryId
            : hostedAgentLibraryId(ref.origin.endpoint),
        ...(ref.origin.kind === 'hosted' && hosted ? { hosted } : {}),
        lifetime: new AbortController(),
        status: 'detached',
        readyWithEditor: ref.origin.kind === 'local' && readyWithEditor,
        ...(prepareWhen ? { prepareWhen } : {}),
        holds: 0,
        pinned: false,
        awaited: false,
        copySent: false,
      };
      const replaced = registered.get(doc.id);
      if (replaced) void close(replaced);
      registered.set(doc.id, entry);
      reconcile(entry);
      notify(doc.id);
      return () => close(entry);
    },

    async closeForHost(host: LocalAgentHost): Promise<void> {
      retiredHosts.add(host);
      await Promise.all(
        [...new Set([...registered.values(), ...retiring])]
          .filter((entry) => entry.host === host)
          .map(close),
      );
    },

    /** Capture exact registration ownership before any asynchronous operation. */
    capture(documentId: string, accountId: string, libraryId?: string) {
      const entry = registered.get(documentId);
      if (
        !entry ||
        entry.accountId !== accountId ||
        (libraryId !== undefined && entry.libraryId !== libraryId)
      )
        throw localAgentError('NOT_OPEN');
      return {
        libraryId: entry.libraryId,
        signal: entry.lifetime.signal,
        assertActive() {
          if (
            entry.lifetime.signal.aborted ||
            registered.get(documentId) !== entry
          )
            throw localAgentError('NOT_OPEN');
        },
      };
    },

    /** A panel hold belongs to the registration generation it was acquired from. */
    hold(documentId: string, libraryId?: string): () => void {
      const entry = registered.get(documentId);
      if (!entry || (libraryId !== undefined && entry.libraryId !== libraryId))
        return () => {};
      entry.holds++;
      reconcile(entry);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        entry.holds--;
        reconcile(entry);
      };
    },

    status(documentId: string, libraryId?: string): LocalAgentDocumentStatus {
      const entry = registered.get(documentId);
      return entry && (libraryId === undefined || entry.libraryId === libraryId)
        ? entry.status
        : 'unavailable';
    },

    subscribe,

    /**
     * Whether a file open in an editor here has not got its first copy into the helper yet.
     * Never for a hosted one: its access is the editor's to decide.
     */
    awaitsFirstCopy(documentId: string): boolean {
      const entry = registered.get(documentId);
      return (
        entry !== undefined &&
        !entry.hosted &&
        hasEditor(entry) &&
        firstCopyPending(entry)
      );
    },

    /**
     * Resolves once the first copy has left this thread, or needs it no more: from then on
     * drawing a conversation delays neither the file's picture nor its copy. Like a read, it
     * waits no longer than `READ_WAITS_MS`. Rejects only with the signal's reason.
     */
    whenCopySent(documentId: string, signal: AbortSignal): Promise<void> {
      const entry = registered.get(documentId);
      return new Promise<void>((resolve, reject) => {
        const settle = () => {
          stop();
          clearTimeout(overdue);
          signal.removeEventListener('abort', settle);
          if (signal.aborted) reject(signal.reason);
          else resolve();
        };
        const check = () => {
          if (
            !entry ||
            entry.copySent ||
            registered.get(documentId) !== entry ||
            !firstCopyPending(entry)
          )
            settle();
        };
        const overdue = setTimeout(settle, READ_WAITS_MS);
        const stop = subscribe(documentId, check);
        signal.addEventListener('abort', settle, { once: true });
        if (signal.aborted) settle();
        else check();
      });
    },

    /**
     * Pins the document until its last editor closes and resolves once its replica
     * is in sync, so an agent request never reaches the helper before the replica it reads.
     * Rejects `NOT_OPEN` (not open here), `TOO_LARGE`, or `UNAVAILABLE` while the helper is
     * failing to catch up (the bridge keeps retrying; a later request waits again).
     *
     * `mayWait` marks what the interface or a connected agent reads by itself (the list of
     * chats, the tools' description): it leaves the copy to its own moment, but not for
     * longer than `READ_WAITS_MS`, since a canvas that fails never brings that moment.
     */
    whenReady(
      documentId: string,
      signal?: AbortSignal,
      { mayWait = false }: { mayWait?: boolean } = {},
    ): Promise<void> {
      const requested = registered.get(documentId);
      if (!requested || !hasEditor(requested))
        return Promise.reject(localAgentError('NOT_OPEN'));
      requested.pinned = true;
      if (!mayWait) requested.awaited = true;
      reconcile(requested);
      return new Promise<void>((resolve, reject) => {
        let stop = () => {};
        let overdue: ReturnType<typeof setTimeout> | undefined;
        const settle = (error?: Error) => {
          stop();
          clearTimeout(overdue);
          signal?.removeEventListener('abort', abort);
          if (error) reject(error);
          else resolve();
        };
        const abort = () =>
          settle(
            signal?.reason instanceof Error
              ? signal.reason
              : new DOMException('Aborted', 'AbortError'),
          );
        const check = () => {
          const entry = registered.get(documentId);
          if (entry !== requested || !hasEditor(entry))
            return settle(localAgentError('NOT_OPEN'));
          if (
            entry.status === 'in-sync' ||
            entry.status === 'legacy-history-retained'
          )
            return settle();
          if (entry.status === 'too-large')
            return settle(localAgentError('TOO_LARGE'));
          if (entry.status === 'recovering')
            return settle(localAgentError('UNAVAILABLE'));
        };
        if (signal?.aborted) return abort();
        signal?.addEventListener('abort', abort, { once: true });
        if (mayWait)
          overdue = setTimeout(() => {
            requested.awaited = true;
            reconcile(requested);
          }, READ_WAITS_MS);
        stop = subscribe(documentId, check);
        check();
      });
    },
  };
}

export type LocalAgentDocuments = ReturnType<typeof createLocalAgentDocuments>;

/**
 * The active editor registration per UI document ID; replacements retire their exact library lifetime.
 * One per window: a hot reload that runs this module again keeps the registry, because the services
 * already running answer from it. With a second one, a canvas mounted after the reload would be open
 * only there, and the agent would lose its connection to the file until the window reloads.
 */
export const localAgentDocuments: LocalAgentDocuments =
  (import.meta.hot?.data.localAgentDocuments as
    LocalAgentDocuments | undefined) ??
  createLocalAgentDocuments({
    editorRequestHandler: createLocalAgentEditorRequestHandler,
    retainEditorWork: retainLocalAgentEditorWork,
  });
if (import.meta.hot)
  import.meta.hot.data.localAgentDocuments = localAgentDocuments;
