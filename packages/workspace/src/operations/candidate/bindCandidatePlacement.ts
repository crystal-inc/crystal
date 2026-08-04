import {
  encodeNativeSceneSnapshot,
  hashNativeSceneSnapshot,
  parseNativeSceneSnapshot,
  type NativeSceneSnapshotV1,
} from '@repo/engine/serialization';
import { canonicalJsonStringify } from '@repo/shared';
import type { WorkspacePage } from '../../doc/WorkspacePage';
import type { NativeSnapshotWorkspace } from '../../snapshots/createWorkspaceFromNativeSnapshot';
import { createWorkspaceFromNativeSnapshot } from '../../snapshots/createWorkspaceFromNativeSnapshot';
import {
  applyCandidateOperations,
  createCandidateImmutableResourceContext,
  type CandidateApplyFailure,
  type CandidateDiagnostic,
  type CandidateImmutableResourceContext,
} from './applyCandidateOperations';
import {
  guardFromCandidatePlacementBinding,
  hashCandidatePlacementBinding,
  parseCandidateOperationsArtifact,
  parseCandidatePlacementAuthorization,
  parseCandidatePlacementBinding,
  parseCandidatePlacementGuard,
  parseDesignProgramSourceMap,
  CandidatePlacementContractError,
  type CandidateOperationsArtifactV1,
  type CandidatePlacementAuthorizationV1,
  type CandidatePlacementBindingV1,
  type CandidatePlacementGuardV1,
  type CandidatePlacementRootBindingV1,
  type DesignProgramSourceMapV1,
  type PlaceCandidateRootOperation,
} from './candidatePlacementContracts';
import {
  hashCandidatePlacementOperations,
  hashCandidateRootSubtree,
} from './candidatePlacementFingerprints';
import {
  deriveCandidatePlacementOperations,
  CandidatePlacementError,
  type CandidatePlacementFailureCode,
} from './candidatePlacementExecution';

export interface BindCandidatePlacementInput {
  readonly candidateId: string;
  readonly logicalPageId: string;
  readonly authorization: unknown;
  readonly creationArtifact: unknown;
  readonly sourceMap: unknown;
  readonly frozenSnapshot: unknown;
  readonly frozenResources: unknown;
}

export type BindCandidatePlacementResult =
  | {
      readonly ok: true;
      readonly cumulativeOperationsArtifact: CandidateOperationsArtifactV1;
      readonly placementBinding: CandidatePlacementBindingV1;
      readonly placementBindingHash: string;
      readonly snapshot: NativeSceneSnapshotV1;
      readonly snapshotHash: string;
    }
  | {
      readonly ok: false;
      readonly diagnostics: readonly {
        readonly code: CandidatePlacementFailureCode;
        readonly operationIndex: number | null;
        readonly message: string;
      }[];
    };

type BinderWorkspacePhase =
  | 'creation-replay'
  | 'first-cumulative-replay'
  | 'second-cumulative-replay';

/** Narrow deterministic seam for lifecycle and independent-replay tests. */
interface CandidatePlacementBinderTestSeam {
  readonly onWorkspaceCreated?: (phase: BinderWorkspacePhase) => void;
  readonly onWorkspaceDisposed?: (phase: BinderWorkspacePhase) => void;
  readonly secondReplaySnapshotHash?: (actualHash: string) => string;
}

class CandidatePlacementBinderError extends Error {
  readonly code: CandidatePlacementFailureCode;
  readonly operationIndex: number | null;

  constructor(
    code: CandidatePlacementFailureCode,
    message: string,
    operationIndex: number | null = null,
  ) {
    super(message);
    this.name = 'CandidatePlacementBinderError';
    this.code = code;
    this.operationIndex = operationIndex;
  }
}

interface ParsedBinderInput {
  readonly candidateId: string;
  readonly logicalPageId: string;
  readonly authorization: CandidatePlacementAuthorizationV1;
  readonly creationArtifact: CandidateOperationsArtifactV1;
  readonly sourceMap: DesignProgramSourceMapV1;
  readonly frozenSnapshot: NativeSceneSnapshotV1;
  readonly resources: CandidateImmutableResourceContext;
}

interface CreationReplayResult {
  readonly prePlacementSnapshotHash: string;
  readonly rootBindings: readonly CandidatePlacementRootBindingV1[];
  readonly placementOperations: readonly PlaceCandidateRootOperation[];
  readonly guard: CandidatePlacementGuardV1;
}

interface CumulativeReplayResult {
  readonly snapshot: NativeSceneSnapshotV1;
  readonly snapshotHash: string;
}

