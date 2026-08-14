import type {
  NativeSceneResourceBundleV1,
  NativeSceneSnapshotV3,
} from '@repo/engine/serialization';
import type { PreparedPropertySource } from '@repo/engine/tokens';
import type { ParsedLiteral, Variable } from '@repo/engine/variables';
import type { WorkspaceDoc } from '../../doc/WorkspaceDoc';
import type { WorkspacePage } from '../../doc/WorkspacePage';
import type { WorkspaceActionRunner } from '../../mutations';
import type { CandidateAuthorityV1 } from './candidateAuthority';
import type { CandidateOperation } from './candidateOperation';
import type { PlaceCandidateRootOperation } from './candidatePlacementContracts';
import type { CandidatePlacementFailureCode } from './candidatePlacementExecution';
import type { PreparedCandidateInstance } from './createCandidateInstance';

export interface CandidateImmutableResourceContext {
  readonly snapshot: NativeSceneSnapshotV3;
  readonly snapshotHash: string;
  readonly resources: NativeSceneResourceBundleV1;
  readonly resourceBundleHash: string;
}

export interface CreateCandidateImmutableResourceContextInput {
  readonly snapshot: unknown;
  readonly resources: unknown;
}

export interface ApplyCandidateOperationsInput {
  readonly workspace: WorkspaceDoc;
  readonly page: WorkspacePage;
  readonly operations: unknown;
  readonly resources: CandidateImmutableResourceContext;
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
}

export type PreparedCandidateBinding =
  | {
      readonly kind: 'numeric-property-source';
      readonly source: PreparedPropertySource;
    }
  | {
      readonly kind: 'scalar-variable';
      readonly variable: Variable;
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
