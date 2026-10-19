import { z } from 'zod';
import {
  DocumentUpdateRejectedError,
  isServerUpdateRejection,
} from './documentUpdateRejected';
import type { RpcSessionAuthority } from '@/features/auth/authSession';
import {
  createAuthorizedFetch,
  type SendRequest,
} from '@/features/auth/authorizedFetch';
import {
  DocumentSyncOutbox,
  documentSyncSourceKey,
  hasCompleteDocumentSyncOrigin,
  type DocumentSyncOrigin,
  type OutboxRecord,
  type SeedInput,
  type UpdateInput,
} from './outbox';
import type { TusTransport } from './tusTransport';
import { createUpdateCoverage, type CatchUpBasis } from './updateCoverage';

const seededReceipt = z.object({
  status: z.undefined().optional(),
  documentId: z.string(),
  generation: z.number().int().positive(),
  snapshotDigest: z.string(),
});
const seedReceipt = z.union([
  seededReceipt.extend({
    status: z.literal('existing'),
    requestDigest: z.string().regex(/^sha256:[0-9a-f]{64}$/),
    snapshotDigest: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  }),
  seededReceipt,
]);
const updateReceipt = z.object({
  generation: z.number().int().positive(),
  updateId: z.string(),
  serverSeq: z.number().int().positive(),
  stateHash: z.string().regex(/^sha256:[0-9a-f]{64}$/),
});
export type DocumentSyncReceipt =
  | z.infer<typeof seedReceipt>
  | z.infer<typeof updateReceipt>;
type Dependencies = {
  outbox: DocumentSyncOutbox;
  transport: {
    upload(
      record: OutboxRecord,
      signal?: AbortSignal,
    ): ReturnType<TusTransport['upload']>;
  };
  getAccountId(): string | null;
  createTicket(
    record: OutboxRecord,
    signal: AbortSignal,
  ): Promise<{ uploadId: string; url: string }>;
  commit(record: OutboxRecord, signal: AbortSignal): Promise<unknown>;
  authorizeRecovery?(record: OutboxRecord): Promise<void>;
  onBlocked?(record: OutboxRecord, error: unknown): void;
  onReceipt?(record: OutboxRecord, receipt: DocumentSyncReceipt): void;
};

