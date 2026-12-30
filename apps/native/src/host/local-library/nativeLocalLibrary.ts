import { parseLocalLibraryIdentity } from '@repo/product/platform';
import { readLibraryRecords } from './readLibraryRecords';
import { createJournalCompactor } from './journalCompactor';
import { compactInWorker } from './checkpointWorker';
import type {
  LocalLibraryHandle,
  LocalLibraryHost,
  LocalLibraryIdentityStore,
} from '@repo/product/platform';
import {
  WorkspaceWriteError,
  createVersionedKeyedValueStore,
  createJournalWorkspaceStorage,
  type WorkspaceReservation,
  type WorkspaceJournal,
  type WorkspaceJournalSize,
  type WorkspaceWriteReceipt,
} from '@repo/workspace/persistence';
import {
  decodeLibraryFrame,
  encodeLibraryFrame,
  isLibraryRecord,
  librarySequence,
  libraryString,
  LIBRARY_FRAME_MAX_BODY,
} from './localLibraryCodec';
export interface NativeLibraryTransport {
  onWrite?(): void;
  invoke(
    command: string,
    input?: Record<string, unknown> | Uint8Array,
  ): Promise<unknown>;
}
interface SharedHandle {
  handleId: string;
  libraryId: string;
  accountId: string;
  generation: number;
  borrowers: number;
  retiring: boolean;
  closed: boolean;
  closing?: Promise<void>;
  pending: Set<Promise<unknown>>;
  journal?: WorkspaceJournal;
  compactor?: ReturnType<typeof createJournalCompactor>;
  /** Settles with the last queued load, and never holds what it read. */
  loadTail: Promise<void>;
}
function writeFailure(cause: unknown): WorkspaceWriteError {
  if (cause instanceof WorkspaceWriteError) return cause;
  const outcome =
    isLibraryRecord(cause) && cause.outcome === 'not-committed'
      ? 'not-committed'
      : 'unknown';
  const code =
    isLibraryRecord(cause) && typeof cause.code === 'string'
      ? cause.code
      : 'LOCAL_LIBRARY_TRANSPORT_FAILED';
  return new WorkspaceWriteError(outcome, code, { cause });
}
function parseReceipt(
  value: unknown,
  shared: SharedHandle,
  operationId?: string,
  streamId?: string,
): WorkspaceWriteReceipt {
  if (!isLibraryRecord(value)) throw new Error('INVALID_LIBRARY_RECEIPT');
  const receipt = {
    libraryId: libraryString(value.libraryId),
    workspaceId:
      value.workspaceId === null ? null : libraryString(value.workspaceId),
    operationId: libraryString(value.operationId),
    sequence: librarySequence(value.sequence),
  };
  if (
    receipt.libraryId !== shared.libraryId ||
    receipt.sequence === '0' ||
    (operationId !== undefined && receipt.operationId !== operationId) ||
    (streamId !== undefined &&
      receipt.workspaceId !== (streamId === 'catalog' ? null : streamId))
  )
    throw new Error('INVALID_LIBRARY_RECEIPT');
  return receipt;
}
/** Exact host lifetime; this map owns borrowed/in-flight native leases, not derived cache data. */
export function createNativeLocalLibrary(
  transport: NativeLibraryTransport,
): LocalLibraryHost & { readonly identity: LocalLibraryIdentityStore } {
  let generation = 0;
  let verificationGeneration = 0;
  let identityReadGeneration = 0;
  let verifyingAccount: string | null = null;
  let activeAccount: string | null = null;
  const handles = new Map<string, Promise<SharedHandle>>();
  const assertActive = (shared: SharedHandle) => {
    if (
      shared.closed ||
      shared.generation !== generation ||
      shared.accountId !== activeAccount
    )
      throw new WorkspaceWriteError('unknown', 'LOCAL_LIBRARY_HANDLE_RETIRED');
  };
  async function io(
    shared: SharedHandle,
    operation: string,
    metadata: Record<string, unknown> = {},
    body?: Uint8Array,
  ) {
    let frame: Uint8Array;
    try {
      frame = encodeLibraryFrame(
        { ...metadata, handleId: shared.handleId, operation },
        body,
      );
    } catch (cause) {
      throw new WorkspaceWriteError('not-committed', 'INVALID_LIBRARY_FRAME', {
        cause,
      });
    }
    try {
      const decoded = decodeLibraryFrame(
        await transport.invoke('local_library_io', frame),
      );
      if (decoded.header.kind === 'error') throw decoded.header;
      return decoded;
    } catch (cause) {
      throw writeFailure(cause);
    }
  }
  /** One exact native handle owns staging, ordered chunks and final publication. */
  async function transfer(
    shared: SharedHandle,
    operation:
      | 'append_start'
      | 'publish_migration_start'
      | 'checkpoint_start'
      | 'values_cas_start',
    metadata: Record<string, unknown>,
    body: Uint8Array,
    signal?: AbortSignal,
  ) {
    const started = await io(shared, operation, {
      ...metadata,
      totalLength: String(body.byteLength),
    });
    const transferId = libraryString(started.header.transferId);
    try {
      for (
        let offset = 0;
        offset < body.byteLength;
        offset += LIBRARY_FRAME_MAX_BODY
      ) {
        signal?.throwIfAborted();
        await io(
          shared,
          'append_part',
          { transferId, offset: String(offset) },
          body.subarray(offset, offset + LIBRARY_FRAME_MAX_BODY),
        );
        if (operation !== 'checkpoint_start') transport.onWrite?.();
      }
      signal?.throwIfAborted();
      return await io(shared, 'append_commit', { transferId });
    } catch (error) {
      await io(shared, 'append_abort', { transferId }).catch(() => {});
      throw error;
    }
  }
  async function openLibrary(
    accountId: string,
    libraryId?: string,
    provided?: unknown,
  ): Promise<LocalLibraryHandle> {
    if (activeAccount !== accountId)
      throw new Error('LOCAL_LIBRARY_ACCOUNT_UNVERIFIED');
    const current = generation;
    const handleKey = JSON.stringify([
      accountId,
      libraryId ?? null,
      provided ? 'provided' : 'library',
    ]);
    let opening = handles.get(handleKey);
    if (opening && provided && isLibraryRecord(provided)) {
      await transport.invoke('local_library_close', {
        handleId: libraryString(provided.handleId),
      });
    }
    if (!opening) {
      opening = (
        provided
          ? Promise.resolve(provided)
          : transport.invoke('local_library_open', {
              accountId,
              ...(libraryId ? { libraryId } : {}),
            })
      ).then((value) => {
        if (!isLibraryRecord(value)) throw new Error('INVALID_LIBRARY_HANDLE');
        const shared: SharedHandle = {
          handleId: libraryString(value.handleId),
          libraryId: libraryString(value.libraryId),
          accountId: libraryString(value.accountId),
          generation: current,
          borrowers: 0,
          retiring: false,
          closed: false,
          pending: new Set(),
          loadTail: Promise.resolve(),
        };
        try {
          assertActive(shared);
          if (libraryId !== undefined && shared.libraryId !== libraryId)
            throw new Error('LOCAL_LIBRARY_IDENTITY_MISMATCH');
        } catch (error) {
          void transport
            .invoke('local_library_close', { handleId: shared.handleId })
            .catch(() => {});
          throw error;
        }
        return shared;
      });
      handles.set(handleKey, opening);
      void opening.catch(() => {
        if (handles.get(handleKey) === opening) handles.delete(handleKey);
      });
    }
    const shared = await opening;
    const closeShared = (): Promise<void> => {
      shared.retiring = true;
      return (shared.closing ??= (async () => {
        await shared.compactor?.close();
        await shared.loadTail;
        await Promise.allSettled([...shared.pending]);
        await transport.invoke('local_library_close', {
          handleId: shared.handleId,
        });
        shared.closed = true;
        if (handles.get(handleKey) === opening) handles.delete(handleKey);
      })().catch((error) => {
        shared.closing = undefined;
        throw error;
      }));
    };
    if (shared.retiring) {
      await closeShared();
      return openLibrary(accountId, libraryId);
    }
    assertActive(shared);
    shared.borrowers++;
    let closed = false;
    const compactionHolds = new Set<() => void>();
    const deferCompaction = (streamId: string) =>
      shared.compactor?.hold(streamId) ?? (() => {});
    function run<T>(action: () => Promise<T>): Promise<T> {
      try {
        assertActive(shared);
      } catch (cause) {
        return Promise.reject(cause);
      }
      const pending = action()
        .then((value) => {
          assertActive(shared);
          return value;
        })
        .catch((cause) => {
          throw writeFailure(cause);
        });
      shared.pending.add(pending);
      void pending
        .finally(() => {
          shared.pending.delete(pending);
        })
        .catch(() => {});
      return pending;
    }
    function withLoad<T>(action: () => Promise<T>): Promise<T> {
      const loading = shared.loadTail.then(() => run(action));
      shared.loadTail = loading.then(
        () => {},
        () => {},
      );
      return loading;
    }
    function writeUpdate(
      input: Parameters<WorkspaceJournal['append']>[0],
      expectedSequence?: string,
    ): Promise<WorkspaceWriteReceipt> {
      return run(async () => {
        const metadata = {
          streamId: input.streamId,
          operationId: input.operationId,
          ...(expectedSequence === undefined ? {} : { expectedSequence }),
        };
        const operation =
          expectedSequence === undefined ? 'append' : 'publish_migration';
        const response =
          input.update.byteLength <= LIBRARY_FRAME_MAX_BODY
            ? await io(shared, operation, metadata, input.update)
            : await transfer(
                shared,
                expectedSequence === undefined
                  ? 'append_start'
                  : 'publish_migration_start',
                metadata,
                input.update,
              );
        const receipt = parseReceipt(
          response.header.receipt,
          shared,
          input.operationId,
          input.streamId,
        );
        transport.onWrite?.();
        shared.compactor?.appended(input);
        return receipt;
      });
    }
    const load = (streamId: string, signal?: AbortSignal) =>
      withLoad(async () => {
        signal?.throwIfAborted();
        const started = await io(shared, 'load_start', { streamId });
        const loadId = libraryString(started.header.loadId);
        if (typeof started.header.hasCheckpoint !== 'boolean')
          throw new Error('INVALID_LIBRARY_LOAD');
        const updateCount = Number(librarySequence(started.header.updateCount));
        const records = await readLibraryRecords(
          (op, meta) => io(shared, op, meta),
          loadId,
          updateCount + (started.header.hasCheckpoint ? 1 : 0),
          signal,
        );
        return {
          // Rust read_stream verified every digest, predecessor and the head.
          verified: true as const,
          checkpoint: started.header.hasCheckpoint ? records.shift()! : null,
          updates: records,
          sequence: librarySequence(started.header.sequence),
        };
      });
    const journalSize = (streamId: string): Promise<WorkspaceJournalSize> =>
      run(async () => {
        const { header } = await io(shared, 'journal_size', { streamId });
        return {
          checkpointBytes: Number(librarySequence(header.checkpointBytes)),
          updateCount: Number(librarySequence(header.updateCount)),
          updateBytes: Number(librarySequence(header.updateBytes)),
          largestUpdateBytes: Number(
            librarySequence(header.largestUpdateBytes),
          ),
        };
      });
    const checkpoint = (
      streamId: string,
      throughSequence: string,
      snapshot: Uint8Array,
      signal?: AbortSignal,
    ) =>
      run(async () => {
        await transfer(
          shared,
          'checkpoint_start',
          { streamId, throughSequence },
          snapshot,
          signal,
        );
      });
    const journal: WorkspaceJournal = {
      append: (input) => writeUpdate(input),
      publishMigration: (input) => writeUpdate(input, input.expectedSequence),
      deferCompaction,
      resolveReceipt: (operationId) =>
        run(async () => {
          const reply = await io(shared, 'resolve_receipt', {
            operationId,
          });
          return reply.header.receipt === null
            ? null
            : parseReceipt(reply.header.receipt, shared, operationId);
        }),
      flush: () =>
        run(async () => {
          await io(shared, 'flush');
        }),
      offerCheckpoint: (offer) => shared.compactor?.offered(offer),
      checkpoint: (streamId, throughSequence, snapshot) =>
        checkpoint(streamId, throughSequence, snapshot),
      load: (streamId) => load(streamId),
    };
    shared.journal ??= journal;
    shared.compactor ??= createJournalCompactor(
      { size: journalSize, load, checkpoint },
      compactInWorker,
    );
    const borrowed = <T>(action: () => Promise<T>): Promise<T> =>
      closed
        ? Promise.reject(
            new WorkspaceWriteError('unknown', 'LOCAL_LIBRARY_HANDLE_RETIRED'),
          )
        : action();
    const borrowedJournal: WorkspaceJournal = {
      append: (input) => borrowed(() => shared.journal!.append(input)),
      publishMigration: (input) =>
        borrowed(() => shared.journal!.publishMigration(input)),
      deferCompaction: (streamId) => {
        if (closed) return () => {};
        const release = deferCompaction(streamId);
        const resume = () => {
          if (compactionHolds.delete(resume)) release();
        };
        compactionHolds.add(resume);
        return resume;
      },
      load: (stream) => borrowed(() => shared.journal!.load(stream)),
      checkpoint: (stream, sequence, snapshot) =>
        borrowed(() => shared.journal!.checkpoint(stream, sequence, snapshot)),
      resolveReceipt: (id) =>
        borrowed(() => shared.journal!.resolveReceipt(id)),
      flush: () => borrowed(() => shared.journal!.flush()),
    };
    const values = createVersionedKeyedValueStore({
      getMany: (keys) =>
        borrowed(() =>
          withLoad(async () => {
            if (keys.length === 0) return [];
            const started = await io(
              shared,
              'values_get_start',
              {},
              new TextEncoder().encode(JSON.stringify(keys)),
            );
            const inline = started.header.versions;
            const records = await readLibraryRecords(
              (op, meta) => io(shared, op, meta),
              libraryString(started.header.loadId),
              Array.isArray(inline)
                ? inline.filter((version: unknown) => version !== null).length
                : Number(librarySequence(started.header.recordCount)),
            );
            const versions: unknown =
              inline ??
              JSON.parse(
                new TextDecoder('utf-8', { fatal: true }).decode(
                  records.shift(),
                ),
              );
            if (!Array.isArray(versions) || versions.length !== keys.length)
              throw new Error('INVALID_VALUE_SNAPSHOT');
            const parsed = versions.map((version: unknown) =>
              version === null ? null : librarySequence(version),
            );
            if (
              records.length !==
              parsed.filter((version) => version !== null).length
            )
              throw new Error('INVALID_VALUE_SNAPSHOT');
            let next = 0;
            return parsed.map((version) => ({
              version,
              value: version === null ? undefined : records[next++],
            }));
          }),
        ),
      compareExchange: (key, expectedVersion, value) =>
        borrowed(() =>
          run(async () => {
            const reply =
              value !== undefined && value.byteLength > LIBRARY_FRAME_MAX_BODY
                ? await transfer(
                    shared,
                    'values_cas_start',
                    { key, expectedVersion },
                    value,
                  )
                : await io(
                    shared,
                    'values_cas',
                    { key, expectedVersion, delete: value === undefined },
                    value,
                  );
            const result = reply.header.result;
            if (!isLibraryRecord(result) || typeof result.applied !== 'boolean')
              throw new Error('INVALID_VALUE_RECEIPT');
            const version =
              result.version === null ? null : librarySequence(result.version);
            if (result.applied) transport.onWrite?.();
            return { applied: result.applied, version };
          }),
        ),
    });
    function own(reservation: WorkspaceReservation) {
      if (reservation.libraryId !== shared.libraryId)
        throw new Error('FOREIGN_LIBRARY_RESERVATION');
    }
    const mark = (reservation: WorkspaceReservation, state: string) =>
      borrowed(() =>
        run(async () => {
          own(reservation);
          await io(shared, 'reservation_mark', { reservation, state });
        }),
      );
    const storage = createJournalWorkspaceStorage({
      libraryId: shared.libraryId,
      journal: shared.journal,
      reserve: (workspaceId, attemptId) =>
        borrowed(() =>
          run(async () => {
            const reply = await io(shared, 'reserve_workspace', {
              streamId: workspaceId,
              attemptId,
            });
            const raw = reply.header.reservation;
            if (!isLibraryRecord(raw)) throw new Error('INVALID_RESERVATION');
            const reservation = {
              libraryId: libraryString(raw.libraryId),
              workspaceId: libraryString(raw.workspaceId),
              attemptId: libraryString(raw.attemptId),
              token: libraryString(raw.token),
            };
            own(reservation);
            if (
              reservation.workspaceId !== workspaceId ||
              reservation.attemptId !== attemptId
            )
              throw new Error('INVALID_RESERVATION');
            return reservation;
          }),
        ),
      inspect: (reservation) =>
        borrowed(() =>
          run(async () => {
            own(reservation);
            const reply = await io(shared, 'reservation_state', {
              reservation,
            });
            const state = reply.header.state;
            if (
              state !== 'reserved' &&
              state !== 'populated' &&
              state !== 'published'
            )
              throw new Error('INVALID_RESERVATION');
            return state;
          }),
        ),
      restartReserved: (reservation) =>
        borrowed(() =>
          run(async () => {
            own(reservation);
            await io(shared, 'reservation_restart', { reservation });
          }),
        ),
      markPopulated: (reservation) => mark(reservation, 'populated'),
      markPublished: (reservation) => mark(reservation, 'published'),
      releaseOwned: (reservation) =>
        borrowed(() =>
          run(async () => {
            own(reservation);
            await io(shared, 'reservation_release', { reservation });
          }),
        ),
    });
    return {
      libraryId: shared.libraryId,
      accountId: shared.accountId,
      journal: borrowedJournal,
      values,
      storage: {
        ...storage,
        forDocument(workspaceId, openingUpdateLimit) {
          const binding = storage.forDocument(workspaceId, openingUpdateLimit);
          return {
            poolKey: JSON.stringify([
              'native-account',
              shared.accountId,
              binding.poolKey,
            ]),
            create(name, doc) {
              if (closed || shared.retiring)
                throw new Error('LOCAL_LIBRARY_HANDLE_RETIRED');
              assertActive(shared);
              const provider = binding.create(name, doc);
              shared.borrowers++;
              // The catalog stays open for the library's whole life.
              const documentClosed =
                workspaceId === 'catalog'
                  ? undefined
                  : shared.compactor?.documentOpened();
              const destroy = provider.destroy.bind(provider);
              let released = false;
              let destroying: Promise<void> | undefined;
              provider.destroy = () =>
                (destroying ??= (async () => {
                  await destroy();
                  documentClosed?.();
                  if (!released) {
                    released = true;
                    shared.borrowers--;
                  }
                  if (shared.borrowers === 0) await closeShared();
                })().catch((error) => {
                  destroying = undefined;
                  throw error;
                }));
              return provider;
            },
          };
        },
      },
      reveal: () =>
        borrowed(() =>
          run(async () => {
            await transport.invoke('local_library_reveal', {
              handleId: shared.handleId,
            });
          }),
        ),
      assertCanOpenDocument: (workspaceId) =>
        borrowed(() =>
          run(async () => {
            const { header } = await io(shared, 'document_admission', {
              streamId: workspaceId,
            });
            if (header.documentBytes !== undefined)
              return Number(librarySequence(header.documentBytes));
          }),
        ),
      async close() {
        if (!closed) {
          closed = true;
          shared.borrowers--;
        }
        try {
          if (shared.borrowers === 0) await closeShared();
        } finally {
          for (const release of compactionHolds) release();
        }
      },
    };
  }
  const host: LocalLibraryHost & {
    readonly identity: LocalLibraryIdentityStore;
  } = {
    recovery: {
      async listCopies(accountId, libraryId) {
        if (activeAccount !== accountId)
          throw new Error('LOCAL_LIBRARY_ACCOUNT_UNVERIFIED');
        const ticket = verificationGeneration;
        const raw = await transport.invoke('local_library_recovery_copies', {
          accountId,
          libraryId,
        });
        if (ticket !== verificationGeneration || activeAccount !== accountId)
          throw new Error('LOCAL_LIBRARY_VERIFICATION_RETIRED');
        if (!Array.isArray(raw)) throw new Error('INVALID_RECOVERY_COPIES');
        return raw.map((value) => {
          if (
            !isLibraryRecord(value) ||
            typeof value.createdAtMs !== 'number' ||
            !Number.isSafeInteger(value.createdAtMs) ||
            value.createdAtMs < 0 ||
            typeof value.schemaVersion !== 'number' ||
            !Number.isSafeInteger(value.schemaVersion) ||
            value.schemaVersion < 1
          )
            throw new Error('INVALID_RECOVERY_COPY');
          const copyId = libraryString(value.copyId);
          if (!/^(0|[1-9][0-9]*)-[0-9a-f]{32}$/.test(copyId))
            throw new Error('INVALID_RECOVERY_COPY');
          return {
            copyId,
            createdAtMs: value.createdAtMs,
            sequence: librarySequence(value.sequence),
            schemaVersion: value.schemaVersion,
          };
        });
      },
      async restoreCopy(accountId, libraryId, copyId, attemptId) {
        if (activeAccount !== accountId)
          throw new Error('LOCAL_LIBRARY_ACCOUNT_UNVERIFIED');
        const ticket = ++verificationGeneration;
        const raw = await transport.invoke('local_library_restore_copy', {
          accountId,
          libraryId,
          copyId,
          attemptId,
        });
        if (ticket !== verificationGeneration || activeAccount !== accountId)
          throw new Error('LOCAL_LIBRARY_VERIFICATION_RETIRED');
        if (!isLibraryRecord(raw) || raw.accountId !== accountId)
          throw new Error('INVALID_RECOVERY_HANDLE');
        generation++;
        handles.clear();
        return openLibrary(accountId, libraryString(raw.libraryId), raw);
      },
      async reveal(accountId, libraryId) {
        if (activeAccount !== accountId)
          throw new Error('LOCAL_LIBRARY_ACCOUNT_UNVERIFIED');
        await transport.invoke('local_library_recovery_reveal', {
          accountId,
          libraryId,
        });
      },
    },
    identity: {
      async read() {
        const ticket = verificationGeneration;
        const readTicket = ++identityReadGeneration;
        const raw = await transport.invoke('local_library_read_identity', {
          epoch: crypto.randomUUID(),
        });
        if (
          ticket !== verificationGeneration ||
          readTicket !== identityReadGeneration
        )
          throw new Error('LOCAL_LIBRARY_VERIFICATION_RETIRED');
        if (raw === null) return null;
        const identity = parseLocalLibraryIdentity(raw);
        if (
          verifyingAccount !== null &&
          verifyingAccount !== identity.accountId
        )
          throw new Error('LOCAL_LIBRARY_VERIFICATION_RETIRED');
        if (activeAccount !== identity.accountId) {
          generation++;
          handles.clear();
          activeAccount = identity.accountId;
        }
        return identity;
      },
      async remember(input) {
        const identity = parseLocalLibraryIdentity(input);
        if (activeAccount !== identity.accountId)
          throw new Error('LOCAL_LIBRARY_ACCOUNT_UNVERIFIED');
        const ticket = verificationGeneration;
        const owned = await Promise.all([...handles.values()]);
        if (ticket !== verificationGeneration)
          throw new Error('LOCAL_LIBRARY_VERIFICATION_RETIRED');
        const handle = owned.find(
          (handle) =>
            handle.accountId === identity.accountId &&
            handle.libraryId === identity.libraryId &&
            handle.borrowers > 0,
        );
        if (!handle) throw new Error('LOCAL_LIBRARY_ACCOUNT_UNVERIFIED');
        assertActive(handle);
        const saved = parseLocalLibraryIdentity(
          await transport.invoke('local_library_remember_identity', {
            handleId: handle.handleId,
          }),
        );
        if (
          ticket !== verificationGeneration ||
          saved.accountId !== identity.accountId ||
          saved.libraryId !== identity.libraryId
        )
          throw new Error('LOCAL_LIBRARY_VERIFICATION_RETIRED');
      },
      async forget() {
        ++verificationGeneration;
        await transport.invoke('local_library_forget_identity');
        generation++;
        activeAccount = null;
        verifyingAccount = null;
        handles.clear();
      },
    },
    async verifyAccount(input) {
      const current = ++verificationGeneration;
      verifyingAccount = input.accountId;
      if (activeAccount !== input.accountId) {
        generation++;
        activeAccount = null;
        handles.clear();
      }
      libraryString(input.accountId);
      libraryString(input.epoch);
      try {
        await transport.invoke('local_library_verify_account', { ...input });
        if (verificationGeneration !== current)
          throw new Error('LOCAL_LIBRARY_VERIFICATION_RETIRED');
        activeAccount = input.accountId;
      } finally {
        if (verificationGeneration === current) verifyingAccount = null;
      }
    },
    open: (accountId, libraryId) => openLibrary(accountId, libraryId),
  };
  return host;
}
