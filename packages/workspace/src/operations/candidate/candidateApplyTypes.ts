import type {
  NativeSceneResourceBundleV1,
  NativeSceneSnapshotV2,
} from '@repo/engine/serialization';
import type { ParsedLiteral, Variable } from '@repo/engine/variables';
import type { WorkspaceDoc } from '../../doc/WorkspaceDoc';
import type { WorkspacePage } from '../../doc/WorkspacePage';
import type { WorkspaceActionRunner } from '../../mutations';
import type { CandidateOperation } from './candidateOperation';
import type { PreparedCandidateInstance } from './createCandidateInstance';

export interface CandidateImmutableResourceContext {
  readonly snapshot: NativeSceneSnapshotV2;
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
  readonly runner?: WorkspaceActionRunner;
}

export interface CandidateDiagnostic {
  readonly code:
    | 'invalid-operation'
    | 'invalid-reference'
    | 'frozen-definition'
    | 'duplicate-id'
    | 'incompatible-target'
    | 'apply-failed';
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
}

export interface PreparedCandidateBinding {
  readonly variable: Variable;
  readonly literal: ParsedLiteral;
}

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
