import { canonicalJsonStringify, hashCanonicalJsonValue } from "@repo/shared";
import * as Y from "yjs";
import type { WorkspaceDoc } from "../../doc/WorkspaceDoc";
import { CANDIDATE_COMMITS } from "../../doc/workspaceRoots";
import {
  hashCandidateCommitReceipt,
  parseCandidateCommitReceipt,
  type CandidateCommitReceiptV1,
} from "./candidateCommitContracts";

// Version 2 binds each nonce to both its receipt key and receipt content hash.
// Version 1 existed only during F0 development and must fail closed rather
// than silently replay snapshot evidence without that integrity proof.
const LEDGER_SCHEMA_VERSION = 2;
const SCHEMA_VERSION = "schemaVersion";
const RECEIPTS = "receipts";
const NONCES = "nonces";
const ROOT_KEYS = Object.freeze([SCHEMA_VERSION, RECEIPTS, NONCES]);
const MAX_LEDGER_ENTRIES = 2_048;
const MAX_RECEIPT_JSON_BYTES = 4 * 1024 * 1024;
const MAX_LEDGER_JSON_BYTES = 8 * 1024 * 1024;
const MAX_NONCE_BINDING_JSON_BYTES = 1_024;
const MAX_IDEMPOTENCY_KEY_LENGTH = 16_384;
const SHA_256_PATTERN = /^sha256:[0-9a-f]{64}$/;
const UTF8_ENCODER = new TextEncoder();

const IDEMPOTENCY_KEY_DOMAIN =
  "frontier-candidate-commit-idempotency-key-v1";
const NONCE_KEY_DOMAIN = "frontier-candidate-commit-nonce-key-v1";

export class CandidateCommitLedgerError extends Error {
  readonly code: "corrupt-commit-ledger" | "commit-ledger-conflict";

  constructor(
    code: CandidateCommitLedgerError["code"],
    message: string,
  ) {
    super(message);
    this.name = "CandidateCommitLedgerError";
    this.code = code;
  }
}

interface LedgerMaps {
  readonly receipts: Y.Map<string>;
  readonly nonces: Y.Map<string>;
  readonly totalReceiptBytes: number;
  readonly receiptJsonByKey: ReadonlyMap<string, string>;
  readonly receiptByKey: ReadonlyMap<string, CandidateCommitReceiptV1>;
  readonly nonceReceiptKeyByNonceKey: ReadonlyMap<string, string>;
  readonly nonceKeysByReceiptKey: ReadonlyMap<string, readonly string[]>;
}

export interface CandidateCommitLedgerCheckpoint {
  /** @internal Runtime ownership token; checkpoints are not serializable. */
  readonly owner: object;
  readonly initialized: boolean;
  readonly receiptKey: string;
  readonly nonceKey: string;
  readonly hadReceipt: boolean;
  readonly receiptJson: string | undefined;
  readonly hadNonce: boolean;
  readonly nonceValue: string | undefined;
}

function ledgerError(
  cause: unknown,
  fallback = "Candidate commit ledger validation failed",
): CandidateCommitLedgerError {
  try {
    if (cause instanceof CandidateCommitLedgerError) return cause;
    return new CandidateCommitLedgerError(
      "corrupt-commit-ledger",
      cause instanceof Error ? cause.message : String(cause),
    );
  } catch {
    return new CandidateCommitLedgerError("corrupt-commit-ledger", fallback);
  }
}

function digest(input: unknown, label: string): string {
  if (typeof input !== "string" || !SHA_256_PATTERN.test(input)) {
    throw new CandidateCommitLedgerError(
      "corrupt-commit-ledger",
      `${label} must be a lowercase sha256 digest`,
    );
  }
  return input;
}

function idempotencyKey(input: unknown): string {
  if (
    typeof input !== "string" ||
    input.length === 0 ||
    input.length > MAX_IDEMPOTENCY_KEY_LENGTH
  ) {
    throw new CandidateCommitLedgerError(
      "corrupt-commit-ledger",
      "commit idempotency key must be a non-empty bounded string",
    );
  }
  return input;
}

