import { z } from 'zod';
import type { RpcSessionAuthority } from '@/features/auth/authSession';
import {
  DocumentSyncOutbox,
  type OutboxRecord,
  type SeedInput,
  type UpdateInput,
} from './outbox';
import type { TusTransport } from './tusTransport';

const seedReceipt = z.object({
  documentId: z.string(),
  generation: z.number().int().positive(),
  snapshotDigest: z.string(),
});
const updateReceipt = z.object({
  generation: z.number().int().positive(),
  updateId: z.string(),
  serverSeq: z.number().int().positive(),
  stateHash: z.string().min(1),
});
export type DocumentSyncReceipt =
  | z.infer<typeof seedReceipt>
  | z.infer<typeof updateReceipt>;
type Dependencies = {
  outbox: DocumentSyncOutbox;
  transport: TusTransport;
  getAccountId(): string | null;
  createTicket(
    record: OutboxRecord,
    signal: AbortSignal,
  ): Promise<{ uploadId: string; url: string }>;
  commit(record: OutboxRecord, signal: AbortSignal): Promise<unknown>;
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

  constructor(dependencies: Dependencies) {
    this.dependencies = dependencies;
  }

  async enqueueSeed(input: SeedInput): Promise<void> {
    await this.dependencies.outbox.freezeSeed(input);
  }

  async enqueueUpdate(input: UpdateInput): Promise<void> {
    await this.dependencies.outbox.freezeUpdate(input);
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
    const assertAccount = () => {
      signal.throwIfAborted();
      if (this.dependencies.getAccountId() !== accountId)
        throw new Error('The upload account changed.');
    };
    for (;;) {
      assertAccount();
      const records = await outbox.list(accountId);
      // Establish document identity before committing any of its updates.
      records.sort(
        (a, b) => Number(a.kind !== 'seed') - Number(b.kind !== 'seed'),
      );
      let record = records[0];
      if (!record) return;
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
      if (record.state !== 'committing') {
        assertAccount();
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
      }
      assertAccount();
      const payload = await this.dependencies.commit(record, signal);
      assertAccount();
      let receipt: DocumentSyncReceipt;
      if (record.kind === 'seed') {
        receipt = seedReceipt.parse(payload);
        if (
          receipt.documentId !== record.workspaceId ||
          receipt.snapshotDigest.replace(/^sha256:/, '') !== record.sha256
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
      this.dependencies.onReceipt?.(record, receipt);
      await outbox.remove(record.operationId);
    }
  }
}

/** Document endpoints stay here; the byte transport has no document semantics. */
export function createDocumentSyncHttp(input: {
  baseUrl: string;
  session: RpcSessionAuthority;
  getAccountId(): string | null;
  fetch?: typeof globalThis.fetch;
}): Pick<Dependencies, 'createTicket' | 'commit'> {
  const base = new URL(input.baseUrl);
  async function request(
    record: OutboxRecord,
    operation: string,
    body: unknown,
    signal: AbortSignal,
  ): Promise<unknown> {
    const csrf = await input.session.getCsrfToken();
    signal.throwIfAborted();
    if (input.getAccountId() !== record.accountId)
      throw new Error('The upload account changed.');
    const response = await (input.fetch ?? globalThis.fetch)(
      new URL(
        `/rpc/documents/${encodeURIComponent(record.workspaceId)}/${operation}`,
        base,
      ),
      {
        method: 'POST',
        credentials: 'include',
        signal,
        headers: { 'content-type': 'application/json', 'x-crystal-csrf': csrf },
        body: JSON.stringify(body),
      },
    );
    if (!response.ok) {
      if (response.status === 401) input.session.invalidate();
      throw Object.assign(
        new Error('Could not sync this document. Please retry.'),
        { status: response.status },
      );
    }
    return response.json();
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