/** One application-lifetime runner. enqueue resolves only after local durability. */
export class DocumentSyncCoordinator {
  private active: {
    accountId: string;
    controller: AbortController;
    promise: Promise<void>;
  } | null = null;
  private readonly dependencies: Dependencies;
  private readonly realtime = new Map<
    string,
    {
      workspaceId: string;
      accountId: string;
      origin?: DocumentSyncOrigin;
      operationId?: string;
      released: boolean;
      frozen: Promise<OutboxRecord>;
    }
  >();
  /** Frozen catch-ups by operation id, with the state each one brings the server to. */
  private readonly catchUps = new Map<string, CatchUpBasis>();
  /**
   * Workspaces whose queued updates wait for a catch-up to land: they depend
   * on history the server lacks, so committing them first is refused again.
   */
  private readonly recovering = new Set<string>();
  private workspaceKey(accountId: string, workspaceId: string): string {
    return JSON.stringify([accountId, workspaceId]);
  }
  private updateKey(input: UpdateInput): string {
    return JSON.stringify([
      input.accountId,
      input.workspaceId,
      input.generation,
      input.updateId,
    ]);
  }
  private realtimeHolds(
    operationId: string,
    workspaceId: string,
    accountId: string,
    origin?: DocumentSyncOrigin,
  ): boolean {
    return [...this.realtime.values()].some(
      (value) =>
        !value.released &&
        value.accountId === accountId &&
        (value.operationId === operationId ||
          (!value.operationId &&
            value.workspaceId === workspaceId &&
            (!hasCompleteDocumentSyncOrigin(value.origin) ||
              !hasCompleteDocumentSyncOrigin(origin) ||
              documentSyncSourceKey(accountId, workspaceId, value.origin) ===
                documentSyncSourceKey(accountId, workspaceId, origin)))),
    );
  }
  freezeRealtimeUpdate(
    input: UpdateInput,
    catchUp?: CatchUpBasis,
  ): Promise<void> {
    // Capture bytes/origin and reserve the WS owner before the first await. IDB also freezes synchronously.
    const key = this.updateKey(input);
    if (catchUp)
      this.recovering.add(
        this.workspaceKey(input.accountId, input.workspaceId),
      );
    const frozen = this.dependencies.outbox.freezeUpdate(input);
    const value = {
      workspaceId: input.workspaceId,
      accountId: input.accountId,
      origin: input.origin,
      released: false,
      frozen,
      operationId: undefined as string | undefined,
    };
    this.realtime.set(key, value);
    return frozen.then(
      (record) => {
        value.operationId = record.operationId;
        if (catchUp) this.catchUps.set(record.operationId, catchUp);
        if (
          record.origin?.endpoint !== input.origin?.endpoint ||
          record.origin?.sessionId !== input.origin?.sessionId ||
          record.origin?.linkId !== input.origin?.linkId
        )
          throw Object.assign(
            new Error(
              'The frozen operation belongs to a different original connection.',
            ),
            { status: 409 },
          );
      },
      (error) => {
        if (this.realtime.get(key) === value) this.realtime.delete(key);
        // A catch-up that never froze holds nothing back.
        if (catchUp)
          this.recovering.delete(
            this.workspaceKey(input.accountId, input.workspaceId),
          );
        throw error;
      },
    );
  }
  releaseRealtimeUpdate(input: UpdateInput): void {
    const key = this.updateKey(input);
    const value = this.realtime.get(key);
    if (!value) return;
    value.released = true;
    this.realtime.delete(key);
  }
  /**
   * The caller has proved this exact receipt against the canonical hash chain/op-log.
   * Resolves `true` when the receipt landed a catch-up and retired what it covers.
   */
  async acknowledgeRealtimeUpdate(
    input: UpdateInput,
    receipt: Extract<DocumentSyncReceipt, { updateId: string }>,
  ): Promise<boolean> {
    const parsed = updateReceipt.parse(receipt);
    if (
      parsed.generation !== input.generation ||
      parsed.updateId !== input.updateId
    )
      throw new Error('The realtime receipt does not match the frozen update.');
    const value = this.realtime.get(this.updateKey(input));
    if (!value) return false; // Staged recovery may already have consumed this exact identity.
    const record = await value.frozen;
    if (value.released || this.realtime.get(this.updateKey(input)) !== value)
      return false;
    if (this.dependencies.getAccountId() !== input.accountId)
      throw new Error('The upload account changed.');
    if (
      record.bytes.length !== input.bytes.length ||
      record.bytes.some((byte, index) => byte !== input.bytes[index])
    )
      throw new Error('The realtime receipt bytes do not match.');
    await this.dependencies.outbox.remove(record.operationId);
    this.releaseRealtimeUpdate(input);
    const recovered = await this.settleCatchUp(record);
    this.dependencies.onReceipt?.(record, parsed);
    return recovered;
  }

  /**
   * A record the server just accepted: when it was a catch-up, the server now
   * holds everything its basis proves, so the queued updates it covers retire.
   */
  private async settleCatchUp(record: OutboxRecord): Promise<boolean> {
    const catchUp = this.catchUps.get(record.operationId);
    if (!catchUp) return false;
    this.catchUps.delete(record.operationId);
    await this.retireCovered(
      record.accountId,
      record.workspaceId,
      catchUp.stateVector,
      record.bytes,
    );
    return true;
  }