const PLACEMENT_FAILURE_CODES = new Set<CandidatePlacementFailureCode>([
  'invalid-placement-contract',
  'stale-placement-target',
  'invalid-root-binding',
  'placement-authority-violation',
  'placement-replay-mismatch',
]);

function binderError(
  code: CandidatePlacementFailureCode,
  message: string,
  operationIndex: number | null = null,
): never {
  throw new CandidatePlacementBinderError(code, message, operationIndex);
}

function assertBoundedIdentifier(value: string, label: string): void {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > 16_384 ||
    value === '__proto__' ||
    value === 'constructor' ||
    value === 'prototype'
  ) {
    binderError(
      'invalid-placement-contract',
      `${label} must be a safe non-empty bounded identifier`,
    );
  }
}

function parseInput(input: BindCandidatePlacementInput): ParsedBinderInput {
  const candidateId = input.candidateId;
  const logicalPageId = input.logicalPageId;
  assertBoundedIdentifier(candidateId, 'candidateId');
  assertBoundedIdentifier(logicalPageId, 'logicalPageId');
  const authorization = parseCandidatePlacementAuthorization(
    input.authorization,
  );
  const creationArtifact = parseCandidateOperationsArtifact(
    input.creationArtifact,
  );
  const sourceMap = parseDesignProgramSourceMap(input.sourceMap);
  const frozenSnapshot = parseNativeSceneSnapshot(input.frozenSnapshot);
  const resources = createCandidateImmutableResourceContext({
    snapshot: frozenSnapshot,
    resources: input.frozenResources,
  });
  const frozenSnapshotHash = hashNativeSceneSnapshot(frozenSnapshot);

  if (authorization.sourceSnapshotHash !== frozenSnapshotHash) {
    binderError(
      'invalid-placement-contract',
      'Placement authorization source snapshot hash does not match the frozen snapshot',
    );
  }
  if (creationArtifact.frozenTargetSnapshotHash !== frozenSnapshotHash) {
    binderError(
      'invalid-placement-contract',
      'Creation artifact frozen-target hash does not match the frozen snapshot',
    );
  }
  if (creationArtifact.effectiveSourceHash !== sourceMap.effectiveSourceHash) {
    binderError(
      'invalid-placement-contract',
      'Creation artifact and source map effective-source hashes do not match',
    );
  }
  if (
    creationArtifact.operations.some(
      (operation) => operation.kind === 'placeCandidateRoot',
    )
  ) {
    binderError(
      'placement-authority-violation',
      'Creation artifact must not contain a placement operation',
    );
  }

  return Object.freeze({
    candidateId,
    logicalPageId,
    authorization,
    creationArtifact,
    sourceMap,
    frozenSnapshot,
    resources,
  });
}

async function withHydratedWorkspace<T>(
  phase: BinderWorkspacePhase,
  input: ParsedBinderInput,
  seam: CandidatePlacementBinderTestSeam | undefined,
  run: (hydrated: NativeSnapshotWorkspace) => Promise<T>,
): Promise<T> {
  let hydrated: NativeSnapshotWorkspace | undefined;
  try {
    hydrated = await createWorkspaceFromNativeSnapshot(
      input.frozenSnapshot,
      input.resources.resources,
    );
    seam?.onWorkspaceCreated?.(phase);
    return await run(hydrated);
  } finally {
    if (hydrated) {
      try {
        await hydrated.dispose();
      } finally {
        seam?.onWorkspaceDisposed?.(phase);
      }
    }
  }
}

function throwApplyFailure(
  failure: CandidateApplyFailure,
  fallbackCode: CandidatePlacementFailureCode,
): never {
  const diagnostic = failure.diagnostics[0];
  if (!diagnostic) {
    binderError(fallbackCode, 'Candidate replay failed without a diagnostic');
  }
  const code = placementCode(diagnostic, fallbackCode);
  binderError(code, diagnostic.message, diagnostic.operationIndex);
}

function placementCode(
  diagnostic: CandidateDiagnostic,
  fallback: CandidatePlacementFailureCode,
): CandidatePlacementFailureCode {
  return PLACEMENT_FAILURE_CODES.has(
    diagnostic.code as CandidatePlacementFailureCode,
  )
    ? (diagnostic.code as CandidatePlacementFailureCode)
    : fallback;
}

function encodePageSnapshot(page: WorkspacePage): NativeSceneSnapshotV1 {
  return encodeNativeSceneSnapshot(
    page.sceneGraph,
    page.sceneGraph.getRootIds(),
  );
}

