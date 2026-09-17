import type {
  NativeSceneResourceBundleV2,
  NativeSceneSnapshotV4,
} from '@repo/engine/serialization';
import type { PreparedCandidateResourceBundleV1 } from './preparedCandidateResourceStore';
import {
  type PreparedPropertySource,
  type ParsedLiteral,
  type Token,
} from '@repo/engine/tokens';
import type { WorkspaceBinaryResourceBundle, WorkspaceDoc } from '../../doc/WorkspaceDoc';
import type { WorkspacePage } from '../../doc/WorkspacePage';
import type { WorkspaceActionRunner } from '../../mutations';
import type { CandidateAuthorityV1 } from './candidateAuthority';
import type { CandidateOperation } from './candidateOperation';
import type { PlaceCandidateRootOperation } from './candidatePlacementContracts';
import type { CandidatePlacementFailureCode } from './candidatePlacementExecution';
import type { PreparedCandidateInstance } from './createCandidateInstance';

export interface CandidateImmutableResourceContext {
  readonly snapshot: NativeSceneSnapshotV4;
  readonly snapshotHash: string;
  readonly resources: NativeSceneResourceBundleV2;
  readonly resourceBundleHash: string;
}

export interface PreparedCandidateImmutableResourceContext {
  readonly snapshot: NativeSceneSnapshotV4;
  readonly snapshotHash: string;
  readonly resources: PreparedCandidateResourceBundleV1;
  readonly resourceBundleHash: string;
}

export type CandidateOperationResourceContext =
  | CandidateImmutableResourceContext
  | PreparedCandidateImmutableResourceContext;

export interface CreateCandidateImmutableResourceContextInput {
  readonly snapshot: unknown;
  readonly resources: unknown;
}

export interface ApplyCandidateOperationsInput {
  readonly workspace: WorkspaceDoc;
  readonly page: WorkspacePage;
  readonly operations: unknown;
  readonly resources: CandidateOperationResourceContext;
  /** Closed executor authority; omitted input means `candidate-create`. */
  readonly authority?: unknown;
  /** Stable logical identity required by top-level candidate placement. */
  readonly logicalPageId?: string;
  /** Parent candidate source map required by source-map patch preconditions. */
  readonly parentSourceMap?: ReadonlyMap<string, readonly string[]>;
  readonly runner?: WorkspaceActionRunner;
}

export interface CandidateDiagnostic {
  readonly code:
    | 'invalid-operation'
    | 'invalid-reference'
    | 'frozen-definition'
    | 'duplicate-id'
    | 'incompatible-target'
    | 'authority-violation'
    | 'apply-failed'
    | CandidatePlacementFailureCode;
  readonly operationIndex: number | null;
  readonly message: string;
}

export interface CandidateApplySuccess {
  readonly ok: true;
  readonly rootIds: readonly string[];
  readonly operationNativeIds: readonly (readonly string[])[];
  readonly candidateToNativeId: Readonly<Record<string, string>>;
  readonly diagnostics: readonly CandidateDiagnostic[];
}

export interface CandidateApplyFailure {
  readonly ok: false;
  readonly rootIds: readonly string[];
  readonly operationNativeIds: readonly (readonly string[])[];
  readonly candidateToNativeId: Readonly<Record<string, string>>;
  readonly diagnostics: readonly CandidateDiagnostic[];
}

export type CandidateApplyResult =
  | CandidateApplySuccess
  | CandidateApplyFailure;

export interface ValidationPlan {
  readonly operations: readonly CandidateOperation[];
  readonly rootIds: readonly string[];
  readonly operationNativeIds: readonly (readonly string[])[];
  readonly candidateToNativeId: Readonly<Record<string, string>>;
  readonly finalCollectionModeIds: ReadonlyMap<string, readonly string[]>;
  readonly preparedInstances: ReadonlyMap<number, PreparedCandidateInstance>;
  readonly preparedBindings: ReadonlyMap<number, PreparedCandidateBinding>;
  readonly placement: {
    readonly authority: Extract<
      CandidateAuthorityV1,
      { mode: 'candidate-place' }
    >;
    readonly operations: readonly PlaceCandidateRootOperation[];
  } | null;
  /** Frozen fonts and images this plan writes into the document before its operations. */
  readonly introducedBinaryResources: WorkspaceBinaryResourceBundle;
}

export type PreparedCandidateBinding =
  | {
      readonly kind: 'property-source';
      readonly source: PreparedPropertySource;
    }
  | {
      readonly kind: 'scalar-token';
      readonly token: Token;
      readonly literal: ParsedLiteral;
    };

export interface CandidateExecutionTestSeam {
  readonly onDryRunWorkspaceCreated?: (workspace: WorkspaceDoc) => void;
  readonly afterDryRunOperationApplied?: (operationIndex: number) => void;
  readonly beforeTargetCommit?: () => void | Promise<void>;
  readonly afterTargetOperationApplied?: (operationIndex: number) => void;
}

export class CandidateSemanticError extends Error {
  readonly code: CandidateDiagnostic['code'];
  readonly operationIndex: number | null;

  constructor(
    code: CandidateDiagnostic['code'],
    operationIndex: number | null,
    message: string,
  ) {
    super(message);
    this.name = 'CandidateSemanticError';
    this.code = code;
    this.operationIndex = operationIndex;
  }
}
