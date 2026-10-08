import { canonicalJsonStringify, hashCanonicalJsonValue } from '@repo/shared';
import * as Y from 'yjs';
import type { WorkspaceDoc } from '../../doc/WorkspaceDoc';
import {
  DESIGN_AGENT_COMMITS,
  inspectHydratedRootTypes,
  KNOWN_ROOTS,
  SERVER_WRITE_ONLY_WORKSPACE_ROOTS,
} from '../../doc/workspaceRoots';
import {
  parseDesignAgentCommitReceipt,
  type DesignAgentCommitReceiptV1,
} from './designAgentCommitContracts';

const LEDGER_SCHEMA_VERSION = 1;
const SCHEMA_VERSION = 'schemaVersion';
const RECEIPTS = 'receipts';
const TRANSACTIONS = 'transactions';
const IDEMPOTENCY = 'idempotency';
const ROOT_KEYS = Object.freeze([
  SCHEMA_VERSION,
  RECEIPTS,
  TRANSACTIONS,
  IDEMPOTENCY,
]);
const MAX_LEDGER_ENTRIES = 2_048;
const MAX_RECEIPT_BYTES = 1024 * 1024;
const MAX_LEDGER_BYTES = 8 * 1024 * 1024;
const SHA_256_PATTERN = /^sha256:[0-9a-f]{64}$/;
const ENCODER = new TextEncoder();

const TRANSACTION_KEY_DOMAIN = 'design-agent-transaction-key-v1';
const IDEMPOTENCY_KEY_DOMAIN = 'design-agent-idempotency-key-v1';
const MAX_RAW_WORKSPACE_UPDATE_BYTES = 8 * 1024 * 1024;
const MAX_RAW_WORKSPACE_STRUCT_INSPECTIONS = 250_000;

export type RawWorkspaceUpdateProtectionResultV1 =
  | Readonly<{ ok: true }>
  | Readonly<{
      ok: false;
      code:
        | 'PROTECTED_ROOT_MUTATION'
        | 'UNKNOWN_WORKSPACE_ROOT'
        | 'INCOMPATIBLE_WORKSPACE_ROOT'
        | 'INVALID_WORKSPACE_UPDATE';
      protectedRoots: readonly string[];
    }>;

export type DesignAgentCommitReceiptLookupV1 =
  | Readonly<{ transactionId: string }>
  | Readonly<{ idempotencyKey: string }>;

export interface DesignAgentCommitLedgerCheckpoint {
  readonly owner: object;
  readonly initialized: boolean;
  readonly receiptKey: string;
  readonly transactionKey: string;
  readonly idempotencyKey: string;
  readonly receiptValue: string | undefined;
  readonly transactionValue: string | undefined;
  readonly idempotencyValue: string | undefined;
}

export class DesignAgentCommitLedgerError extends Error {
  readonly code:
    | 'CORRUPT_DESIGN_AGENT_COMMIT_LEDGER'
    | 'DESIGN_AGENT_COMMIT_IDENTITY_CONFLICT';

  constructor(code: DesignAgentCommitLedgerError['code'], message: string) {
    super(message);
    this.name = 'DesignAgentCommitLedgerError';
    this.code = code;
  }
}

interface LedgerState {
  readonly receipts: Y.Map<string>;
  readonly transactions: Y.Map<string>;
  readonly idempotency: Y.Map<string>;
  readonly receiptsByHash: ReadonlyMap<string, DesignAgentCommitReceiptV1>;
  readonly receiptJsonByHash: ReadonlyMap<string, string>;
}

function failCorrupt(message: string): never {
  throw new DesignAgentCommitLedgerError(
    'CORRUPT_DESIGN_AGENT_COMMIT_LEDGER',
    message,
  );
}

function failConflict(message: string): never {
  throw new DesignAgentCommitLedgerError(
    'DESIGN_AGENT_COMMIT_IDENTITY_CONFLICT',
    message,
  );
}

