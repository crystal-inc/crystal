import { sha256 } from '@repo/shared';
import type { RasterExportChannel } from '@/features/editor/core/engine/editorExportCapability';
import type { CheckpointPresentationIdentityV1 } from './presentedCheckpoint';
import {
  runObservationAttempt,
  RunObservationTimeoutError,
} from '../transport/runObservationAttempt';

import {
  CHECKPOINT_OBSERVATION_LIMITS,
  type CheckpointObservationRequestV1,
  type CheckpointObservationV1 as ObservationMetadata,
} from '@repo/api-contracts';
export type { CheckpointObservationRequestV1 } from '@repo/api-contracts';
export type CheckpointObservationV1 =
  | Extract<ObservationMetadata, { status: 'UNAVAILABLE' }>
  | (Extract<ObservationMetadata, { status: 'AVAILABLE' }> & {
      bytes: Uint8Array;
    });

export interface CheckpointObservationTarget {
  readonly proof: CheckpointPresentationIdentityV1;
  readonly nodeId: string;
  readonly bounds: Readonly<{ width: number; height: number }>;
  readonly channel: RasterExportChannel;
}
const LIMITS = CHECKPOINT_OBSERVATION_LIMITS;
const identityKeys = [
  'runId',
  'checkpointHash',
  'documentId',
  'logicalPageId',
] as const;
const unavailable = (
  reason: Extract<CheckpointObservationV1, { status: 'UNAVAILABLE' }>['reason'],
): CheckpointObservationV1 => ({ status: 'UNAVAILABLE', reason });

/** Capture only an authorized projected node while its presentation proof remains current. */
export function createCheckpointObservation(
  source: Readonly<{
    read(scopeId: string): CheckpointObservationTarget | null;
    subscribe(listener: () => void): () => void;
  }>,
) {
  return async (
    request: CheckpointObservationRequestV1,
    signal: AbortSignal,
  ): Promise<CheckpointObservationV1> => {
    if (signal.aborted) return unavailable('CANCELLED');
    const expected = { ...request };
    const target = source.read(expected.scopeId);
    if (!target) return unavailable('NO_RENDERER');
    if (identityKeys.some((key) => target.proof[key] !== expected[key]))
      return unavailable('STALE_CHECKPOINT');
    const { width, height } = target.bounds;
    if (![width, height].every((n) => Number.isFinite(n) && n > 0))
      return unavailable('LIMIT_EXCEEDED');
    // Both axes are bounded too, so a very wide node cannot exceed the renderer's texture ceiling.
    const scale = Math.min(
      1,
      Math.sqrt(LIMITS.maxPixels / width / height),
      2_000 / width,
      2_000 / height,
    );
    let invalidated = false;
    const controller = new AbortController();
    const off = source.subscribe(() => {
      invalidated = true;
      controller.abort();
    });
    const abort = () => controller.abort(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    const current = () => {
      const live = source.read(expected.scopeId);
      return (
        !invalidated &&
        !signal.aborted &&
        live?.channel === target.channel &&
        live.nodeId === target.nodeId &&
        live.proof.overlayGeneration === target.proof.overlayGeneration &&
        identityKeys.every((key) => live.proof[key] === expected[key])
      );
    };
    try {
      return await runObservationAttempt({
        parent: controller.signal,
        timeoutMs: LIMITS.maxMs,
        operation: async (attemptSignal) => {
          if (!current()) return unavailable('STALE_CHECKPOINT');
          const result = await target.channel.exportNode(target.nodeId, {
            format: 'png',
            scale,
            contentsOnly: true,
            bounds: { width, height },
            limits: LIMITS,
            signal: attemptSignal,
          });
          if (!current()) return unavailable('STALE_CHECKPOINT');
          if (attemptSignal.aborted) return unavailable('CAPTURE_TIMEOUT');
          if (!result.ok)
            return unavailable(
              result.error.kind === 'resource-limit'
                ? result.error.limit === 'time'
                  ? 'CAPTURE_TIMEOUT'
                  : 'LIMIT_EXCEEDED'
                : 'CAPTURE_FAILED',
            );
          const bytes = result.bytes.slice();
          if (bytes.length > LIMITS.maxBytes)
            return unavailable('LIMIT_EXCEEDED');
          const signature = [137, 80, 78, 71, 13, 10, 26, 10];
          if (
            bytes.length < 33 ||
            signature.some((n, i) => bytes[i] !== n) ||
            String.fromCharCode(...bytes.slice(12, 16)) !== 'IHDR'
          )
            return unavailable('CAPTURE_FAILED');
          const header = new DataView(
            bytes.buffer,
            bytes.byteOffset,
            bytes.byteLength,
          );
          const pixelWidth = header.getUint32(16),
            pixelHeight = header.getUint32(20);
          if (
            !pixelWidth ||
            !pixelHeight ||
            pixelWidth * pixelHeight > LIMITS.maxPixels ||
            pixelWidth > 2_000 ||
            pixelHeight > 2_000
          )
            return unavailable('LIMIT_EXCEEDED');
          return {
            artifactId: expected.artifactId,
            checkpointHash: expected.checkpointHash,
            scopeId: expected.scopeId,
            status: 'AVAILABLE',
            observationHash: `sha256:${sha256(bytes)}`,
            mediaType: 'image/png',
            width: pixelWidth,
            height: pixelHeight,
            byteLength: bytes.length,
            bytes,
          };
        },
      });
    } catch (error) {
      return unavailable(
        signal.aborted
          ? 'CANCELLED'
          : invalidated
            ? 'STALE_CHECKPOINT'
            : error instanceof RunObservationTimeoutError
              ? 'CAPTURE_TIMEOUT'
              : 'CAPTURE_FAILED',
      );
    } finally {
      off();
      signal.removeEventListener('abort', abort);
    }
  };
}
