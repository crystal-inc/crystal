import type { ConsentFence } from '@/features/product-analytics/core/analyticsOutbox';
import {
  AnalyticsPrivacyPolicySchema,
  type AnalyticsPrivacyPolicy,
} from '@repo/api-contracts';

export const COLLECTION_RECEIPT_TTL_MS = 7 * 86400000;
export interface CollectionReceipt {
  version: 1;
  owner: string;
  policy: AnalyticsPrivacyPolicy;
  deviceChoiceEpoch: string;
  fenceEpoch: string;
  verifiedAt: number;
  expiresAt: number;
}
export type CollectionReceiptState =
  | { status: 'available'; receipt: CollectionReceipt; fence: ConsentFence }
  | { status: 'expired'; receipt: CollectionReceipt }
  | { status: 'missing' | 'denied' };
export type CollectionAuthority = AnalyticsPrivacyPolicy & {
  source: 'verified' | 'cached';
  expiresAt: number;
  verifiedAt: number;
  deviceChoiceEpoch: string;
  fenceEpoch: string;
};

/** Supplier recording/raw-memory authority is intentionally absent from a local receipt. */
export function collectionOnlyPolicy(
  policy: AnalyticsPrivacyPolicy,
): AnalyticsPrivacyPolicy {
  return {
    ...policy,
    purposes: {
      ...policy.purposes,
      categories: policy.purposes.product && policy.purposes.categories,
      replay: false,
    },
    rawMemory: false,
  };
}
export function parseCollectionReceipt(
  input: unknown,
): CollectionReceipt | null {
  if (
    !input ||
    typeof input !== 'object' ||
    !('version' in input) ||
    input.version !== 1 ||
    !('owner' in input) ||
    typeof input.owner !== 'string' ||
    !('policy' in input) ||
    !('deviceChoiceEpoch' in input) ||
    typeof input.deviceChoiceEpoch !== 'string' ||
    !('fenceEpoch' in input) ||
    typeof input.fenceEpoch !== 'string' ||
    !('verifiedAt' in input) ||
    typeof input.verifiedAt !== 'number' ||
    !('expiresAt' in input) ||
    typeof input.expiresAt !== 'number'
  )
    return null;
  if (
    !Number.isSafeInteger(input.verifiedAt) ||
    !Number.isSafeInteger(input.expiresAt) ||
    input.verifiedAt < 0 ||
    input.expiresAt !== input.verifiedAt + COLLECTION_RECEIPT_TTL_MS
  )
    return null;
  const policy = AnalyticsPrivacyPolicySchema.safeParse(input.policy);
  if (
    !policy.success ||
    policy.data.rawMemory ||
    policy.data.purposes.replay ||
    !(policy.data.purposes.product || policy.data.purposes.diagnostics)
  )
    return null;
  return {
    version: 1,
    owner: input.owner,
    policy: policy.data,
    deviceChoiceEpoch: input.deviceChoiceEpoch,
    fenceEpoch: input.fenceEpoch,
    verifiedAt: input.verifiedAt,
    expiresAt: input.expiresAt,
  };
}

export function collectionOwnerMatches(
  owner: string,
  accountId: string,
): boolean {
  try {
    const scope: unknown = JSON.parse(owner.slice('account:'.length));
    return (
      owner.startsWith('account:') &&
      Array.isArray(scope) &&
      scope.length === 2 &&
      typeof scope[0] === 'string' &&
      scope[1] === accountId
    );
  } catch {
    return false;
  }
}