function sameStrings(
  left: readonly string[],
  right: readonly string[],
): boolean {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

function assertSourceMapProvenance(input: {
  readonly page: WorkspacePage;
  readonly frozenSnapshot: NativeSceneSnapshotV1;
  readonly sourceMap: DesignProgramSourceMapV1;
  readonly createdRootIds: readonly string[];
  readonly createdNativeIds: ReadonlySet<string>;
}): void {
  const frozenNodeIds = new Set(input.frozenSnapshot.nodes.map(({ id }) => id));
  const generatedIds = new Set<string>();
  const authorizedIds = new Set<string>();
  for (const entry of input.sourceMap.entries) {
    const target = entry.origin === 'generated' ? generatedIds : authorizedIds;
    for (const nativeNodeId of entry.nativeNodeIds) {
      target.add(nativeNodeId);
      if (entry.origin === 'generated') {
        if (
          frozenNodeIds.has(nativeNodeId) ||
          !input.createdNativeIds.has(nativeNodeId) ||
          !input.page.sceneGraph.getNode(nativeNodeId)
        ) {
          binderError(
            'invalid-root-binding',
            `Generated source-map evidence names foreign native node "${nativeNodeId}"`,
          );
        }
      } else if (!frozenNodeIds.has(nativeNodeId)) {
        binderError(
          'invalid-root-binding',
          `Authorized source-map evidence names non-frozen native node "${nativeNodeId}"`,
        );
      }
    }
  }

  for (const rootId of input.createdRootIds) {
    if (!generatedIds.has(rootId) || authorizedIds.has(rootId)) {
      binderError(
        'invalid-root-binding',
        `Created root "${rootId}" lacks unique generated source-map provenance`,
      );
    }
  }
}

async function replayCreation(
  input: ParsedBinderInput,
  seam: CandidatePlacementBinderTestSeam | undefined,
): Promise<CreationReplayResult> {
  return withHydratedWorkspace(
    'creation-replay',
    input,
    seam,
    async (hydrated) => {
      const result = await applyCandidateOperations({
        workspace: hydrated.workspace,
        page: hydrated.page,
        resources: input.resources,
        operations: input.creationArtifact.operations,
        authority: { mode: 'candidate-create' },
      });
      if (!result.ok) {
        throwApplyFailure(result, 'invalid-placement-contract');
      }
      if (
        result.rootIds.length === 0 ||
        result.rootIds.length > input.authorization.maxCreatedRoots ||
        new Set(result.rootIds).size !== result.rootIds.length
      ) {
        binderError(
          'invalid-root-binding',
          'Creation replay root count or identity exceeds the authorized binding',
        );
      }

      const createdNativeIds = new Set(
        Object.values(result.candidateToNativeId).filter((id) =>
          Boolean(hydrated.page.sceneGraph.getNode(id)),
        ),
      );
      assertSourceMapProvenance({
        page: hydrated.page,
        frozenSnapshot: input.frozenSnapshot,
        sourceMap: input.sourceMap,
        createdRootIds: result.rootIds,
        createdNativeIds,
      });

      const rootBindings = result.rootIds.map(
        (candidateRootNodeId, ordinal) => ({
          candidateRootNodeId,
          ordinal,
          expectedRootHash: hashCandidateRootSubtree(
            hydrated.page.sceneGraph,
            candidateRootNodeId,
          ),
        }),
      );
      const placementOperations = deriveCandidatePlacementOperations({
        graph: hydrated.page.sceneGraph,
        logicalPageId: input.logicalPageId,
        authorization: input.authorization,
        rootBindings,
      });
      const guard = parseCandidatePlacementGuard({
        authorizationHash: input.authorization.authorizationHash,
        rootBindings,
        placementOperationHash:
          hashCandidatePlacementOperations(placementOperations),
      });
      const prePlacementSnapshot = encodePageSnapshot(hydrated.page);
      return Object.freeze({
        prePlacementSnapshotHash: hashNativeSceneSnapshot(prePlacementSnapshot),
        rootBindings: guard.rootBindings,
        placementOperations,
        guard,
      });
    },
  );
}

async function replayCumulative(
  phase: 'first-cumulative-replay' | 'second-cumulative-replay',
  input: ParsedBinderInput,
  cumulativeArtifact: CandidateOperationsArtifactV1,
  guard: CandidatePlacementGuardV1,
  seam: CandidatePlacementBinderTestSeam | undefined,
): Promise<CumulativeReplayResult> {
  return withHydratedWorkspace(phase, input, seam, async (hydrated) => {
    const result = await applyCandidateOperations({
      workspace: hydrated.workspace,
      page: hydrated.page,
      logicalPageId: input.logicalPageId,
      resources: input.resources,
      operations: cumulativeArtifact.operations,
      authority: {
        mode: 'candidate-place',
        authorization: input.authorization,
        guard,
      },
    });
    if (!result.ok) {
      throwApplyFailure(result, 'placement-replay-mismatch');
    }
    if (
      !sameStrings(
        result.rootIds,
        guard.rootBindings.map(
          ({ candidateRootNodeId }) => candidateRootNodeId,
        ),
      )
    ) {
      binderError(
        'placement-replay-mismatch',
        'Cumulative replay returned roots that do not match the bound identity order',
      );
    }
    const snapshot = encodePageSnapshot(hydrated.page);
    return Object.freeze({
      snapshot,
      snapshotHash: hashNativeSceneSnapshot(snapshot),
    });
  });
}

function failureResult(cause: unknown): BindCandidatePlacementResult {
  let diagnostic: {
    readonly code: CandidatePlacementFailureCode;
    readonly operationIndex: number | null;
    readonly message: string;
  };
  if (
    cause instanceof CandidatePlacementBinderError ||
    cause instanceof CandidatePlacementError ||
    cause instanceof CandidatePlacementContractError
  ) {
    diagnostic = {
      code: cause.code,
      operationIndex: cause.operationIndex,
      message: cause.message,
    };
  } else {
    diagnostic = {
      code: 'invalid-placement-contract',
      operationIndex: null,
      message: cause instanceof Error ? cause.message : String(cause),
    };
  }
  return Object.freeze({
    ok: false,
    diagnostics: Object.freeze([Object.freeze(diagnostic)]),
  });
}

export async function bindCandidatePlacement(
  input: BindCandidatePlacementInput,
  testSeam?: CandidatePlacementBinderTestSeam,
): Promise<BindCandidatePlacementResult> {
  try {
    const parsed = parseInput(input);
    const creation = await replayCreation(parsed, testSeam);
    const cumulativeOperationsArtifact = parseCandidateOperationsArtifact({
      schemaVersion: 1,
      effectiveSourceHash: parsed.creationArtifact.effectiveSourceHash,
      frozenTargetSnapshotHash:
        parsed.creationArtifact.frozenTargetSnapshotHash,
      operations: [
        ...parsed.creationArtifact.operations,
        ...creation.placementOperations,
      ],
    });

    const firstReplay = await replayCumulative(
      'first-cumulative-replay',
      parsed,
      cumulativeOperationsArtifact,
      creation.guard,
      testSeam,
    );
    const placementBinding = parseCandidatePlacementBinding({
      schemaVersion: 1,
      candidateId: parsed.candidateId,
      authorizationHash: parsed.authorization.authorizationHash,
      prePlacementSnapshotHash: creation.prePlacementSnapshotHash,
      rootBindings: creation.rootBindings,
      placementOperationHash: creation.guard.placementOperationHash,
      postPlacementSnapshotHash: firstReplay.snapshotHash,
    });
    const placementBindingHash =
      hashCandidatePlacementBinding(placementBinding);

    const secondReplay = await replayCumulative(
      'second-cumulative-replay',
      parsed,
      cumulativeOperationsArtifact,
      guardFromCandidatePlacementBinding(placementBinding),
      testSeam,
    );
    const observedSecondHash =
      testSeam?.secondReplaySnapshotHash?.(secondReplay.snapshotHash) ??
      secondReplay.snapshotHash;
    if (observedSecondHash !== firstReplay.snapshotHash) {
      binderError(
        'placement-replay-mismatch',
        'Independent cumulative replay did not reach the bound semantic snapshot',
      );
    }
    const replayedBinding = parseCandidatePlacementBinding({
      ...placementBinding,
      postPlacementSnapshotHash: observedSecondHash,
    });
    if (
      hashCandidatePlacementBinding(replayedBinding) !== placementBindingHash ||
      canonicalJsonStringify(replayedBinding) !==
        canonicalJsonStringify(placementBinding)
    ) {
      binderError(
        'placement-replay-mismatch',
        'Independent cumulative replay did not reproduce the canonical placement binding',
      );
    }

    return Object.freeze({
      ok: true,
      cumulativeOperationsArtifact,
      placementBinding,
      placementBindingHash,
      snapshot: firstReplay.snapshot,
      snapshotHash: firstReplay.snapshotHash,
    });
  } catch (cause) {
    return failureResult(cause);
  }
}
