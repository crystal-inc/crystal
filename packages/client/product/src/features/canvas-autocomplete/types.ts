import type {
  CanvasAutocompleteRejectionDetail,
  CanvasAutocompleteRejectionReason,
} from '@repo/api-contracts';
import type { CrystalDocument, CrystalPatch } from '@repo/crystal-format';

export type AutocompleteShape = 'insert' | 'edit';

/**
 * Why a completion was dropped: the contract's closed, reportable set, plus `provider-error` —
 * a slot the provider failed to produce. That one is the vendor's failure, not the model's
 * output, so it is kept apart from `unparseable` and reported as a bare `rejected`.
 */
export type RejectionReason =
  | CanvasAutocompleteRejectionReason
  | 'provider-error';

export interface ValidCompletion {
  readonly kind: 'patch';
  readonly patch: CrystalPatch;
  /** The window document with `patch` (after the authored cut) applied — what the ghost renders from. */
  readonly candidateDoc: CrystalDocument;
  readonly addedIds: readonly string[];
  readonly changedIds: readonly string[];
}

export interface RejectedCompletion {
  readonly kind: 'rejected';
  readonly reason: RejectionReason;
  readonly detail?: string;
  readonly diagnostic?: CanvasAutocompleteRejectionDetail;
}

export type CompletionVerdict = ValidCompletion | RejectedCompletion;

export interface Suggestion {
  readonly requestId: string;
  readonly shape: AutocompleteShape;
  readonly pageId: string;
  /** `CrystalProjection.revision` when the request was built; accept refuses any other. */
  readonly revision: number;
  readonly completion: ValidCompletion;
  /** Canonical patch key — the dismissal identity. */
  readonly key: string;
  readonly votes: number;
}
