import type {
  CheckpointObservationRequestV1,
  CheckpointObservationV1,
  CompleteCheckpointObservationInputV1,
} from '@repo/api-contracts';
import type { DesignRunCheckpointProjectionV2 } from './checkpointProjection';
import type { CheckpointPresentationPortV1 } from './presentedCheckpoint';
import { createCheckpointObservation } from './checkpointObservation';
import { readEditorExportChannel } from '@/features/editor/core/engine/editorExportCapability';
import { runObservationAttempt } from '../transport/runObservationAttempt';

/** One sequential capture per client. Polling and capture stop with the document binding. */
export function startCheckpointObservationClient(
  input: Readonly<{
    projection: Pick<
      DesignRunCheckpointProjectionV2,
      'getSnapshot' | 'subscribe'
    >;
    presentation: CheckpointPresentationPortV1;
    documentId: string;
    readRunId(): string | null;
    pending(
      runId: string,
      signal: AbortSignal,
    ): Promise<CheckpointObservationRequestV1[]>;
    complete(
      value: CompleteCheckpointObservationInputV1,
      signal: AbortSignal,
    ): Promise<CheckpointObservationV1>;
  }>,
) {
  const controller = new AbortController();
  const capture = createCheckpointObservation({
    read(scopeId) {
      const snapshot = input.projection.getSnapshot(),
        proof = snapshot.presentationProof;
      const target = snapshot.observationTargets?.[scopeId],
        channel = readEditorExportChannel();
      if (
        !snapshot.viewProjected ||
        !proof ||
        proof.documentId !== input.documentId ||
        !target ||
        !channel
      )
        return null;
      return { proof, nodeId: target.nodeId, bounds: target.bounds, channel };
    },
    subscribe(listener) {
      const off = [
        input.projection.subscribe(listener),
        input.presentation.subscribeInvalidation(listener),
      ];
      return () => off.forEach((unsubscribe) => unsubscribe());
    },
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = async () => {
    const runId = input.readRunId();
    try {
      if (runId)
        await runObservationAttempt({
          parent: controller.signal,
          timeoutMs: 10_000,
          operation: async (signal) => {
            for (const request of await input.pending(runId, signal)) {
              if (signal.aborted || input.readRunId() !== runId) return;
              if (request.documentId !== input.documentId) continue;
              if (request.deadlineAtMs <= Date.now()) continue;
              // Wait briefly for ordered checkpoint delivery, without ever exporting a different revision.
              while (
                !signal.aborted &&
                Date.now() < request.deadlineAtMs - 100
              ) {
                const proof = input.projection.getSnapshot().presentationProof;
                if (
                  proof?.runId === runId &&
                  proof.checkpointHash === request.checkpointHash
                )
                  break;
                await new Promise((resolve) => setTimeout(resolve, 50));
              }
              const result = await capture(request, signal);
              if (signal.aborted || input.readRunId() !== runId) return;
              const reply: CompleteCheckpointObservationInputV1 = {
                runId,
                artifactId: request.artifactId,
                result:
                  result.status === 'AVAILABLE'
                    ? { status: 'AVAILABLE', body: bytesToBase64(result.bytes) }
                    : result,
              };
              await input.complete(reply, signal);
            }
          },
        });
    } catch {
      /* A lost observation never retries or cancels paid generation. The host deadline settles it. */
    } finally {
      if (!controller.signal.aborted)
        timer = setTimeout(() => void tick(), 250);
    }
  };
  void tick();
  return () => {
    controller.abort();
    clearTimeout(timer);
  };
}
function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let at = 0; at < bytes.length; at += 8192)
    binary += String.fromCharCode(...bytes.subarray(at, at + 8192));
  return btoa(binary);
}
