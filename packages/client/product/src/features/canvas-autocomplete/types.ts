import type { CrystalDocument, CrystalPatch } from '@repo/crystal-format';

export type AutocompleteShape = 'insert' | 'edit';

export type RejectionReason =
  | 'unparseable'
  | 'out-of-window'
  | 'forbidden-op'
  | 'cannot-accept-child'
  | 'invalid-attrs'
  | 'collision'
  | 'budget'
  | 'nothing-left'
  | 'no-consensus';

export interface ValidCompletion {
  readonly kind: 'patch';
  readonly patch: CrystalPatch;
  /** The window document with the completion applied — what the ghost renders from. */
  readonly candidateDoc: CrystalDocument;
  readonly addedIds: readonly string[];
  readonly changedIds: readonly string[];
}

export interface RejectedCompletion {
  readonly kind: 'rejected';
  readonly reason: RejectionReason;
  readonly detail?: string;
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