function boundedKey(input: unknown, label: string): string {
  if (typeof input !== 'string' || input.length === 0 || input.length > 512) {
    failCorrupt(`${label} must be a non-empty bounded string`);
  }
  return input;
}

function digest(input: unknown, label: string): string {
  if (typeof input !== 'string' || !SHA_256_PATTERN.test(input)) {
    failCorrupt(`${label} must be a sha256 digest`);
  }
  return input;
}

export function hashDesignAgentTransactionKey(input: unknown): string {
  return hashCanonicalJsonValue({
    domain: TRANSACTION_KEY_DOMAIN,
    value: boundedKey(input, 'transactionId'),
  });
}

export function hashDesignAgentIdempotencyKey(input: unknown): string {
  return hashCanonicalJsonValue({
    domain: IDEMPOTENCY_KEY_DOMAIN,
    value: boundedKey(input, 'idempotencyKey'),
  });
}

function bindingJson(receipt: DesignAgentCommitReceiptV1): string {
  return canonicalJsonStringify({ receiptHash: receipt.receiptHash });
}

function bindingReceiptHash(input: unknown, label: string): string {
  if (typeof input !== 'string' || ENCODER.encode(input).byteLength > 256) {
    failCorrupt(`${label} must be bounded canonical JSON`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(input) as unknown;
  } catch {
    failCorrupt(`${label} is invalid JSON`);
  }
  if (
    parsed === null ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    Object.keys(parsed).length !== 1 ||
    !('receiptHash' in parsed)
  ) {
    failCorrupt(`${label} has an invalid field set`);
  }
  const receiptHash = digest(
    (parsed as { receiptHash: unknown }).receiptHash,
    `${label}.receiptHash`,
  );
  if (canonicalJsonStringify({ receiptHash }) !== input) {
    failCorrupt(`${label} is not canonical JSON`);
  }
  return receiptHash;
}

function exactRootKeys(root: Y.Map<unknown>): void {
  const actual = [...root.keys()].sort();
  const expected = [...ROOT_KEYS].sort();
  if (
    actual.length !== expected.length ||
    actual.some((key, index) => key !== expected[index])
  ) {
    failCorrupt('designAgentCommits root has an invalid field set');
  }
}

export class DesignAgentCommitLedger {
  private readonly owner = Object.freeze({});
  private readonly checkpoints =
    new WeakSet<DesignAgentCommitLedgerCheckpoint>();
  private readonly root: Y.Map<unknown>;

  constructor(root: Y.Map<unknown>) {
    this.root = root;
  }

  readReceipt(
    lookup: DesignAgentCommitReceiptLookupV1,
  ): DesignAgentCommitReceiptV1 | null {
    const keys = Object.keys(lookup);
    if (keys.length !== 1) {
      failCorrupt('receipt lookup has an invalid field set');
    }
    const state = this.readState();
    if (!state) return null;
    const index =
      'transactionId' in lookup ? state.transactions : state.idempotency;
    const key =
      'transactionId' in lookup
        ? hashDesignAgentTransactionKey(lookup.transactionId)
        : hashDesignAgentIdempotencyKey(lookup.idempotencyKey);
    const binding = index.get(key);
    if (binding === undefined) return null;
    const receiptHash = bindingReceiptHash(binding, 'receipt index binding');
    const receipt = state.receiptsByHash.get(receiptHash);
    if (!receipt) failCorrupt('receipt index references a missing receipt');
    return receipt;
  }

  checkpoint(
    receipt: DesignAgentCommitReceiptV1,
  ): DesignAgentCommitLedgerCheckpoint {
    const state = this.readState();
    const receiptKey = receipt.receiptHash;
    const transactionKey = hashDesignAgentTransactionKey(receipt.transactionId);
    const idempotencyKey = hashDesignAgentIdempotencyKey(
      receipt.idempotencyKey,
    );
    const checkpoint = Object.freeze({
      owner: this.owner,
      initialized: state !== null,
      receiptKey,
      transactionKey,
      idempotencyKey,
      receiptValue: state?.receipts.get(receiptKey),
      transactionValue: state?.transactions.get(transactionKey),
      idempotencyValue: state?.idempotency.get(idempotencyKey),
    });
    this.checkpoints.add(checkpoint);
    return checkpoint;
  }

  writeSuccess(input: unknown): DesignAgentCommitReceiptV1 {
    const receipt = parseDesignAgentCommitReceipt(input);
    let state = this.readState();
    if (!state) {
      this.initialize();
      state = this.readState();
    }
    if (!state) failCorrupt('design agent commit ledger did not initialize');
    const receiptKey = receipt.receiptHash;
    const transactionKey = hashDesignAgentTransactionKey(receipt.transactionId);
    const idempotencyKey = hashDesignAgentIdempotencyKey(
      receipt.idempotencyKey,
    );
    const receiptJson = canonicalJsonStringify(receipt);
    const existingTransaction = state.transactions.get(transactionKey);
    const existingIdempotency = state.idempotency.get(idempotencyKey);
    const expectedBinding = bindingJson(receipt);
    if (
      (existingTransaction !== undefined &&
        existingTransaction !== expectedBinding) ||
      (existingIdempotency !== undefined &&
        existingIdempotency !== expectedBinding)
    ) {
      failConflict('transaction or idempotency identity is already bound');
    }
    const existingReceipt = state.receiptJsonByHash.get(receiptKey);
    if (existingReceipt !== undefined && existingReceipt !== receiptJson) {
      failConflict('receipt hash is already bound to different bytes');
    }
    if (
      (existingReceipt === undefined &&
        state.receipts.size >= MAX_LEDGER_ENTRIES) ||
      (existingTransaction === undefined &&
        state.transactions.size >= MAX_LEDGER_ENTRIES) ||
      (existingIdempotency === undefined &&
        state.idempotency.size >= MAX_LEDGER_ENTRIES)
    ) {
      failConflict('design agent commit ledger has reached capacity');
    }
    if (existingReceipt === undefined) {
      state.receipts.set(receiptKey, receiptJson);
    }
    if (existingTransaction === undefined) {
      state.transactions.set(transactionKey, expectedBinding);
    }
    if (existingIdempotency === undefined) {
      state.idempotency.set(idempotencyKey, expectedBinding);
    }
    return receipt;
  }

  restore(checkpoint: DesignAgentCommitLedgerCheckpoint): void {
    if (
      checkpoint.owner !== this.owner ||
      !this.checkpoints.delete(checkpoint)
    ) {
      failCorrupt('design agent commit ledger checkpoint is invalid');
    }
    if (!checkpoint.initialized) {
      this.root.clear();
      return;
    }
    const state = this.readState();
    if (!state) {
      failCorrupt('design agent commit ledger vanished during restore');
    }
    restoreEntry(
      state.receipts,
      checkpoint.receiptKey,
      checkpoint.receiptValue,
    );
    restoreEntry(
      state.transactions,
      checkpoint.transactionKey,
      checkpoint.transactionValue,
    );
    restoreEntry(
      state.idempotency,
      checkpoint.idempotencyKey,
      checkpoint.idempotencyValue,
    );
    this.readState();
  }

  private initialize(): void {
    if (this.root.size !== 0) {
      failCorrupt(
        'design agent commit ledger cannot initialize a partial root',
      );
    }
    this.root.set(SCHEMA_VERSION, LEDGER_SCHEMA_VERSION);
    this.root.set(RECEIPTS, new Y.Map<string>());
    this.root.set(TRANSACTIONS, new Y.Map<string>());
    this.root.set(IDEMPOTENCY, new Y.Map<string>());
  }

  private readState(): LedgerState | null {
    if (this.root.size === 0) return null;
    exactRootKeys(this.root);
    if (this.root.get(SCHEMA_VERSION) !== LEDGER_SCHEMA_VERSION) {
      failCorrupt('design agent commit ledger schema is unsupported');
    }
    const receiptsValue = this.root.get(RECEIPTS);
    const transactionsValue = this.root.get(TRANSACTIONS);
    const idempotencyValue = this.root.get(IDEMPOTENCY);
    if (
      !(receiptsValue instanceof Y.Map) ||
      !(transactionsValue instanceof Y.Map) ||
      !(idempotencyValue instanceof Y.Map)
    ) {
      failCorrupt('design agent commit ledger indexes must be Y.Maps');
    }
    const receipts = receiptsValue as Y.Map<string>;
    const transactions = transactionsValue as Y.Map<string>;
    const idempotency = idempotencyValue as Y.Map<string>;
    if (
      receipts.size > MAX_LEDGER_ENTRIES ||
      transactions.size > MAX_LEDGER_ENTRIES ||
      idempotency.size > MAX_LEDGER_ENTRIES
    ) {
      failCorrupt('design agent commit ledger exceeds its entry bound');
    }
    const receiptsByHash = new Map<string, DesignAgentCommitReceiptV1>();
    const receiptJsonByHash = new Map<string, string>();
    let totalBytes = 0;
    receipts.forEach((json, receiptHash) => {
      digest(receiptHash, 'receipt map key');
      if (typeof json !== 'string') failCorrupt('receipt value must be JSON');
      const bytes = ENCODER.encode(json).byteLength;
      totalBytes += bytes;
      if (bytes > MAX_RECEIPT_BYTES || totalBytes > MAX_LEDGER_BYTES) {
        failCorrupt('design agent commit ledger exceeds its byte bound');
      }
      let raw: unknown;
      try {
        raw = JSON.parse(json) as unknown;
      } catch {
        failCorrupt('receipt value is invalid JSON');
      }
      const receipt = parseDesignAgentCommitReceipt(raw);
      if (
        receipt.receiptHash !== receiptHash ||
        canonicalJsonStringify(receipt) !== json
      ) {
        failCorrupt('receipt value is not canonical or hash-bound');
      }
      receiptsByHash.set(receiptHash, receipt);
      receiptJsonByHash.set(receiptHash, json);
    });
    validateIndex(transactions, receiptsByHash, 'transaction');
    validateIndex(idempotency, receiptsByHash, 'idempotency');
    for (const receipt of receiptsByHash.values()) {
      if (
        transactions.get(
          hashDesignAgentTransactionKey(receipt.transactionId),
        ) !== bindingJson(receipt) ||
        idempotency.get(
          hashDesignAgentIdempotencyKey(receipt.idempotencyKey),
        ) !== bindingJson(receipt)
      ) {
        failCorrupt('receipt is missing an exact identity binding');
      }
    }
    return {
      receipts,
      transactions,
      idempotency,
      receiptsByHash,
      receiptJsonByHash,
    };
  }
}

function restoreEntry(
  map: Y.Map<string>,
  key: string,
  value: string | undefined,
): void {
  if (value === undefined) map.delete(key);
  else map.set(key, value);
}

function validateIndex(
  index: Y.Map<string>,
  receipts: ReadonlyMap<string, DesignAgentCommitReceiptV1>,
  label: 'transaction' | 'idempotency',
): void {
  index.forEach((binding, key) => {
    digest(key, `${label} index key`);
    const receiptHash = bindingReceiptHash(binding, `${label} index binding`);
    const receipt = receipts.get(receiptHash);
    if (!receipt) failCorrupt(`${label} index references a missing receipt`);
    const expectedKey =
      label === 'transaction'
        ? hashDesignAgentTransactionKey(receipt.transactionId)
        : hashDesignAgentIdempotencyKey(receipt.idempotencyKey);
    if (key !== expectedKey) failCorrupt(`${label} index key is inconsistent`);
  });
}

function rootNameOfType(type: Y.AbstractType<unknown>): string | null {
  let current: Y.AbstractType<unknown> = type;
  const visited = new Set<Y.AbstractType<unknown>>();
  while (!visited.has(current)) {
    visited.add(current);
    const item = current._item;
    if (!item) {
      try {
        return Y.findRootTypeKey(current);
      } catch {
        return null;
      }
    }
    if (typeof item.parent === 'string') return item.parent;
    if (item.parent instanceof Y.AbstractType) {
      current = item.parent as Y.AbstractType<unknown>;
      continue;
    }
    return null;
  }
  return null;
}

function protectedRootHash(doc: Y.Doc, rootName: string): string {
  const root = doc.getMap<unknown>(rootName);
  return hashCanonicalJsonValue({
    rootName,
    value: root.toJSON(),
  });
}

interface DecodedUpdateRoots {
  readonly roots: ReadonlySet<string>;
  readonly unresolved: boolean;
}

function decodedItemsByClient(
  structs: readonly Y.AbstractStruct[],
): ReadonlyMap<number, readonly Y.Item[]> {
  const byClient = new Map<number, Y.Item[]>();
  for (const struct of structs) {
    if (!(struct instanceof Y.Item)) continue;
    const items = byClient.get(struct.id.client) ?? [];
    items.push(struct);
    byClient.set(struct.id.client, items);
  }
  for (const items of byClient.values()) {
    items.sort((left, right) => left.id.clock - right.id.clock);
  }
  return byClient;
}

function decodedStructsByClient(
  structs: readonly Y.AbstractStruct[],
): ReadonlyMap<number, readonly Y.AbstractStruct[]> {
  const byClient = new Map<number, Y.AbstractStruct[]>();
  for (const struct of structs) {
    const entries = byClient.get(struct.id.client) ?? [];
    entries.push(struct);
    byClient.set(struct.id.client, entries);
  }
  for (const entries of byClient.values()) {
    entries.sort((left, right) => left.id.clock - right.id.clock);
  }
  return byClient;
}

function itemAtId(
  doc: Y.Doc,
  decodedItems: ReadonlyMap<number, readonly Y.Item[]>,
  id: Y.ID,
): Y.Item | null {
  const decoded = decodedItems.get(id.client);
  if (decoded) {
    // Decoded items are sorted by clock but may contain gaps (GC or partial
    // updates). Find the last start at/before the clock, then check coverage.
    // Root resolution performs this lookup repeatedly for every decoded item;
    // a linear scan here makes a large snapshot inspection quadratic.
    let low = 0;
    let high = decoded.length;
    while (low < high) {
      const middle = low + Math.floor((high - low) / 2);
      if (decoded[middle]!.id.clock <= id.clock) low = middle + 1;
      else high = middle;
    }
    const item = decoded[low - 1];
    if (item && id.clock < item.id.clock + item.length) return item;
  }
  const integrated = doc.store.clients.get(id.client);
  if (!integrated || integrated.length === 0) return null;
  const last = integrated[integrated.length - 1];
  if (!last) return null;
  if (id.clock < 0 || id.clock >= last.id.clock + last.length) return null;
  const struct = integrated[Y.findIndexSS(integrated, id.clock)];
  return struct instanceof Y.Item ? struct : null;
}

function rootNameOfItem(
  doc: Y.Doc,
  decodedItems: ReadonlyMap<number, readonly Y.Item[]>,
  item: Y.Item,
  visited: Set<Y.Item> = new Set(),
): string | null {
  if (visited.has(item)) return null;
  visited.add(item);
  if (typeof item.parent === 'string') return item.parent;
  if (item.parent instanceof Y.AbstractType) {
    return rootNameOfType(item.parent);
  }
  if (item.parent instanceof Y.ID) {
    const parent = itemAtId(doc, decodedItems, item.parent);
    return parent ? rootNameOfItem(doc, decodedItems, parent, visited) : null;
  }
  for (const neighborId of [item.origin, item.rightOrigin]) {
    if (!neighborId) continue;
    const neighbor = itemAtId(doc, decodedItems, neighborId);
    if (!neighbor) continue;
    const rootName = rootNameOfItem(doc, decodedItems, neighbor, visited);
    if (rootName) return rootName;
  }
  return null;
}

function inspectDecodedUpdateRoots(
  doc: Y.Doc,
  rawUpdate: Uint8Array,
): DecodedUpdateRoots {
  const decoded = Y.decodeUpdate(rawUpdate);
  const decodedItems = decodedItemsByClient(decoded.structs);
  const decodedStructs = decodedStructsByClient(decoded.structs);
  const roots = new Set<string>();
  let unresolved = false;
  let inspections = 0;
  const inspectItem = (item: Y.Item): void => {
    inspections += 1;
    if (inspections > MAX_RAW_WORKSPACE_STRUCT_INSPECTIONS) {
      throw new Error('raw workspace update exceeds inspection bound');
    }
    const rootName = rootNameOfItem(doc, decodedItems, item);
    if (rootName) roots.add(rootName);
    else unresolved = true;
  };
  for (const items of decodedItems.values()) {
    for (const item of items) inspectItem(item);
  }
  decoded.ds.clients.forEach((deletions, clientId) => {
    const inspectDeletedStructs = (
      structs: readonly (Y.Item | Y.GC)[] | undefined,
    ): void => {
      if (!structs || structs.length === 0) return;
      for (const deletion of deletions) {
        const endClock = deletion.clock + deletion.len;
        for (const struct of structs) {
          if (struct.id.clock >= endClock) break;
          if (struct.id.clock + struct.length <= deletion.clock) continue;
          if (struct instanceof Y.Item) inspectItem(struct);
        }
      }
    };
    inspectDeletedStructs(doc.store.clients.get(clientId));
    inspectDeletedStructs(decodedItems.get(clientId));
    const available = [
      ...(doc.store.clients.get(clientId) ?? []),
      ...(decodedStructs.get(clientId) ?? []),
    ].sort((left, right) => left.id.clock - right.id.clock);
    for (const deletion of deletions) {
      const endClock = deletion.clock + deletion.len;
      let coveredUntil = deletion.clock;
      for (const struct of available) {
        if (struct.id.clock > coveredUntil || coveredUntil >= endClock) break;
        if (struct.id.clock + struct.length <= coveredUntil) continue;
        coveredUntil = Math.max(coveredUntil, struct.id.clock + struct.length);
      }
      if (coveredUntil < endClock) unresolved = true;
    }
  });
  return Object.freeze({ roots, unresolved });
}

/**
 * Pure pre-persistence guard for raw browser updates. The bytes are applied
 * only to an isolated clone and never reach the authoritative WorkspaceDoc.
 * The server document runtime must call this before op-log append/publication.
 */
export function inspectRawWorkspaceUpdateProtection(
  workspace: WorkspaceDoc,
  rawUpdate: Uint8Array,
  maxUpdateBytes = MAX_RAW_WORKSPACE_UPDATE_BYTES,
): RawWorkspaceUpdateProtectionResultV1 {
  if (
    !(rawUpdate instanceof Uint8Array) ||
    rawUpdate.byteLength === 0 ||
    !Number.isSafeInteger(maxUpdateBytes) ||
    maxUpdateBytes <= 0 ||
    rawUpdate.byteLength > maxUpdateBytes
  ) {
    return Object.freeze({
      ok: false,
      code: 'INVALID_WORKSPACE_UPDATE',
      protectedRoots: Object.freeze([]),
    });
  }
  const clone = new Y.Doc({ gc: false });
  try {
    Y.applyUpdate(clone, Y.encodeStateAsUpdate(workspace.ydoc));
    let decodedRoots: DecodedUpdateRoots;
    try {
      decodedRoots = inspectDecodedUpdateRoots(clone, rawUpdate);
    } catch {
      return Object.freeze({
        ok: false,
        code: 'INVALID_WORKSPACE_UPDATE' as const,
        protectedRoots: Object.freeze([]),
      });
    }
    const structurallyProtectedRoots = SERVER_WRITE_ONLY_WORKSPACE_ROOTS.filter(
      (rootName) => decodedRoots.roots.has(rootName),
    );
    if (structurallyProtectedRoots.length > 0) {
      return Object.freeze({
        ok: false,
        code: 'PROTECTED_ROOT_MUTATION' as const,
        protectedRoots: Object.freeze([...structurallyProtectedRoots]),
      });
    }
    if (
      [...decodedRoots.roots].some((rootName) => !KNOWN_ROOTS.has(rootName))
    ) {
      return Object.freeze({
        ok: false,
        code: 'UNKNOWN_WORKSPACE_ROOT' as const,
        protectedRoots: Object.freeze([]),
      });
    }
    if (decodedRoots.unresolved) {
      return Object.freeze({
        ok: false,
        code: 'INVALID_WORKSPACE_UPDATE' as const,
        protectedRoots: Object.freeze([]),
      });
    }
    const before = new Map(
      SERVER_WRITE_ONLY_WORKSPACE_ROOTS.map((rootName) => [
        rootName,
        protectedRootHash(clone, rootName),
      ]),
    );
    const changedRoots = new Set<string>();
    const afterTransaction = (transaction: Y.Transaction) => {
      for (const type of transaction.changedParentTypes.keys()) {
        const rootName = rootNameOfType(type as Y.AbstractType<unknown>);
        if (rootName) changedRoots.add(rootName);
      }
    };
    clone.on('afterTransaction', afterTransaction);
    try {
      Y.applyUpdate(clone, rawUpdate, 'raw-browser-update-probe');
    } catch {
      return Object.freeze({
        ok: false,
        code: 'INVALID_WORKSPACE_UPDATE' as const,
        protectedRoots: Object.freeze([]),
      });
    } finally {
      clone.off('afterTransaction', afterTransaction);
    }
    try {
      inspectHydratedRootTypes(clone);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '';
      return Object.freeze({
        ok: false,
        code: message.includes('unknown root')
          ? ('UNKNOWN_WORKSPACE_ROOT' as const)
          : ('INCOMPATIBLE_WORKSPACE_ROOT' as const),
        protectedRoots: Object.freeze([]),
      });
    }
    const protectedRoots = SERVER_WRITE_ONLY_WORKSPACE_ROOTS.filter(
      (rootName) =>
        changedRoots.has(rootName) ||
        before.get(rootName) !== protectedRootHash(clone, rootName),
    );
    if (protectedRoots.length > 0) {
      return Object.freeze({
        ok: false,
        code: 'PROTECTED_ROOT_MUTATION' as const,
        protectedRoots: Object.freeze([...protectedRoots]),
      });
    }
    return Object.freeze({ ok: true as const });
  } finally {
    clone.destroy();
  }
}

const LEDGERS = new WeakMap<WorkspaceDoc, DesignAgentCommitLedger>();

/** @internal Canonical v0.2 receipt authority; not a general mutation API. */
export function designAgentCommitLedgerFor(
  workspace: WorkspaceDoc,
): DesignAgentCommitLedger {
  const existing = LEDGERS.get(workspace);
  if (existing) return existing;
  const ledger = new DesignAgentCommitLedger(
    workspace.ydoc.getMap<unknown>(DESIGN_AGENT_COMMITS),
  );
  LEDGERS.set(workspace, ledger);
  return ledger;
}
