import {
  getNodeRotatedVisualBounds,
  unionBounds,
  type Bounds,
} from '@repo/engine/geometry';
import {
  CheckpointArtifactSchema,
  type CheckpointArtifactV1,
  type RunEventFencesV1,
  type SemanticCheckpointManifestV1,
} from '@repo/api-contracts';
import { cloneNode, type BaseNode } from '@repo/engine/nodes';
import {
  decodeNativeSceneSnapshot,
  hashNativeScenePlacement,
  NATIVE_SCENE_SERIALIZED_DOCUMENT_MAX_LENGTH,
  NATIVE_SCENE_SNAPSHOT_LIMITS,
  NativeScenePlacementError,
  parseNativeSceneSnapshot,
  type NativeSceneSnapshotV4,
} from '@repo/engine/serialization';
import { canonicalJsonStringify, hashCanonicalJsonValue } from '@repo/shared';
import type { CheckpointActivityNode } from './checkpointActivityTargets';

/**
 * A cheap ceiling checked before `JSON.parse` ever sees the string, so a
 * hostile artifact cannot buy a large parse with a small schema check. It is
 * the engine's own budget for a whole snapshot rather than a number chosen
 * here, and it is stated in BYTES because that is what it bounds — the
 * code-unit ceiling the contract and the hasher share is a different unit and
 * lives in `NATIVE_SCENE_SERIALIZED_DOCUMENT_MAX_LENGTH`.
 */
const MAX_SERIALIZED_DOCUMENT_BYTES =
  NATIVE_SCENE_SNAPSHOT_LIMITS.maxCanonicalJsonBytes;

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
      /** What the immutable manifest declares the closure to be. */
      declaredDependencyHashes: readonly string[];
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
  /** Published by the durable event and by the recovery snapshot alike. */
  branchId: string;
  /**
   * Exact fences from the checkpoint publication event, when available.
   * Recovery snapshots carry the run's newer fences, not the publication's.
   * In that case the independently published checkpointHash authenticates the
   * original manifest (including all its fences) instead.
   */
  fences: RunEventFencesV1 | null;
  /**
   * Published on the recovery snapshot's active checkpoint, absent from the
   * durable event. Where present it is a second, independent statement of what
   * the manifest already carries, so both must agree.
   */
  placementHash?: string;
  rendererCapabilityId?: string;
}>;

export type ProjectedCheckpointGhostV2 = Readonly<{
  node: BaseNode;
  parentId: string | null;
  index: string | undefined;
}>;

export interface PreparedCheckpointArtifactV2 {
  readonly manifest: SemanticCheckpointManifestV1;
  readonly ghosts: readonly ProjectedCheckpointGhostV2[];
  readonly bounds: Bounds | null;
  readonly regionBounds?: Readonly<Record<string, Bounds>>;
  readonly activityNodes?: Readonly<Record<string, CheckpointActivityNode>>;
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
    manifest.branchId !== expectations.branchId ||
    (expectations.artifactId !== undefined &&
      manifest.artifactId !== expectations.artifactId)
  ) {
    fail('ARTIFACT_IDENTITY_MISMATCH');
  }
  if (
    expectations.fences !== null &&
    !exactValue(manifest.fences, expectations.fences)
  ) {
    fail('FENCE_MISMATCH');
  }
  // The document is one string that IS the document, so this side states the
  // same budget the server stated when it built the digest. A verifier holding
  // the default per-field ceiling would refuse every real page — and would
  // refuse it as a THROWN bound rather than as a hash mismatch, which is not
  // the failure the trust boundary is here to report.
  const actualHash = hashCanonicalJsonValue(
    {
      serializedDocument: artifact.serializedDocument,
      resources: artifact.resources,
    },
    { maxStringLength: NATIVE_SCENE_SERIALIZED_DOCUMENT_MAX_LENGTH },
  );
  if (manifest.artifactHash !== actualHash) {
    fail('ARTIFACT_HASH_MISMATCH');
  }
  if (manifest.checkpointHash !== checkpointManifestHash(manifest)) {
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
): Readonly<{
  ghosts: readonly ProjectedCheckpointGhostV2[];
  bounds: Bounds | null;
  regionBounds: Readonly<Record<string, Bounds>>;
  activityNodes: Readonly<Record<string, CheckpointActivityNode>>;
}> {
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
    // A transparent layout wrapper is part of the proposal, but its empty
    // extent is not the artwork the user reviews. Anchor actions to its
    // contents while retaining every node in the verified projection.
    const reviewBounds = (id: string): Bounds | null => {
      const node = graph.getNode(id)!;
      const children = graph.getChildIds(id);
      const transparentWrapper =
        node.type === 'frame' &&
        children.length > 0 &&
        node.components.children?.clipContent === false &&
        !node.components.strokes?.strokes.length &&
        !node.components.effects?.effects.length &&
        (node.components.fills?.fills ?? []).every(
          (fill) =>
            !fill.visible ||
            fill.opacity === 0 ||
            (fill.paint.type === 'solid' && fill.paint.color.a === 0),
        );
      return transparentWrapper
        ? unionBounds(
            children
              .map(reviewBounds)
              .filter((bounds): bounds is Bounds => bounds !== null),
          )
        : getNodeRotatedVisualBounds(graph, id);
    };
    const sourceNodes = new Map(snapshot.nodes.map((node) => [node.id, node]));
    const activityNodes: Record<string, CheckpointActivityNode> = {};
    for (const { node, parentId } of ghosts) {
      const bounds = getNodeRotatedVisualBounds(graph, node.id);
      if (!bounds) continue;
      activityNodes[node.id] = Object.freeze({
        parentId,
        contentHash: hashCanonicalJsonValue(sourceNodes.get(node.id)!),
        bounds: Object.freeze(bounds),
        visible:
          bounds.width > 0 &&
          bounds.height > 0 &&
          node.components.appearance?.visible !== false &&
          node.components.appearance?.opacity !== 0 &&
          (parentId === null || activityNodes[parentId]?.visible === true),
      });
    }
    return Object.freeze({
      ghosts: Object.freeze(ghosts),
      activityNodes: Object.freeze(activityNodes),
      regionBounds: Object.freeze(
        Object.fromEntries(
          [...graph.getAllNodes().values()]
            .filter(
              (node) =>
                node.components.children !== undefined ||
                expectedRootIds.includes(node.id),
            )
            .flatMap((node) => {
              const bounds = getNodeRotatedVisualBounds(graph, node.id);
              return bounds ? [[node.id, Object.freeze(bounds)]] : [];
            }),
        ),
      ),
      bounds: unionBounds(
        expectedRootIds
          .map(reviewBounds)
          .filter((bounds): bounds is Bounds => bounds !== null),
      ),
    });
  } finally {
    graph.destroy();
  }
}

