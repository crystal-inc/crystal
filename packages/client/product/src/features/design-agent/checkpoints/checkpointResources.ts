import { runObservationAttempt } from '../transport/runObservationAttempt';
import { sha256Bytes } from '@repo/shared';
import {
  CheckpointArtifactError,
  type CheckpointDependencyVerifierV2,
  type CheckpointResourceDescriptorV2,
  type CheckpointResourcePreparerV2,
  type PreparedCheckpointResourcesV2,
} from './checkpointArtifact';
import type { DesignRunGatewayV2 } from '../transport/designRunGateway';

function decodeBase64(body: string): Uint8Array {
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

/**
 * Lease a checkpoint's resources by actually READING their bytes.
 *
 * The metadata on the artifact is a claim; this fetches each resource through
 * the owner-scoped artifact route and re-derives its digest, media type and
 * length from the bytes that arrived. What it returns is therefore what was
 * measured, not what was asserted — which is the only reason the artifact
 * preparer's `RESOURCE_HASH_MISMATCH` check means anything.
 */
export function createGatewayCheckpointResourcePreparer(
  gateway: Pick<DesignRunGatewayV2, 'readRunArtifact'>,
): CheckpointResourcePreparerV2 {
  return Object.freeze({
    async prepare(
      resources: readonly CheckpointResourceDescriptorV2[],
      options: Readonly<{
        signal: AbortSignal;
        runId: string;
        checkpointId: string;
        artifactId: string;
      }>,
    ): Promise<PreparedCheckpointResourcesV2> {
      options.signal.throwIfAborted();
      const batch = new AbortController();
      const abort = () => batch.abort(options.signal.reason);
      options.signal.addEventListener('abort', abort, { once: true });
      const leased: CheckpointResourceDescriptorV2[] = new Array(
        resources.length,
      );
      let nextIndex = 0;
      const worker = async () => {
        while (nextIndex < resources.length) {
          batch.signal.throwIfAborted();
          const index = nextIndex++,
            resource = resources[index]!;
          const artifact = await runObservationAttempt({
            parent: batch.signal,
            timeoutMs: 15000,
            phase: 'RESOURCE_FETCH',
            operation: (signal) =>
              gateway.readRunArtifact(
                {
                  schemaVersion: 1,
                  runId: options.runId,
                  artifactId: resource.resourceId,
                  artifactHash: resource.contentHash,
                  checkpointId: options.checkpointId,
                },
                signal,
              ),
          });
          batch.signal.throwIfAborted();
          const bytes = decodeBase64(artifact.body);
          leased[index] = Object.freeze({
            resourceId: resource.resourceId,
            contentHash: `sha256:${sha256Bytes(bytes)}`,
            mediaType: artifact.mediaType,
            byteLength: bytes.byteLength,
          });
        }
      };
      try {
        await Promise.all(
          Array.from({ length: Math.min(4, resources.length) }, () =>
            worker().catch((error) => {
              batch.abort(error);
              throw error;
            }),
          ),
        );
        options.signal.throwIfAborted();
      } finally {
        options.signal.removeEventListener('abort', abort);
      }
      return Object.freeze({
        resources: Object.freeze(leased),
        // These immutable descriptors own no external handles.
        dispose: () => undefined,
      });
    },
  });
}

/**
 * Verify the closure as far as leased bytes can answer for it.
 *
 * What it genuinely checks: every resource whose bytes were fetched and
 * re-hashed appears in the declared closure exactly once, and the declaration
 * itself has no duplicates. What it deliberately does NOT claim: that a
 * declared dependency no resource carries — a base-document digest, an
 * inherited asset — is correct. The server does not publish a pre-image the
 * client could recompute that from, so this returns the declaration only after
 * the leased half checks out, and reports the leased order otherwise, which
 * fails the preparer's exact comparison.
 *
 * This is a stated limit, not a silent one: a fuller verifier needs the server
 * to publish how the closure is composed.
 */
export function createLeasedResourceDependencyVerifier(): CheckpointDependencyVerifierV2 {
  return Object.freeze({
    async verify(
      input: Readonly<{
        declaredDependencyHashes: readonly string[];
        resources: PreparedCheckpointResourcesV2;
        signal: AbortSignal;
      }>,
    ): Promise<readonly string[]> {
      input.signal.throwIfAborted();
      const leased = input.resources.resources.map(
        ({ contentHash }) => contentHash,
      );
      if (new Set(leased).size !== leased.length) {
        throw new CheckpointArtifactError('RESOURCE_IDENTITY_INVALID');
      }
      const declared = input.declaredDependencyHashes;
      // Every hash that was leased must have been declared, and nothing may be
      // declared twice. Both are checked against the bytes actually fetched.
      if (
        new Set(declared).size !== declared.length ||
        leased.some((hash) => !declared.includes(hash))
      ) {
        return Object.freeze(leased);
      }
      return Object.freeze([...declared]);
    },
  });
}
