import {
  CheckpointArtifactSchema,
  type CheckpointArtifactV1,
  type RunEventFencesV1,
  type SemanticCheckpointManifestV1,
} from '@repo/api-contracts';
import { cloneNode, type BaseNode } from '@repo/engine/nodes';
import {
  decodeNativeSceneSnapshot,
  parseNativeSceneSnapshot,
  type NativeSceneSnapshotV4,
} from '@repo/engine/serialization';
import { canonicalJsonStringify, hashCanonicalJsonValue } from '@repo/shared';

const MAX_SERIALIZED_DOCUMENT_BYTES = 100_000_000;

export type CheckpointArtifactErrorCode =
  | 'ABORTED'
  | 'ARTIFACT_SCHEMA_INVALID'
  | 'ARTIFACT_HASH_MISMATCH'
  | 'CHECKPOINT_HASH_MISMATCH'
  | 'ARTIFACT_IDENTITY_MISMATCH'
  | 'FENCE_MISMATCH'
  | 'DOCUMENT_SCHEMA_INVALID'
  | 'ROOT_IDENTITY_MISMATCH'
  | 'PARENT_FIRST_IDENTITY_INVALID'
  | 'RESOURCE_IDENTITY_INVALID'
  | 'RESOURCE_HASH_MISMATCH'
  | 'DEPENDENCY_CLOSURE_MISMATCH'
  | 'PLACEMENT_MISMATCH'
  | 'RENDERER_CAPABILITY_MISMATCH'
  | 'RENDERER_UNSUPPORTED';

export class CheckpointArtifactError extends Error {
  readonly code: CheckpointArtifactErrorCode;
  readonly cause: unknown;

  constructor(code: CheckpointArtifactErrorCode, cause?: unknown) {
    super(code);
    this.name = 'CheckpointArtifactError';
    this.code = code;
    this.cause = cause;
  }
}

export type CheckpointResourceDescriptorV2 =
  CheckpointArtifactV1['resources'][number];

export interface PreparedCheckpointResourcesV2 {
  /** Metadata re-derived from the fetched bytes, in request order. */
  readonly resources: readonly CheckpointResourceDescriptorV2[];
  dispose(): void;
}

export interface CheckpointResourcePreparerV2 {
  prepare(
    resources: readonly CheckpointResourceDescriptorV2[],
    options: Readonly<{
      signal: AbortSignal;
      runId: string;
      checkpointId: string;
      artifactId: string;
    }>,
  ): Promise<PreparedCheckpointResourcesV2>;
}

export interface CheckpointDependencyVerifierV2 {
  /**
   * Re-derive the complete root/resource dependency closure from the parsed
   * document and the verified resource lease. The result must exactly equal
   * the immutable manifest set.
   */
  verify(
    input: Readonly<{
      snapshot: NativeSceneSnapshotV4;
      rootIds: readonly string[];
      resources: PreparedCheckpointResourcesV2;
      signal: AbortSignal;
    }>,
  ): Promise<readonly string[]>;
}

export interface CheckpointRendererCapabilityV2 {
  readonly capabilityId: string;
  assertSupported(snapshot: NativeSceneSnapshotV4): void;
}

export type CheckpointArtifactExpectationsV2 = Readonly<{
  runId: string;
  checkpointId: string;
  checkpointHash: string;
  candidateId: string;
  candidateHash: string;
  artifactId?: string;
  /** Present on durable events; absent from the frozen snapshot/manifest. */
  branchId: string;
  fences: RunEventFencesV1;
  placementHash: string;
  rendererCapabilityId: string;
}>;

export type ProjectedCheckpointGhostV2 = Readonly<{
  node: BaseNode;
  parentId: string | null;
  index: string | undefined;
}>;

export interface PreparedCheckpointArtifactV2 {
  readonly manifest: SemanticCheckpointManifestV1;
  readonly ghosts: readonly ProjectedCheckpointGhostV2[];
  readonly resources: PreparedCheckpointResourcesV2;
  readonly placementHash: string;
  readonly rendererCapabilityId: string;
  dispose(): void;
}

