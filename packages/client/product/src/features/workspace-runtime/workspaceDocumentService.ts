import { LOCAL_AGENT_LIMITS } from '@repo/api-contracts/local-ai/helper';
import { openLocalWorkspaceDocument } from '@/features/local-library/openLocalWorkspaceDocument';
import { createLocalImageStore } from '@/features/local-library/localImageStore';
import {
  abandonOpening,
  afterOpening,
  beginOpening,
  markOpening,
} from '@/features/editor/core/opening/openingProgress';
import { workspaceViewIdentity } from '@/features/editor/core/workspace/workspaceViewIdentity';
import {
  bindWorkspaceDocumentRef,
  getWorkspaceDocumentRef,
} from './workspaceDocumentReferences';
import {
  restoreWorkspaceRef,
  parseStoredWorkspaceRef,
} from './storedWorkspaceRef';
import type { HostedWorkspaceConfiguration } from './types';
import { LocalWorkspaceOpenError } from './types';
import {
  WorkspaceDoc,
  parseWorkspaceRef,
  workspaceRefKey,
  workspaceDbName,
  type WorkspaceRef,
  type WorkspaceOrigin,
} from '@repo/workspace';
import { flushPendingImports } from '@repo/workspace/operations';
import type {
  LocalAgentHost,
  LocalLibraryHost,
  LocalLibraryHandle,
} from '@/platform';
import { localAgentDocuments } from '@/features/agent/local/localAgentDocuments';
import type { BrowserAuthSession } from '@/features/auth/authSession';
import {
  createDocumentLifecycle,
  openHostedWorkspaceResource,
  type OpenResource,
} from '@/features/editor/core/workspace/WorkspaceRealtimeProvider';
import { createEditorResourceOrigin } from '@/features/editor/core/workspace/createEditorResourceOrigin';
import { WorkspaceAccessDeniedError } from '@/features/editor/core/workspace/hydrateFromAuthority';
import {
  bindWorkspaceEditAuthority,
  getWorkspaceEditAuthority,
  createLocalWorkspaceEditAuthority,
  retireLocalWorkspaceEditAuthority,
  resumeLocalWorkspaceEditAuthority,
} from '@/features/editor/core/workspace/workspaceEditAuthority';
import type { DocumentSyncRuntime } from '@/features/editor/core/workspace/documentSync/documentSyncRuntime';
import type { OpenedWorkspace, WorkspaceDocumentService } from './types';
type LocalOpenedWorkspace = OpenedWorkspace & { flush(): Promise<void> };
type LocalOwner = {
  opening: Promise<LocalOpenedWorkspace>;
  borrowers: number;
  closing?: Promise<void>;
};
const libraryOwners = new WeakMap<LocalLibraryHost, Map<string, LocalOwner>>();
export async function getOwnedLocalDocuments(
  host: LocalLibraryHost,
  origin: Extract<WorkspaceOrigin, { kind: 'local' }>,
): Promise<readonly { doc: WorkspaceDoc; ref: WorkspaceRef }[]> {
  const results = await Promise.allSettled(
    [...(libraryOwners.get(host)?.values() ?? [])].map(
      (owner) => owner.opening,
    ),
  );
  return results.flatMap((result) => {
    if (result.status !== 'fulfilled') return [];
    const { doc, ref } = result.value;
    return ref.origin.kind === 'local' &&
      ref.origin.accountId === origin.accountId &&
      ref.origin.libraryId === origin.libraryId
      ? [{ doc, ref }]
      : [];
  });
}
interface Options {
  localLibrary?: LocalLibraryHost;
  /** The on-device agent's host (leased to the account); present only on shells that run one. */
  localAgent?: LocalAgentHost;
  assertHosted?: () => void;
  /** Ends with the account the service is made for. */
  lifetime?: AbortSignal;
  getDefaultOrigin?: () => WorkspaceOrigin;
  session?: BrowserAuthSession;
  apiUrl?: string;
  captureHosted?: (ref: WorkspaceRef) => HostedWorkspaceConfiguration;
  getDocumentSync?: () => DocumentSyncRuntime | null;
}
function waitForHostedResource(
  opening: Promise<OpenResource>,
  signal: AbortSignal,
): Promise<{ resource: OpenResource; status: 'hydrated' | 'reopen' }> {
  return new Promise((resolve, reject) => {
    let stopped = false,
      unsubscribe = () => {};
    const finish = (settle: () => void) => {
      if (stopped) return;
      stopped = true;
      unsubscribe();
      signal.removeEventListener('abort', abort);
      settle();
    };
    const abort = () => finish(() => reject(signal.reason));
    const check = (resource: OpenResource) => {
      const state = resource.getSnapshot();
      if (state.reopen) finish(() => resolve({ resource, status: 'reopen' }));
      else if (state.failure) {
        const { error } = state.failure;
        finish(() => reject(error));
      } else if (resource.authority.getSnapshot().status === 'revoked')
        finish(() => reject(new WorkspaceAccessDeniedError()));
      else if (state.hydrated)
        finish(() => resolve({ resource, status: 'hydrated' }));
    };
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    // A cancelled caller releases only its borrow, even before the shared
    // resource has hydrated. The lifecycle decides whether to stop acquisition.
    void opening
      .then((resource) => {
        if (stopped) return;
        unsubscribe = resource.subscribe(() => check(resource));
        check(resource);
      })
      .catch((error: unknown) => finish(() => reject(error)));
  });
}
/** One application identity owns acquisitions; each open owns exactly one borrower. */
export function createWorkspaceDocumentService(
  options: Options,
): WorkspaceDocumentService {
  const hostedLifecycle = createDocumentLifecycle();
  const localOwners = options.localLibrary
    ? (libraryOwners.get(options.localLibrary) ?? new Map<string, LocalOwner>())
    : new Map<string, LocalOwner>();
  if (options.localLibrary)
    libraryOwners.set(options.localLibrary, localOwners);
  const hostedBorrowers = new Set<OpenedWorkspace>();
  const bindReference = (doc: WorkspaceDoc, ref: WorkspaceRef) =>
    bindWorkspaceDocumentRef(doc, ref, async (key) => {
      if (ref.origin.kind === 'local') {
        if (!options.localLibrary) throw new Error('LOCAL_LIBRARY_UNAVAILABLE');
        // The native host verifies the protected account, including offline.
        // Borrow only the resource IO handle; no cloud request or graph hydration.
        const handle = await options.localLibrary.open(
          ref.origin.accountId,
          ref.origin.libraryId,
        );
        const images = createLocalImageStore(handle.values, ref.workspaceId);
        try {
          await handle.assertCanOpenDocument(ref.workspaceId);
          return await images.load(key);
        } finally {
          images.dispose();
          await handle.close();
        }
      }
      const opened = await service.open(ref, new AbortController().signal);
      try {
        return await opened.doc.loadImage(key);
      } finally {
        await opened.close();
      }
    });
  const captureHosted = (input: WorkspaceRef): HostedWorkspaceConfiguration => {
    options.assertHosted?.();
    const ref = parseWorkspaceRef(input),
      origin = ref.origin;
    const session = options.session;
    const current = session?.getSnapshot();
    if (
      origin.kind !== 'hosted' ||
      !session ||
      current?.status !== 'authenticated' ||
      current.principal.userId !== origin.accountId ||
      current.principal.sessionId !== origin.sessionId ||
      !options.apiUrl ||
      new URL(options.apiUrl).href !== origin.endpoint
    )
      throw new Error('HOSTED_WORKSPACE_ORIGIN_RETIRED');
    const captured: HostedWorkspaceConfiguration =
      options.captureHosted?.(ref) ??
      createEditorResourceOrigin(
        session,
        ref.workspaceId,
        origin.linkId,
        options.apiUrl,
      );
    return {
      ...captured,
      openingKey: workspaceViewIdentity(ref.workspaceId, ref).key,
      openDocument: async (input) => {
        if (input.workspaceId !== ref.workspaceId)
          throw new Error('HOSTED_WORKSPACE_ID_MISMATCH');
        const doc = await (captured.openDocument ?? WorkspaceDoc.open)({
          ...input,
          // Offscreen acquisitions have no surrounding outbox; their first
          // page still belongs to the authenticated server, as in Full UI.
          onFreshDocument:
            input.onFreshDocument ??
            (captured.readAccess
              ? async () => 'await-authority' as const
              : undefined),
        });
        bindReference(doc, ref);
        if (options.localAgent && captured.executeAgentDocument) {
          const detach = localAgentDocuments.register(
            doc,
            options.localAgent,
            captured.executeAgentDocument,
          );
          doc.subscribeDestroyed(() => {
            void detach();
          });
        }
        return doc;
      },
      resolveDocumentConfiguration: (id) =>
        captureHosted({
          workspaceId: id,
          origin: {
            ...origin,
            ...(id === ref.workspaceId ? {} : { linkId: undefined }),
          },
        }),
    };
  };
  async function acquireLocalHandle(ref: WorkspaceRef) {
    if (ref.origin.kind !== 'local' || !options.localLibrary)
      throw new Error('LOCAL_LIBRARY_UNAVAILABLE');
    const account = options.session?.getSnapshot();
    if (
      options.session &&
      (account?.status !== 'authenticated' ||
        account.principal.userId !== ref.origin.accountId)
    )
      throw new Error('LOCAL_WORKSPACE_ORIGIN_RETIRED');
    const handle = await options.localLibrary
      .open(ref.origin.accountId, ref.origin.libraryId)
      .catch((error) => {
        throw new LocalWorkspaceOpenError(ref, error, 'library');
      });
    if (
      handle.libraryId !== ref.origin.libraryId ||
      handle.accountId !== ref.origin.accountId
    ) {
      await handle.close();
      throw new Error('LOCAL_LIBRARY_IDENTITY_MISMATCH');
    }
    try {
      const bytes = await handle.assertCanOpenDocument(ref.workspaceId);
      return { handle, bytes };
    } catch (error) {
      await handle.close();
      throw new LocalWorkspaceOpenError(ref, error);
    }
  }
  async function openLocal(
    ref: WorkspaceRef,
    handle: LocalLibraryHandle,
  ): Promise<LocalOpenedWorkspace> {
    const openingKey = workspaceViewIdentity(ref.workspaceId, ref).key;
    let owned:
      Awaited<ReturnType<typeof openLocalWorkspaceDocument>> | undefined;
    let transferred = false;
    try {
      beginOpening(openingKey);
      // The local lease is admitted. Let its journal load while the
      // independent preview looks up and presents the last picture.
      markOpening(openingKey, 'document');
      transferred = true;
      owned = await openLocalWorkspaceDocument({
        document: {
          workspaceId: ref.workspaceId,
          storage: handle.storage.forDocument(
            ref.workspaceId,
            options.localAgent ? LOCAL_AGENT_LIMITS.documentBytes : undefined,
          ),
        },
        values: handle.values,
        releaseStorage: () => handle.close(),
      });
      await owned.flush();
      markOpening(openingKey, 'document-loaded');
    } catch (error) {
      abandonOpening(openingKey);
      if (owned) await owned.close();
      else if (!transferred) await handle.close();
      throw new LocalWorkspaceOpenError(ref, error);
    }
    const local = owned,
      doc = local.doc;
    const existing = getWorkspaceEditAuthority(doc);
    const priorRef = getWorkspaceDocumentRef(doc);
    if (
      existing &&
      (!priorRef || workspaceRefKey(priorRef) !== workspaceRefKey(ref))
    ) {
      abandonOpening(openingKey);
      await local.close();
      throw new LocalWorkspaceOpenError(
        ref,
        new Error('Workspace authority belongs to a different origin'),
      );
    }
    const authority = existing ?? createLocalWorkspaceEditAuthority(doc);
    if (!existing) bindWorkspaceEditAuthority(doc, authority);
    else resumeLocalWorkspaceEditAuthority(doc);
    bindReference(doc, ref);
    // Replica readiness belongs to the first actual editor lease. A
    // dashboard-only borrower does not attach a helper or need a session query.
    const detachAgent = options.localAgent
      ? localAgentDocuments.register(doc, options.localAgent, undefined, {
          readyWithEditor: true,
          // Copying a large file must not come before its picture.
          prepareWhen: (start) => afterOpening(openingKey, start),
        })
      : undefined;
    return {
      doc,
      ref,
      durability: 'disk' as const,
      authority,
      storage: local.storage,
      flush: () => local.flush(),
      async close() {
        await detachAgent?.();
        // Accepted actions drain before their shared resources and IO retire.
        await local.close();
        abandonOpening(openingKey);
        retireLocalWorkspaceEditAuthority(doc);
      },
    };
  }
  function closeLocal(key: string, owner: LocalOwner): Promise<void> {
    owner.closing ??= owner.opening
      .then(async (resource) => {
        await resource.close();
        if (localOwners.get(key) === owner) localOwners.delete(key);
      })
      .catch((error) => {
        owner.closing = undefined;
        throw error;
      });
    return owner.closing;
  }
  const service: WorkspaceDocumentService = {
    hostedLifecycle,
    lifetime: options.lifetime,
    ...(options.localAgent ? { localAgent: options.localAgent } : {}),
    captureHosted,
    reference(workspaceId, origin) {
      if (origin) return parseWorkspaceRef({ workspaceId, origin });
      if (options.getDefaultOrigin)
        return parseWorkspaceRef({
          workspaceId,
          origin: options.getDefaultOrigin(),
        });
      const current = options.session?.getSnapshot();
      if (current?.status !== 'authenticated' || !options.apiUrl)
        throw new Error('WORKSPACE_ORIGIN_UNAVAILABLE');
      return parseWorkspaceRef({
        workspaceId,
        origin: {
          kind: 'hosted',
          endpoint: options.apiUrl,
          accountId: current.principal.userId,
          sessionId: current.principal.sessionId,
        },
      });
    },
    restore(input) {
      const current = options.session?.getSnapshot();
      if (current?.status !== 'authenticated') {
        const local = options.getDefaultOrigin?.();
        if (typeof input !== 'string' && local?.kind === 'local') {
          const saved = parseStoredWorkspaceRef(input);
          if (
            saved.origin.kind === 'local' &&
            saved.origin.accountId === local.accountId &&
            saved.origin.libraryId === local.libraryId
          )
            return parseWorkspaceRef(saved);
        }
        throw new Error('WORKSPACE_IDENTITY_UNAVAILABLE');
      }
      if (typeof input === 'string')
        return parseWorkspaceRef({
          workspaceId: input,
          origin: {
            kind: 'hosted',
            endpoint: options.apiUrl,
            accountId: current.principal.userId,
            sessionId: current.principal.sessionId,
          },
        });
      return restoreWorkspaceRef(parseStoredWorkspaceRef(input), {
        accountId: current.principal.userId,
        sessionId: current.principal.sessionId,
        endpoint: options.apiUrl,
      });
    },
    async storedDocumentBytes(input) {
      const ref = parseWorkspaceRef(input);
      if (ref.origin.kind !== 'local') return undefined;
      const { handle, bytes } = await acquireLocalHandle(ref);
      try {
        if (typeof bytes === 'number') return bytes;
        // An older shell returns only admission. Read the encoded journal
        // without materializing another Y.Doc in the editor process.
        const { checkpoint, updates } = await handle.journal.load(
          ref.workspaceId,
        );
        return updates.reduce(
          (sum, update) => sum + update.byteLength,
          checkpoint?.byteLength ?? 0,
        );
      } finally {
        await handle.close();
      }
    },
    async assertCanExport(input) {
      const ref = parseWorkspaceRef(input);
      if (ref.origin.kind === 'local') {
        const { handle: lease } = await acquireLocalHandle(ref);
        await lease.close();
        return;
      }
      const capture = captureHosted(ref);
      try {
        if (!capture.assertCanExport)
          throw new Error('Export permission is unavailable');
        await capture.assertCanExport();
      } finally {
        capture.releaseOrigin?.();
      }
    },
    async open(input, signal) {
      signal.throwIfAborted();
      const ref = parseWorkspaceRef(input);
      if (ref.origin.kind === 'local') {
        const { handle } = await acquireLocalHandle(ref);
        let consumed = false;
        try {
          const key = workspaceRefKey(ref);
          let owner = localOwners.get(key);
          // A card and an editor can both wait for the final close. The
          // first waiter installs their shared replacement before yielding.
          while (owner?.borrowers === 0) {
            await closeLocal(key, owner);
            signal.throwIfAborted();
            owner = localOwners.get(key);
          }
          if (!owner) {
            owner = { opening: openLocal(ref, handle), borrowers: 0 };
            consumed = true;
            localOwners.set(key, owner);
            const acquired = owner;
            void owner.opening.catch(() => {
              if (localOwners.get(key) === acquired) localOwners.delete(key);
            });
          }
          const acquired = owner;
          acquired.borrowers++;
          let released = false;
          const close = async () => {
            if (!released) {
              released = true;
              acquired.borrowers--;
            }
            if (acquired.borrowers === 0) await closeLocal(key, acquired);
          };
          try {
            if (!consumed) {
              consumed = true;
              await handle.close();
            }
            const resource = await acquired.opening;
            if (signal.aborted) {
              await close();
              signal.throwIfAborted();
            }
            return { ...resource, close };
          } catch (error) {
            if (!released) {
              released = true;
              acquired.borrowers--;
            }
            throw error;
          }
        } catch (error) {
          if (!consumed) await handle.close();
          throw error;
        }
      }
      for (;;) {
        signal.throwIfAborted();
        const configuration = captureHosted(ref);
        let transferred = false;
        let released = false;
        const releaseUnused = () => {
          if (!transferred && !released) {
            released = true;
            configuration.releaseOrigin?.();
          }
        };
        let opening: Promise<OpenResource> | undefined;
        const key = workspaceDbName(ref.workspaceId, configuration.cacheKey);
        try {
          const access = await configuration.readAccess?.();
          signal.throwIfAborted();
          if (access && !('kind' in access) && !access.capabilities.canView)
            throw new WorkspaceAccessDeniedError();
          opening = hostedLifecycle.open(key, (acquisitionSignal) => {
            transferred = true;
            return openHostedWorkspaceResource(
              { ...configuration, documentId: ref.workspaceId, children: null },
              options.getDocumentSync?.() ?? null,
              access,
              acquisitionSignal,
            );
          });
          const { resource, status } = await waitForHostedResource(
            opening,
            signal,
          );
          releaseUnused();
          if (status === 'reopen') {
            await hostedLifecycle.drain(key, opening);
            continue;
          }
          signal.throwIfAborted();
          bindReference(resource.document, ref);
          let closed = false;
          const result: OpenedWorkspace = {
            doc: resource.document,
            ref,
            durability: 'browser',
            authority: resource.authority,
            async close() {
              if (closed) return;
              closed = true;
              hostedBorrowers.delete(result);
              await hostedLifecycle.drain(key, opening!);
            },
          };
          hostedBorrowers.add(result);
          return result;
        } catch (error) {
          if (opening) await hostedLifecycle.drain(key, opening);
          releaseUnused();
          throw error;
        }
      }
    },
    async flush() {
      for (const opened of hostedBorrowers) await opened.doc.flushPersistence();
      const libraries = new Set<string>();
      for (const [key, owner] of localOwners) {
        // An opening reports its own failure and removes itself before it
        // can hand out a document. Only an acquired document owns edits.
        const opened = await owner.opening.catch(() => undefined);
        if (!opened) continue;
        // The last borrower can leave while hydration or a flush is pending.
        // Join that close (including a retry) instead of racing its storage.
        if (owner.borrowers > 0) await opened.flush();
        if (owner.borrowers === 0) await closeLocal(key, owner);
        else if (opened.ref.origin.kind === 'local')
          libraries.add(opened.ref.origin.libraryId);
      }
      for (const library of libraries) await flushPendingImports(library);
    },
  };
  return service;
}
