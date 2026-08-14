import * as Y from 'yjs';
import type { WorkspaceDoc } from '../../doc/WorkspaceDoc';
import {
  hashCandidateCommitReceipt,
  parseCandidateCommitReceipt,
  type CandidateCommitReceiptV1,
} from './candidateCommitContracts';

declare const POST_INSERT_EDIT_CAPTURE_BASELINE_BRAND: unique symbol;

/**
 * Process-local, content-free authority for the exact logical workspace state
 * produced by a successful candidate commit. Its payload is deliberately
 * inaccessible; authenticity comes from module-private WeakMap membership.
 */
export interface PostInsertEditCaptureBaselineAuthority {
  readonly [POST_INSERT_EDIT_CAPTURE_BASELINE_BRAND]: true;
}

interface BaselineRecord {
  readonly workspace: WorkspaceDoc;
  readonly receiptHash: string;
  readonly stateVector: Uint8Array;
}

const RECORDS = new WeakMap<object, BaselineRecord>();
const AUTHORITIES_BY_WORKSPACE = new WeakMap<
  WorkspaceDoc,
  Map<string, PostInsertEditCaptureBaselineAuthority>
>();

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.byteLength !== right.byteLength) return false;
  let difference = 0;
  for (let index = 0; index < left.byteLength; index += 1) {
    difference |= left[index]! ^ right[index]!;
  }
  return difference === 0;
}

/** @internal Called only after the authoritative commit transaction succeeds. */
export function issuePostInsertEditCaptureBaselineAuthority(
  workspace: WorkspaceDoc,
  receiptInput: unknown,
): PostInsertEditCaptureBaselineAuthority {
  const receipt = parseCandidateCommitReceipt(receiptInput);
  const receiptHash = hashCandidateCommitReceipt(receipt);
  let byReceipt = AUTHORITIES_BY_WORKSPACE.get(workspace);
  if (!byReceipt) {
    byReceipt = new Map();
    AUTHORITIES_BY_WORKSPACE.set(workspace, byReceipt);
  }
  const existing = byReceipt.get(receiptHash);
  if (existing) return existing;

  const token = Object.freeze(
    Object.create(null),
  ) as PostInsertEditCaptureBaselineAuthority;
  const stateVector = Uint8Array.from(Y.encodeStateVector(workspace.ydoc));
  RECORDS.set(
    token as object,
    Object.freeze({ workspace, receiptHash, stateVector }),
  );
  byReceipt.set(receiptHash, token);
  return token;
}

export function postInsertEditCaptureBaselineAuthorityFor(
  workspace: WorkspaceDoc,
  receiptInput: unknown,
): PostInsertEditCaptureBaselineAuthority | null {
  const receipt = parseCandidateCommitReceipt(receiptInput);
  return (
    AUTHORITIES_BY_WORKSPACE.get(workspace)?.get(
      hashCandidateCommitReceipt(receipt),
    ) ?? null
  );
}

export function verifyPostInsertEditCaptureBaselineAuthority(input: {
  readonly authority: unknown;
  readonly workspace: WorkspaceDoc;
  readonly receipt: CandidateCommitReceiptV1;
}): boolean {
  if (
    input.authority === null ||
    (typeof input.authority !== 'object' &&
      typeof input.authority !== 'function')
  ) {
    return false;
  }
  const record = RECORDS.get(input.authority as object);
  if (
    !record ||
    record.workspace !== input.workspace ||
    record.receiptHash !== hashCandidateCommitReceipt(input.receipt) ||
    AUTHORITIES_BY_WORKSPACE.get(input.workspace)?.get(record.receiptHash) !==
      input.authority
  ) {
    return false;
  }
  return sameBytes(
    record.stateVector,
    Y.encodeStateVector(input.workspace.ydoc),
  );
}