  /**
   * Removes every queued update of the workspace that the server is proved to
   * hold already: a document at `stateVector` with the deletions `deletions`
   * carries contains everything it would write. Retirement is by content
   * proof, never by sequence; an update not covered stays queued. Updates a
   * live realtime client still owns are left to that client.
   */
  private async retireCovered(
    accountId: string,
    workspaceId: string,
    stateVector: Uint8Array,
    deletions: Uint8Array,
  ): Promise<number> {
    const { outbox } = this.dependencies;
    // Owned freezes still resolving their operation id must be known first.
    await Promise.allSettled(
      [...this.realtime.values()]
        .filter(
          (value) =>
            value.accountId === accountId && value.workspaceId === workspaceId,
        )
        .map((value) => value.frozen),
    );
    const owned = new Set(
      [...this.realtime.values()]
        .filter((value) => !value.released && value.operationId)
        .map((value) => value.operationId),
    );
    const covers = createUpdateCoverage(stateVector, deletions);
    let retired = 0;
    for (const entry of await outbox.listEntries(accountId)) {
      if (
        entry.workspaceId !== workspaceId ||
        entry.kind !== 'update' ||
        owned.has(entry.operationId)
      )
        continue;
      let record: OutboxRecord | null;
      try {
        record = await outbox.get(entry.operationId);
      } catch (error) {
        if (isLocalBlobReadFailure(error)) continue;
        throw error;
      }
      if (!record || !covers(record.bytes)) continue;
      await outbox.remove(record.operationId);
      this.catchUps.delete(record.operationId);
      retired += 1;
    }
    this.recovering.delete(this.workspaceKey(accountId, workspaceId));
    return retired;
  }

  /**
   * Retires the queued updates a document state the server already holds
   * covers — a catch-up that turned out to carry nothing the server lacked.
   * The caller resumes draining afterwards.
   */
  async retireCoveredUpdates(input: {
    accountId: string;
    workspaceId: string;
    stateVector: Uint8Array;
    deletions: Uint8Array;
  }): Promise<number> {
    if (this.dependencies.getAccountId() !== input.accountId)
      throw new Error('The upload account changed.');
    // Hold the workspace, then let any pass already committing it finish.
    this.recovering.add(this.workspaceKey(input.accountId, input.workspaceId));
    await this.stop();
    return this.retireCovered(
      input.accountId,
      input.workspaceId,
      input.stateVector,
      input.deletions,
    );
  }

  constructor(dependencies: Dependencies) {
    this.dependencies = dependencies;
  }

  async enqueueSeed(input: SeedInput): Promise<void> {
    await this.dependencies.outbox.freezeSeed(input);
  }

  hasPendingSeed(accountId: string, workspaceId: string): Promise<boolean> {
    return this.dependencies.outbox.hasSeed(accountId, workspaceId);
  }

  async hasPendingRecovery(
    accountId: string,
    workspaceId: string,
    origin?: DocumentSyncOrigin,
  ): Promise<boolean> {
    const entries = (
      await this.dependencies.outbox.listEntries(accountId)
    ).filter((entry) => entry.workspaceId === workspaceId);
    if (!hasCompleteDocumentSyncOrigin(origin))
      return entries.some(
        (entry) =>
          entry.kind === 'update' &&
          !this.realtimeHolds(entry.operationId, workspaceId, accountId),
      );
    const source = documentSyncSourceKey(accountId, workspaceId, origin);
    for (const entry of entries) {
      if (entry.kind === 'seed') return true; // Server identity remains a workspace-wide prerequisite.
      const metadata = await this.dependencies.outbox.getMetadata(
        entry.operationId,
      );
      if (!metadata) continue;
      if (entry.legacy || !hasCompleteDocumentSyncOrigin(metadata.origin))
        return true;
      if (
        documentSyncSourceKey(accountId, workspaceId, metadata.origin) ===
          source &&
        !this.realtimeHolds(
          entry.operationId,
          workspaceId,
          accountId,
          metadata.origin,
        )
      )
        return true;
    }
    return false;
  }

  hasPendingUpdate(accountId: string, workspaceId: string): Promise<boolean> {
    return this.dependencies.outbox.hasUpdate(accountId, workspaceId);
  }

  async enqueueUpdate(
    input: UpdateInput,
    catchUp?: CatchUpBasis,
  ): Promise<void> {
    const workspace = this.workspaceKey(input.accountId, input.workspaceId);
    if (catchUp) this.recovering.add(workspace);
    let record: OutboxRecord;
    try {
      record = await this.dependencies.outbox.freezeUpdate(input);
    } catch (error) {
      if (catchUp) this.recovering.delete(workspace);
      throw error;
    }
    if (catchUp) this.catchUps.set(record.operationId, catchUp);
    this.releaseRealtimeUpdate(input);
  }