/**
 * Where the projected document actually puts the manifest's roots.
 *
 * The pre-image is `@repo/engine`'s, not a second copy of it: the server hashes
 * a checkpoint's placement with exactly this function, and two definitions that
 * agree today would not agree forever.
 */
function projectedPlacementHash(
  snapshot: NativeSceneSnapshotV4,
  rootIds: readonly string[],
): string {
  try {
    return hashNativeScenePlacement(snapshot, rootIds);
  } catch (error) {
    if (error instanceof NativeScenePlacementError) {
      fail('ROOT_IDENTITY_MISMATCH', error);
    }
    fail('DOCUMENT_SCHEMA_INVALID', error);
  }
}

/**
 * Mirror the frozen server checkpoint preimage.
 *
 * Every value it hashes now lives on the manifest — `branchId`, the placement
 * digest and the renderer capability included — so a snapshot-only remount can
 * recompute the server's hash from the manifest alone, and no consumer has to
 * carry a value the manifest does not publish.
 */
export function checkpointManifestHash(
  manifest: SemanticCheckpointManifestV1,
): string {
  return hashCanonicalJsonValue({
    runId: manifest.runId,
    branchId: manifest.branchId,
    branchVersion: manifest.fences.branchVersion,
    candidateId: manifest.candidateId,
    candidateHash: manifest.candidateHash,
    artifactId: manifest.artifactId,
    artifactHash: manifest.artifactHash,
    rootIds: manifest.rootIds,
    dependencyHashes: manifest.dependencyHashes,
    validationHash: manifest.validationHash,
    placementHash: manifest.placementHash,
    rendererCapabilityId: manifest.rendererCapabilityId,
    ...(manifest.logicalPageId === undefined
      ? {}
      : { logicalPageId: manifest.logicalPageId }),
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
  const { ghosts, bounds, regionBounds, activityNodes } = projectParentFirst(
    snapshot,
    artifact.manifest.rootIds,
  );
  // The expectation comes from the manifest, whose every field is bound into
  // the independently published checkpoint hash; the comparison target comes
  // from the document actually being projected. Deriving both from the same
  // side would make the check self-attesting.
  const placementHash = projectedPlacementHash(
    snapshot,
    artifact.manifest.rootIds,
  );
  if (
    placementHash !== artifact.manifest.placementHash ||
    (input.expectations.placementHash !== undefined &&
      placementHash !== input.expectations.placementHash)
  ) {
    fail('PLACEMENT_MISMATCH');
  }
  if (
    input.renderer.capabilityId !== artifact.manifest.rendererCapabilityId ||
    (input.expectations.rendererCapabilityId !== undefined &&
      input.renderer.capabilityId !== input.expectations.rendererCapabilityId)
  ) {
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
      declaredDependencyHashes: manifestDependencies,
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
      bounds,
      regionBounds,
      activityNodes,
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