function fail(code: CheckpointArtifactErrorCode, cause?: unknown): never {
  throw new CheckpointArtifactError(code, cause);
}

function assertNotAborted(signal: AbortSignal): void {
  if (signal.aborted) fail('ABORTED', signal.reason);
}

function exactValue(left: unknown, right: unknown): boolean {
  try {
    return canonicalJsonStringify(left) === canonicalJsonStringify(right);
  } catch {
    return false;
  }
}

function exactStrings(
  left: readonly string[],
  right: readonly string[],
): boolean {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

function hasDuplicates(values: readonly string[]): boolean {
  return new Set(values).size !== values.length;
}

function parseArtifact(input: unknown): CheckpointArtifactV1 {
  const result = CheckpointArtifactSchema.safeParse(input);
  if (!result.success) fail('ARTIFACT_SCHEMA_INVALID', result.error);
  if (
    new TextEncoder().encode(result.data.serializedDocument).byteLength >
    MAX_SERIALIZED_DOCUMENT_BYTES
  ) {
    fail('ARTIFACT_SCHEMA_INVALID');
  }
  return result.data;
}

function parseDocument(serializedDocument: string): NativeSceneSnapshotV4 {
  let decoded: unknown;
  try {
    decoded = JSON.parse(serializedDocument);
    return parseNativeSceneSnapshot(decoded);
  } catch (error) {
    fail('DOCUMENT_SCHEMA_INVALID', error);
  }
}

function verifyArtifactIdentity(
  artifact: CheckpointArtifactV1,
  expectations: CheckpointArtifactExpectationsV2,
): void {
  const manifest = artifact.manifest;
  if (
    manifest.runId !== expectations.runId ||
    manifest.checkpointId !== expectations.checkpointId ||
    manifest.checkpointHash !== expectations.checkpointHash ||
    manifest.candidateId !== expectations.candidateId ||
    manifest.candidateHash !== expectations.candidateHash ||
    (expectations.artifactId !== undefined &&
      manifest.artifactId !== expectations.artifactId)
  ) {
    fail('ARTIFACT_IDENTITY_MISMATCH');
  }
  if (!exactValue(manifest.fences, expectations.fences)) {
    fail('FENCE_MISMATCH');
  }
  const actualHash = hashCanonicalJsonValue({
    serializedDocument: artifact.serializedDocument,
    resources: artifact.resources,
  });
  if (manifest.artifactHash !== actualHash) {
    fail('ARTIFACT_HASH_MISMATCH');
  }
  if (
    manifest.checkpointHash !==
    checkpointManifestHash(manifest, expectations.branchId)
  ) {
    fail('CHECKPOINT_HASH_MISMATCH');
  }
}

function verifyUniqueManifestIdentity(artifact: CheckpointArtifactV1): void {
  const resourceIds = artifact.resources.map(({ resourceId }) => resourceId);
  if (hasDuplicates(resourceIds)) fail('RESOURCE_IDENTITY_INVALID');
  if (
    hasDuplicates(artifact.manifest.rootIds) ||
    hasDuplicates(artifact.manifest.dependencyHashes)
  ) {
    fail('DEPENDENCY_CLOSURE_MISMATCH');
  }
}

function exactResourceMetadata(
  expected: readonly CheckpointResourceDescriptorV2[],
  actual: readonly CheckpointResourceDescriptorV2[],
): boolean {
  return (
    expected.length === actual.length &&
    expected.every((resource, index) => {
      const verified = actual[index];
      return (
        verified !== undefined &&
        resource.resourceId === verified.resourceId &&
        resource.contentHash === verified.contentHash &&
        resource.mediaType === verified.mediaType &&
        resource.byteLength === verified.byteLength
      );
    })
  );
}

function projectParentFirst(
  snapshot: NativeSceneSnapshotV4,
  expectedRootIds: readonly string[],
): readonly ProjectedCheckpointGhostV2[] {
  if (!exactStrings(snapshot.rootIds, expectedRootIds)) {
    fail('ROOT_IDENTITY_MISMATCH');
  }
  const graph = decodeNativeSceneSnapshot(snapshot);
  try {
    const ghosts: ProjectedCheckpointGhostV2[] = [];
    const visited = new Set<string>();
    const walk = (nodeId: string, parentId: string | null): void => {
      if (visited.has(nodeId)) fail('PARENT_FIRST_IDENTITY_INVALID');
      const node = graph.getNode(nodeId);
      if (node === undefined || node.parentId !== parentId) {
        fail('PARENT_FIRST_IDENTITY_INVALID');
      }
      const entry = graph
        .getChildEntries(parentId)
        .find((candidate) => candidate.id === nodeId);
      if (entry === undefined) fail('PARENT_FIRST_IDENTITY_INVALID');
      visited.add(nodeId);
      ghosts.push(
        Object.freeze({
          node: cloneNode(node, 'variant'),
          parentId,
          index: entry.index,
        }),
      );
      for (const child of graph.getChildEntries(nodeId)) {
        walk(child.id, nodeId);
      }
    };
    for (const rootId of expectedRootIds) walk(rootId, null);
    if (visited.size !== graph.getAllNodes().size) {
      fail('PARENT_FIRST_IDENTITY_INVALID');
    }
    return Object.freeze(ghosts);
  } finally {
    graph.destroy();
  }
}

/** Hash only the immutable root placement transforms in manifest root order. */
export function checkpointPlacementHash(
  input: unknown,
  rootIds: readonly string[],
): string {
  let snapshot: NativeSceneSnapshotV4;
  try {
    snapshot = parseNativeSceneSnapshot(input);
  } catch (error) {
    fail('DOCUMENT_SCHEMA_INVALID', error);
  }
  const nodes = new Map(snapshot.nodes.map((node) => [node.id, node]));
  const roots = rootIds.map((rootId) => {
    const node = nodes.get(rootId);
    if (node === undefined || node.parentId !== null) {
      fail('ROOT_IDENTITY_MISMATCH');
    }
    return Object.freeze({
      rootId,
      transform: node.components.transform,
    });
  });
  return hashCanonicalJsonValue({ rootIds, roots });
}

/**
 * Mirror the frozen server checkpoint preimage. `branchId` is deliberately an
 * argument because it is present on durable events but missing from the shared
 * manifest and recovery snapshot contracts.
 */
export function checkpointManifestHash(
  manifest: SemanticCheckpointManifestV1,
  branchId: string,
): string {
  if (branchId.length === 0) fail('CHECKPOINT_HASH_MISMATCH');
  return hashCanonicalJsonValue({
    runId: manifest.runId,
    branchId,
    branchVersion: manifest.fences.branchVersion,
    candidateId: manifest.candidateId,
    candidateHash: manifest.candidateHash,
    artifactId: manifest.artifactId,
    artifactHash: manifest.artifactHash,
    rootIds: manifest.rootIds,
    dependencyHashes: manifest.dependencyHashes,
    validationHash: manifest.validationHash,
    fences: {
      ...manifest.fences,
      branchVersion: manifest.fences.branchVersion,
      leaseGeneration: manifest.fences.leaseGeneration,
      checkpointHash: null,
      candidateId: manifest.candidateId,
      candidateHash: manifest.candidateHash,
    },
  });
}

function safeDispose(resources: PreparedCheckpointResourcesV2): void {
  try {
    resources.dispose();
  } catch {
    // Cleanup must not replace the validation error that caused it.
  }
}

/**
 * Validate and prepare a complete checkpoint without touching LocalScene or
 * WorkspaceDoc. Every authority-bearing identity is checked again at this
 * boundary even though the transport contract is typed.
 */
export async function prepareCheckpointArtifact(
  input: Readonly<{
    artifact: unknown;
    expectations: CheckpointArtifactExpectationsV2;
    resourcePreparer: CheckpointResourcePreparerV2;
    dependencyVerifier: CheckpointDependencyVerifierV2;
    renderer: CheckpointRendererCapabilityV2;
    signal: AbortSignal;
  }>,
): Promise<PreparedCheckpointArtifactV2> {
  assertNotAborted(input.signal);
  const artifact = parseArtifact(input.artifact);
  verifyArtifactIdentity(artifact, input.expectations);
  verifyUniqueManifestIdentity(artifact);
  const snapshot = parseDocument(artifact.serializedDocument);
  const ghosts = projectParentFirst(snapshot, artifact.manifest.rootIds);
  const placementHash = checkpointPlacementHash(
    snapshot,
    artifact.manifest.rootIds,
  );
  if (placementHash !== input.expectations.placementHash) {
    fail('PLACEMENT_MISMATCH');
  }
  if (input.renderer.capabilityId !== input.expectations.rendererCapabilityId) {
    fail('RENDERER_CAPABILITY_MISMATCH');
  }
  try {
    input.renderer.assertSupported(snapshot);
  } catch (error) {
    fail('RENDERER_UNSUPPORTED', error);
  }

  assertNotAborted(input.signal);
  const resources = await input.resourcePreparer.prepare(artifact.resources, {
    signal: input.signal,
    runId: artifact.manifest.runId,
    checkpointId: artifact.manifest.checkpointId,
    artifactId: artifact.manifest.artifactId,
  });
  let handedOff = false;
  try {
    assertNotAborted(input.signal);
    if (!exactResourceMetadata(artifact.resources, resources.resources)) {
      fail('RESOURCE_HASH_MISMATCH');
    }
    const manifestDependencies = artifact.manifest.dependencyHashes;
    if (
      artifact.resources.some(
        ({ contentHash }) => !manifestDependencies.includes(contentHash),
      )
    ) {
      fail('DEPENDENCY_CLOSURE_MISMATCH');
    }
    const verifiedDependencies = await input.dependencyVerifier.verify({
      snapshot,
      rootIds: artifact.manifest.rootIds,
      resources,
      signal: input.signal,
    });
    assertNotAborted(input.signal);
    if (
      hasDuplicates(verifiedDependencies) ||
      !exactStrings(manifestDependencies, verifiedDependencies)
    ) {
      fail('DEPENDENCY_CLOSURE_MISMATCH');
    }

    let disposed = false;
    const prepared: PreparedCheckpointArtifactV2 = Object.freeze({
      manifest: Object.freeze(artifact.manifest),
      ghosts,
      resources,
      placementHash,
      rendererCapabilityId: input.renderer.capabilityId,
      dispose() {
        if (disposed) return;
        disposed = true;
        resources.dispose();
      },
    });
    handedOff = true;
    return prepared;
  } finally {
    if (!handedOff) safeDispose(resources);
  }
}

export interface CheckpointArtifactPreparerV2 {
  prepare(
    artifact: unknown,
    expectations: CheckpointArtifactExpectationsV2,
    signal: AbortSignal,
  ): Promise<PreparedCheckpointArtifactV2>;
}

export function createCheckpointArtifactPreparer(
  input: Readonly<{
    resourcePreparer: CheckpointResourcePreparerV2;
    dependencyVerifier: CheckpointDependencyVerifierV2;
    renderer: CheckpointRendererCapabilityV2;
  }>,
): CheckpointArtifactPreparerV2 {
  return Object.freeze({
    prepare: (
      artifact: unknown,
      expectations: CheckpointArtifactExpectationsV2,
      signal: AbortSignal,
    ) =>
      prepareCheckpointArtifact({ ...input, artifact, expectations, signal }),
  });
}