  /** Deliberate retry retains each immutable operation and checks its original authority. */
  async retryDocument(accountId: string, workspaceId: string): Promise<void> {
    if (this.dependencies.getAccountId() !== accountId)
      throw new Error('The upload account changed.');
    if (!this.dependencies.authorizeRecovery)
      throw new Error('Fresh recovery authorization is unavailable.');
    const entries = await this.dependencies.outbox.listEntries(accountId);
    for (const entry of entries.filter(
      (entry) => entry.workspaceId === workspaceId,
    )) {
      const record = await this.dependencies.outbox.get(entry.operationId);
      if (!record) continue;
      await this.dependencies.authorizeRecovery(record);
      if (this.dependencies.getAccountId() !== accountId)
        throw new Error('The upload account changed.');
    }
    for (const [key, value] of this.realtime) {
      if (value.workspaceId === workspaceId && value.accountId === accountId) {
        value.released = true;
        this.realtime.delete(key);
      }
    }
    // A retained catch-up still drains first and retires what it covers.
    this.recovering.delete(this.workspaceKey(accountId, workspaceId));
    await this.resume(accountId);
  }

  resume(accountId: string): Promise<void> {
    if (this.dependencies.getAccountId() !== accountId)
      return Promise.reject(
        new Error('Sign in to the account that owns this upload.'),
      );
    if (this.active) {
      if (this.active.accountId === accountId) return this.active.promise;
      return this.stop().then(() => this.resume(accountId));
    }
    const controller = new AbortController();
    const promise = this.drain(accountId, controller.signal).finally(() => {
      if (this.active?.controller === controller) this.active = null;
    });
    this.active = { accountId, controller, promise };
    return promise;
  }

  async stop(): Promise<void> {
    const active = this.active;
    active?.controller.abort();
    await active?.promise.catch(() => undefined);
  }