export function hashCandidateCommitIdempotencyKey(input: unknown): string {
  const key = idempotencyKey(input);
  return hashCanonicalJsonValue({
    domain: IDEMPOTENCY_KEY_DOMAIN,
    value: key,
  });
}

function hashNonceKey(input: unknown): string {
  const nonceHash = digest(input, "single-use nonce hash");
  return hashCanonicalJsonValue({
    domain: NONCE_KEY_DOMAIN,
    value: nonceHash,
  });
}

function exactRootKeys(root: Y.Map<unknown>): void {
  const actual = [...root.keys()].sort();
  const expected = [...ROOT_KEYS].sort();
  if (
    actual.length !== expected.length ||
    actual.some((key, index) => key !== expected[index])
  ) {
    throw new CandidateCommitLedgerError(
      "corrupt-commit-ledger",
      "candidate commit ledger root has an invalid field set",
    );
  }
}

function canonicalReceiptFromJson(
  stored: unknown,
  storedKey: string,
): CandidateCommitReceiptV1 {
  if (typeof stored !== "string") {
    throw new CandidateCommitLedgerError(
      "corrupt-commit-ledger",
      "candidate commit receipt value must be canonical JSON",
    );
  }
  const byteLength = UTF8_ENCODER.encode(stored).byteLength;
  if (byteLength > MAX_RECEIPT_JSON_BYTES) {
    throw new CandidateCommitLedgerError(
      "corrupt-commit-ledger",
      "candidate commit receipt JSON exceeds its byte bound",
    );
  }
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(stored) as unknown;
  } catch (cause) {
    throw ledgerError(cause, "candidate commit receipt JSON is invalid");
  }
  const receipt = parseCandidateCommitReceipt(parsedJson);
  if (canonicalJsonStringify(receipt) !== stored) {
    throw new CandidateCommitLedgerError(
      "corrupt-commit-ledger",
      "candidate commit receipt JSON is not canonical",
    );
  }
  if (hashCandidateCommitIdempotencyKey(receipt.commitIdempotencyKey) !== storedKey) {
    throw new CandidateCommitLedgerError(
      "corrupt-commit-ledger",
      "candidate commit receipt is stored under the wrong idempotency key hash",
    );
  }
  return receipt;
}

function nonceBindingJson(
  receiptKey: string,
  receipt: CandidateCommitReceiptV1,
): string {
  return canonicalJsonStringify({
    receiptHash: hashCandidateCommitReceipt(receipt),
    receiptKey,
  });
}