  private async drain(accountId: string, signal: AbortSignal): Promise<void> {
    const { outbox, transport } = this.dependencies;
    const renewed = new Set<string>();
    const blockedDocuments = new Map<string, unknown>();
    const assertAccount = () => {
      signal.throwIfAborted();
      if (this.dependencies.getAccountId() !== accountId)
        throw new Error('The upload account changed.');
    };
    for (;;) {
      assertAccount();
      const records = await outbox.listEntries(accountId);
      const metadata = new Map<
        string,
        Awaited<ReturnType<DocumentSyncOutbox['getMetadata']>>
      >();
      const conservativeWorkspaces = new Set<string>();
      for (const entry of records) {
        const value = await outbox.getMetadata(entry.operationId);
        assertAccount();
        metadata.set(entry.operationId, value);
        if (
          entry.kind === 'seed' ||
          entry.legacy ||
          (value && !hasCompleteDocumentSyncOrigin(value.origin))
        )
          conservativeWorkspaces.add(entry.workspaceId);
      }
      const lane = (entry: { workspaceId: string; operationId: string }) =>
        documentSyncSourceKey(
          accountId,
          entry.workspaceId,
          conservativeWorkspaces.has(entry.workspaceId)
            ? undefined
            : metadata.get(entry.operationId)?.origin,
        );
      const legacyUpdates = new Set<string>();
      for (const entry of records) {
        if (entry.kind !== 'update' || !entry.legacy) continue;
        if (legacyUpdates.has(entry.workspaceId))
          blockedDocuments.set(
            lane(entry),
            Object.assign(
              new Error(
                'Pending updates from an older app have unknown order. This document needs recovery; its local bytes are preserved.',
              ),
              { code: 'OUTBOX_ORDER_UNKNOWN', workspaceId: entry.workspaceId },
            ),
          );
        legacyUpdates.add(entry.workspaceId);
      }
      // Establish document identity before committing any of its updates.
      // A catch-up carries the history later updates build on, so it goes first.
      records.sort(
        (a, b) =>
          Number(a.kind !== 'seed') - Number(b.kind !== 'seed') ||
          Number(!this.catchUps.has(a.operationId)) -
            Number(!this.catchUps.has(b.operationId)) ||
          a.sequence - b.sequence,
      );
      const heldDocuments = new Set<string>();
      const entry = records.find((candidate) => {
        if (
          blockedDocuments.has(lane(candidate)) ||
          heldDocuments.has(lane(candidate))
        )
          return false;
        if (
          candidate.kind === 'update' &&
          !this.catchUps.has(candidate.operationId) &&
          this.recovering.has(
            this.workspaceKey(accountId, candidate.workspaceId),
          )
        )
          return false;
        if (
          this.realtimeHolds(
            candidate.operationId,
            candidate.workspaceId,
            accountId,
            metadata.get(candidate.operationId)?.origin,
          )
        ) {
          heldDocuments.add(lane(candidate));
          return false;
        }
        return true;
      });
      if (!entry) {
        // Report the retained failure only after unrelated documents have drained.
        if (blockedDocuments.size) throw blockedDocuments.values().next().value;
        return;
      }
      let record: OutboxRecord | null;
      try {
        record = await outbox.get(entry.operationId);
      } catch (error) {
        // WebKit can fail to materialize one retained Blob with NotFoundError.
        // Keep that operation for a later retry, but let unrelated documents
        // reach the server instead of stalling the entire account behind it.
        if (!isLocalBlobReadFailure(error)) throw error;
        blockedDocuments.set(lane(entry), error);
        continue;
      }
      if (!record) continue;
      if (
        this.realtimeHolds(
          record.operationId,
          record.workspaceId,
          accountId,
          record.origin,
        )
      )
        continue;
      try {
        assertAccount();
        if (!record.uploadUrl) {
          const ticket = await this.dependencies.createTicket(record, signal);
          assertAccount();
          record = await outbox.setTransfer(record.operationId, {
            uploadUrl: ticket.url,
            uploadId: ticket.uploadId,
            state: 'transferring',
          });
        }
        let payload: unknown;
        try {
          let replayed = false;
          if (record.state !== 'committing') {
            assertAccount();
            try {
              const uploaded = await transport.upload(record, signal);
              assertAccount();
              if (uploaded.uploadId !== record.uploadId)
                throw new Error(
                  'The upload ticket does not match the pending bytes.',
                );
              record = await outbox.setTransfer(record.operationId, {
                uploadUrl: record.uploadUrl,
                uploadId: uploaded.uploadId,
                state: 'committing',
              });
            } catch (error) {
              if (!hasStatus(error, 403)) throw error;
              // HEAD has no error body. The authenticated commit resolves a lost
              // receipt or reports the exact ticket error; status alone cannot
              // distinguish expiry from revoked document/session authority.
              assertAccount();
              payload = await this.dependencies.commit(record, signal);
              replayed = true;
            }
          }
          assertAccount();
          if (!replayed)
            payload = await this.dependencies.commit(record, signal);
        } catch (error) {
          assertAccount();
          if (
            !hasStatus(error, 403) ||
            !('code' in error) ||
            error.code !== 'UPLOAD_ACCESS_DENIED' ||
            renewed.has(record.operationId)
          )
            throw error;
          renewed.add(record.operationId);
          // Ticket issuance rechecks document authority. Keep the old durable
          // record until a replacement is authorized and saved atomically.
          const ticket = await this.dependencies.createTicket(record, signal);
          assertAccount();
          await outbox.setTransfer(record.operationId, {
            uploadUrl: ticket.url,
            uploadId: ticket.uploadId,
            state: 'transferring',
          });
          continue;
        }
        assertAccount();
        let receipt: DocumentSyncReceipt;
        if (record.kind === 'seed') {
          receipt = seedReceipt.parse(payload);
          if (
            receipt.documentId !== record.workspaceId ||
            (receipt.status === 'existing'
              ? receipt.requestDigest
              : receipt.snapshotDigest
            ).replace(/^sha256:/, '') !== record.sha256
          )
            throw new Error(
              'The document receipt does not match the pending snapshot.',
            );
        } else {
          receipt = updateReceipt.parse(payload);
          if (
            receipt.generation !== record.generation ||
            receipt.updateId !== record.updateId
          )
            throw new Error(
              'The update receipt does not match the pending update.',
            );
        }
        await outbox.remove(record.operationId);
        if (record.kind === 'update') await this.settleCatchUp(record);
        this.dependencies.onReceipt?.(record, receipt);
      } catch (error) {
        assertAccount();
        if (!isDocumentFailure(error)) throw error;
        // A refused update is named as such, never left to read as an access answer.
        const failure = isServerUpdateRejection(error)
          ? new DocumentUpdateRejectedError('server', error.code, {
              cause: error,
            })
          : error;
        // Retain the failed operation and every later operation for this document.
        // A future explicit drain may retry it; this pass must not spin on it.
        blockedDocuments.set(lane(record), failure);
        this.dependencies.onBlocked?.(record, failure);
      }
    }
  }
}

function isDocumentFailure(error: unknown): boolean {
  if (isLocalBlobReadFailure(error)) return true;
  if (error === null || typeof error !== 'object' || !('status' in error))
    return false;
  const { status } = error;
  if (status === 403)
    return (
      'code' in error &&
      (error.code === 'LOCAL_DOCUMENT_ACCESS_DENIED' ||
        error.code === 'UPLOAD_ACCESS_DENIED')
    );
  // Unknown authority failures stop the account, as do network/rate-limit errors.
  return (
    typeof status === 'number' &&
    status >= 400 &&
    status < 500 &&
    status !== 401 &&
    status !== 408 &&
    status !== 429
  );
}

function isLocalBlobReadFailure(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === 'object' &&
    'name' in error &&
    error.name === 'NotFoundError'
  );
}

/** Document endpoints stay here; the byte transport has no document semantics. */
export function createDocumentSyncHttp(input: {
  baseUrl: string;
  session: RpcSessionAuthority;
  getAccountId(): string | null;
  fetch?: SendRequest;
  authorizeOrigin?(record: OutboxRecord): Promise<Record<string, string>>;
  assertOrigin?(record: OutboxRecord): void;
}): Pick<Dependencies, 'createTicket' | 'commit'> {
  const base = new URL(input.baseUrl);
  async function request(
    record: OutboxRecord,
    operation: string,
    body: unknown,
    signal: AbortSignal,
  ): Promise<unknown> {
    const assertAccount = () => {
      signal.throwIfAborted();
      input.assertOrigin?.(record);
      if (input.getAccountId() !== record.accountId)
        throw new Error('The upload account changed.');
    };
    const originHeaders = await input.authorizeOrigin?.(record);
    // Fenced again right before each send: authorizing may wait on a rotation.
    const fetch = createAuthorizedFetch(input.session, {
      fetch: input.fetch,
      beforeSend: assertAccount,
    });
    assertAccount();
    const response = await fetch(
      new URL(
        `/rpc/documents/${encodeURIComponent(record.workspaceId)}/${operation}`,
        base,
      ),
      {
        method: 'POST',
        signal,
        headers: { 'content-type': 'application/json', ...originHeaders },
        body: JSON.stringify(body),
      },
    );
    if (!response.ok) {
      const payload: unknown = await response.json().catch(() => null);
      const code = z.object({ error: z.string() }).safeParse(payload);
      throw Object.assign(
        new Error('Could not sync this document. Please retry.'),
        {
          status: response.status,
          code: code.success ? code.data.error : null,
        },
      );
    }
    const value: unknown = await response.json();
    assertAccount();
    return value;
  }
  return {
    async createTicket(record, signal) {
      const ticket = z
        .object({ uploadId: z.string().min(1), url: z.string() })
        .parse(
          await request(
            record,
            `uploads/${record.kind}`,
            { byteLength: record.byteLength, sha256: record.sha256 },
            signal,
          ),
        );
      const url = new URL(ticket.url, base);
      if (
        url.origin !== base.origin ||
        url.pathname !== `/rpc/uploads/${ticket.uploadId}` ||
        url.search ||
        url.hash
      )
        throw new Error('The server returned an invalid upload address.');
      return { uploadId: ticket.uploadId, url: url.href };
    },
    commit(record, signal) {
      return request(
        record,
        record.kind === 'seed' ? 'seed/commit' : 'updates/commit',
        record.kind === 'seed'
          ? { uploadId: record.uploadId, idempotencyKey: record.operationId }
          : {
              uploadId: record.uploadId,
              generation: record.generation,
              updateId: record.updateId,
            },
        signal,
      );
    },
  };
}

function hasStatus(
  error: unknown,
  status: number,
): error is object & { status: number } {
  return (
    error !== null &&
    typeof error === 'object' &&
    'status' in error &&
    error.status === status
  );
}