function receiptKeyFromNonceBinding(
  stored: unknown,
  receiptByKey: ReadonlyMap<string, CandidateCommitReceiptV1>,
): string {
  if (typeof stored !== "string") {
    throw new CandidateCommitLedgerError(
      "corrupt-commit-ledger",
      "candidate commit nonce binding must be canonical JSON",
    );
  }
  if (UTF8_ENCODER.encode(stored).byteLength > MAX_NONCE_BINDING_JSON_BYTES) {
    throw new CandidateCommitLedgerError(
      "corrupt-commit-ledger",
      "candidate commit nonce binding exceeds its byte bound",
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(stored) as unknown;
  } catch (cause) {
    throw ledgerError(cause, "candidate commit nonce binding JSON is invalid");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new CandidateCommitLedgerError(
      "corrupt-commit-ledger",
      "candidate commit nonce binding must be an object",
    );
  }
  const value = parsed as Record<string, unknown>;
  const keys = Object.keys(value).sort();
  if (
    keys.length !== 2 ||
    keys[0] !== "receiptHash" ||
    keys[1] !== "receiptKey"
  ) {
    throw new CandidateCommitLedgerError(
      "corrupt-commit-ledger",
      "candidate commit nonce binding has an invalid field set",
    );
  }
  const receiptKey = digest(value.receiptKey, "nonce binding receipt key");
  const receiptHash = digest(value.receiptHash, "nonce binding receipt hash");
  const receipt = receiptByKey.get(receiptKey);
  if (!receipt) {
    throw new CandidateCommitLedgerError(
      "corrupt-commit-ledger",
      "candidate commit nonce references a missing receipt",
    );
  }
  if (
    canonicalJsonStringify({ receiptHash, receiptKey }) !== stored ||
    hashCandidateCommitReceipt(receipt) !== receiptHash
  ) {
    throw new CandidateCommitLedgerError(
      "corrupt-commit-ledger",
      "candidate commit nonce binding does not match its receipt",
    );
  }
  return receiptKey;
}

export class CandidateCommitLedger {
  private readonly ownershipToken = Object.freeze({});
  private readonly openCheckpoints = new WeakSet<CandidateCommitLedgerCheckpoint>();
  private readonly root: Y.Map<unknown>;

  constructor(root: Y.Map<unknown>) {
    this.root = root;
  }

  readReceipt(commitIdempotencyKey: unknown): CandidateCommitReceiptV1 | null {
    try {
      const key = hashCandidateCommitIdempotencyKey(commitIdempotencyKey);
      const state = this.readValidatedState();
      return state?.receiptByKey.get(key) ?? null;
    } catch (cause) {
      throw ledgerError(cause);
    }
  }

  readNonce(singleUseNonceHash: unknown): string | null {
    try {
      const key = hashNonceKey(singleUseNonceHash);
      const state = this.readValidatedState();
      return state?.nonceReceiptKeyByNonceKey.get(key) ?? null;
    } catch (cause) {
      throw ledgerError(cause);
    }
  }

  checkpoint(input: {
    readonly commitIdempotencyKey: unknown;
    readonly nonceHash: unknown;
  }): CandidateCommitLedgerCheckpoint {
    try {
      const receiptKey = hashCandidateCommitIdempotencyKey(
        input.commitIdempotencyKey,
      );
      const nonceKey = hashNonceKey(input.nonceHash);
      const state = this.readValidatedState();
      const checkpoint = Object.freeze({
        owner: this.ownershipToken,
        initialized: state !== null,
        receiptKey,
        nonceKey,
        hadReceipt: state?.receipts.has(receiptKey) ?? false,
        receiptJson: state?.receipts.get(receiptKey),
        hadNonce: state?.nonces.has(nonceKey) ?? false,
        nonceValue: state?.nonces.get(nonceKey),
      });
      this.openCheckpoints.add(checkpoint);
      return checkpoint;
    } catch (cause) {
      throw ledgerError(cause);
    }
  }

  writeSuccess(input: {
    readonly receipt: unknown;
    readonly nonceHash: unknown;
  }): void {
    try {
      const receipt = parseCandidateCommitReceipt(input.receipt);
      const receiptKey = hashCandidateCommitIdempotencyKey(
        receipt.commitIdempotencyKey,
      );
      const nonceKey = hashNonceKey(input.nonceHash);
      const receiptJson = canonicalJsonStringify(receipt);
      const receiptJsonBytes = UTF8_ENCODER.encode(receiptJson).byteLength;
      if (receiptJsonBytes > MAX_RECEIPT_JSON_BYTES) {
        throw new CandidateCommitLedgerError(
          "corrupt-commit-ledger",
          "candidate commit receipt JSON exceeds its byte bound",
        );
      }
      let state = this.readValidatedState();
      if (state === null) {
        this.initializeRoot();
        state = this.readValidatedState();
      }
      if (!state) {
        throw new CandidateCommitLedgerError(
          "corrupt-commit-ledger",
          "candidate commit ledger did not initialize",
        );
      }

      const existingReceipt = state.receiptJsonByKey.get(receiptKey);
      if (existingReceipt !== undefined && existingReceipt !== receiptJson) {
        throw new CandidateCommitLedgerError(
          "commit-ledger-conflict",
          "commit idempotency key already has another receipt",
        );
      }
      const existingNonceValue = state.nonceReceiptKeyByNonceKey.get(nonceKey);
      if (
        existingNonceValue !== undefined &&
        existingNonceValue !== receiptKey
      ) {
        throw new CandidateCommitLedgerError(
          "commit-ledger-conflict",
          "single-use nonce is already bound to another receipt",
        );
      }
      const receiptNonceKeys = state.nonceKeysByReceiptKey.get(receiptKey) ?? [];
      if (
        existingReceipt !== undefined &&
        (receiptNonceKeys.length !== 1 || receiptNonceKeys[0] !== nonceKey)
      ) {
        throw new CandidateCommitLedgerError(
          "commit-ledger-conflict",
          "existing receipt is not bound to the supplied single-use nonce",
        );
      }
      if (
        existingReceipt === undefined &&
        (state.receipts.size >= MAX_LEDGER_ENTRIES ||
          state.totalReceiptBytes + receiptJsonBytes > MAX_LEDGER_JSON_BYTES)
      ) {
        throw new CandidateCommitLedgerError(
          "commit-ledger-conflict",
          "candidate commit ledger has reached its receipt capacity",
        );
      }
      if (
        existingNonceValue === undefined &&
        state.nonces.size >= MAX_LEDGER_ENTRIES
      ) {
        throw new CandidateCommitLedgerError(
          "commit-ledger-conflict",
          "candidate commit ledger has reached its nonce capacity",
        );
      }

      if (existingReceipt === undefined) state.receipts.set(receiptKey, receiptJson);
      if (existingNonceValue === undefined) {
        state.nonces.set(nonceKey, nonceBindingJson(receiptKey, receipt));
      }
    } catch (cause) {
      if (cause instanceof CandidateCommitLedgerError) throw cause;
      throw ledgerError(cause);
    }
  }

  restore(checkpoint: CandidateCommitLedgerCheckpoint): void {
    try {
      if (checkpoint.owner !== this.ownershipToken) {
        throw new CandidateCommitLedgerError(
          "corrupt-commit-ledger",
          "candidate commit ledger checkpoint belongs to another ledger",
        );
      }
      if (!this.openCheckpoints.delete(checkpoint)) {
        throw new CandidateCommitLedgerError(
          "corrupt-commit-ledger",
          "candidate commit ledger checkpoint is unknown or already consumed",
        );
      }
      if (!checkpoint.initialized) {
        this.root.clear();
        return;
      }
      exactRootKeys(this.root);
      const receipts = this.root.get(RECEIPTS);
      const nonces = this.root.get(NONCES);
      if (!(receipts instanceof Y.Map) || !(nonces instanceof Y.Map)) {
        throw new CandidateCommitLedgerError(
          "corrupt-commit-ledger",
          "candidate commit ledger maps are unavailable during restore",
        );
      }
      if (checkpoint.hadReceipt) {
        receipts.set(checkpoint.receiptKey, checkpoint.receiptJson!);
      } else {
        receipts.delete(checkpoint.receiptKey);
      }
      if (checkpoint.hadNonce) {
        nonces.set(checkpoint.nonceKey, checkpoint.nonceValue!);
      } else {
        nonces.delete(checkpoint.nonceKey);
      }
      this.readValidatedState();
    } catch (cause) {
      throw ledgerError(cause, "candidate commit ledger restore failed");
    }
  }

  private initializeRoot(): void {
    if (this.root.size !== 0) {
      throw new CandidateCommitLedgerError(
        "corrupt-commit-ledger",
        "candidate commit ledger cannot initialize a partial root",
      );
    }
    this.root.set(SCHEMA_VERSION, LEDGER_SCHEMA_VERSION);
    this.root.set(RECEIPTS, new Y.Map<string>());
    this.root.set(NONCES, new Y.Map<string>());
  }

  private readValidatedState(): LedgerMaps | null {
    if (this.root.size === 0) return null;
    exactRootKeys(this.root);
    if (this.root.get(SCHEMA_VERSION) !== LEDGER_SCHEMA_VERSION) {
      throw new CandidateCommitLedgerError(
        "corrupt-commit-ledger",
        "candidate commit ledger schema version is unsupported",
      );
    }
    const storedReceipts = this.root.get(RECEIPTS);
    const storedNonces = this.root.get(NONCES);
    if (!(storedReceipts instanceof Y.Map) || !(storedNonces instanceof Y.Map)) {
      throw new CandidateCommitLedgerError(
        "corrupt-commit-ledger",
        "candidate commit ledger must contain receipt and nonce maps",
      );
    }
    const receipts = storedReceipts as Y.Map<string>;
    const nonces = storedNonces as Y.Map<string>;
    if (
      receipts.size > MAX_LEDGER_ENTRIES ||
      nonces.size > MAX_LEDGER_ENTRIES
    ) {
      throw new CandidateCommitLedgerError(
        "corrupt-commit-ledger",
        "candidate commit ledger exceeds its entry bound",
      );
    }

    const receiptJsonByKey = new Map<string, string>();
    const receiptByKey = new Map<string, CandidateCommitReceiptV1>();
    let totalReceiptBytes = 0;
    receipts.forEach((stored, key) => {
      digest(key, "candidate commit receipt map key");
      if (typeof stored !== "string") {
        throw new CandidateCommitLedgerError(
          "corrupt-commit-ledger",
          "candidate commit receipt value must be a string",
        );
      }
      totalReceiptBytes += UTF8_ENCODER.encode(stored).byteLength;
      if (totalReceiptBytes > MAX_LEDGER_JSON_BYTES) {
        throw new CandidateCommitLedgerError(
          "corrupt-commit-ledger",
          "candidate commit ledger exceeds its aggregate byte bound",
        );
      }
      receiptJsonByKey.set(key, stored);
      receiptByKey.set(key, canonicalReceiptFromJson(stored, key));
    });

    const nonceReceiptKeyByNonceKey = new Map<string, string>();
    const nonceKeysByReceiptKey = new Map<string, string[]>();
    nonces.forEach((storedBinding, nonceKey) => {
      digest(nonceKey, "candidate commit nonce map key");
      const receiptKey = receiptKeyFromNonceBinding(
        storedBinding,
        receiptByKey,
      );
      nonceReceiptKeyByNonceKey.set(nonceKey, receiptKey);
      const keys = nonceKeysByReceiptKey.get(receiptKey) ?? [];
      keys.push(nonceKey);
      nonceKeysByReceiptKey.set(receiptKey, keys);
    });
    for (const [receiptKey, nonceKeys] of nonceKeysByReceiptKey) {
      if (nonceKeys.length !== 1) {
        throw new CandidateCommitLedgerError(
          "corrupt-commit-ledger",
          `candidate commit receipt ${receiptKey} has multiple nonce bindings`,
        );
      }
    }
    for (const receiptKey of receiptByKey.keys()) {
      if (!nonceKeysByReceiptKey.has(receiptKey)) {
        throw new CandidateCommitLedgerError(
          "corrupt-commit-ledger",
          `candidate commit receipt ${receiptKey} has no nonce binding`,
        );
      }
    }

    return {
      receipts,
      nonces,
      totalReceiptBytes,
      receiptJsonByKey,
      receiptByKey,
      nonceReceiptKeyByNonceKey,
      nonceKeysByReceiptKey,
    };
  }
}

const LEDGERS = new WeakMap<WorkspaceDoc, CandidateCommitLedger>();

/** @internal P4b/P4c only; the ledger is not a general workspace mutation API. */
export function candidateCommitLedgerFor(doc: WorkspaceDoc): CandidateCommitLedger {
  const existing = LEDGERS.get(doc);
  if (existing) return existing;
  const ledger = new CandidateCommitLedger(
    doc.ydoc.getMap<unknown>(CANDIDATE_COMMITS),
  );
  LEDGERS.set(doc, ledger);
  return ledger;
}
