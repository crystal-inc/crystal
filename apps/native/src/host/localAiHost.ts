import {
  AgentModelDiscoverySchema,
  LocalAiAssignmentSchema,
  LocalAiAssignmentStatusSchema,
  LocalAiCanvasRequestSchema,
  LocalAiEnvelopeSchema,
  LocalAiIdSchema,
  LocalAiMediaChunkSchema,
} from '@repo/api-contracts';
import type {
  LocalAiHost,
  ProviderPreparationProgress,
} from '@repo/product/platform';

type NativeInvoke = (
  command: string,
  args?: Record<string, unknown>,
) => Promise<unknown>;
type NativeChannel = { onmessage: (value: unknown) => void };
type ChannelFactory = (onmessage: (value: unknown) => void) => NativeChannel;

function nativeError(code: string): Error {
  return new Error(`LOCAL_AI_${code}`);
}

/** The webview owns only neutral frames; Rust owns the process and its subtree. */
export function createNativeLocalAiHost(
  invoke: NativeInvoke,
  channel: ChannelFactory,
): LocalAiHost {
  let disposed = false;
  let canvasHandler:
    | ((
        request: import('@repo/api-contracts').LocalAiCanvasRequest,
      ) => Promise<unknown>)
    | null = null;
  let canvasSubscribed = false;
  const available = () => {
    if (disposed) throw nativeError('DISPOSED');
  };

  return {
    async prepareProvider(provider, onProgress) {
      available();
      const events = channel((value) => {
        if (!value || typeof value !== 'object')
          throw nativeError('INVALID_PROGRESS');
        const progress = value as ProviderPreparationProgress;
        if (progress.phase === 'downloading') {
          if (
            !Number.isSafeInteger(progress.receivedBytes) ||
            !Number.isSafeInteger(progress.totalBytes) ||
            progress.receivedBytes < 0 ||
            progress.totalBytes <= 0 ||
            progress.receivedBytes > progress.totalBytes
          )
            throw nativeError('INVALID_PROGRESS');
        } else if (
          progress.phase !== 'verifying' &&
          progress.phase !== 'ready'
        ) {
          throw nativeError('INVALID_PROGRESS');
        }
        if (!disposed) onProgress(progress);
      });
      await invoke('local_ai_prepare_provider', { provider, channel: events });
    },
    async bindPrincipal(principalId) {
      available();
      await invoke('local_ai_bind_principal', { principalId });
    },
    async deviceId() {
      available();
      return LocalAiIdSchema.parse(await invoke('local_ai_device_id'));
    },
    async publicKey() {
      available();
      const value = await invoke('local_ai_public_key');
      if (
        typeof value !== 'string' ||
        value.length > 1024 ||
        value.length === 0
      )
        throw nativeError('INVALID_IDENTITY');
      return value;
    },
    async signDeviceChallenge(bytes) {
      available();
      if (bytes.length === 0 || bytes.length > 8192)
        throw nativeError('INVALID_CHALLENGE');
      const value = await invoke('local_ai_sign_challenge', { bytes });
      if (
        typeof value !== 'string' ||
        value.length > 1024 ||
        value.length === 0
      )
        throw nativeError('INVALID_SIGNATURE');
      return value;
    },
    async discover(signal) {
      available();
      signal?.throwIfAborted();
      return AgentModelDiscoverySchema.parse(await invoke('local_ai_discover'));
    },
    async *execute(rawAssignment, signal) {
      available();
      signal.throwIfAborted();
      const assignment = LocalAiAssignmentSchema.parse(rawAssignment);
      const requestId = crypto.randomUUID();
      // Durable receipts omit publications already acknowledged before a
      // reconnect. The first replayed publication may therefore start after 1.
      let expectedSequence: number | null = null;
      let error: Error | null = null;
      let ended = false;
      const queue: import('@repo/api-contracts').LocalAiPublication[] = [];
      let wake: (() => void) | null = null;
      const notify = () => {
        wake?.();
        wake = null;
      };
      const receive = (value: unknown) => {
        if (ended) return;
        try {
          const frame = LocalAiEnvelopeSchema.parse(value);
          if (
            frame.requestId !== requestId ||
            !Number.isSafeInteger(frame.sequence) ||
            frame.sequence < 1 ||
            (expectedSequence !== null && frame.sequence !== expectedSequence)
          )
            throw nativeError('FRAME_ORDER');
          if (frame.payload.kind === 'error')
            throw nativeError(frame.payload.code);
          if (
            frame.payload.kind !== 'publication' ||
            frame.payload.publication.sequence !== frame.sequence ||
            JSON.stringify(frame.payload.publication.fence) !==
              JSON.stringify(assignment.fence)
          )
            throw nativeError('INVALID_PUBLICATION');
          expectedSequence = frame.sequence + 1;
          queue.push(frame.payload.publication);
          if (frame.payload.publication.event.kind === 'completed')
            ended = true;
        } catch (cause) {
          error = cause instanceof Error ? cause : nativeError('INVALID_FRAME');
          ended = true;
        }
        notify();
      };
      const nativeChannel = channel(receive);
      const cancel = () => {
        void invoke('local_ai_cancel', { fence: assignment.fence }).catch(
          () => undefined,
        );
      };
      signal.addEventListener('abort', cancel, { once: true });
      try {
        await invoke('local_ai_execute', {
          assignment,
          requestId,
          channel: nativeChannel,
        });
        while (true) {
          while (queue.length) yield queue.shift()!;
          if (error) throw error;
          if (ended) return;
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
        }
      } finally {
        signal.removeEventListener('abort', cancel);
        if (!ended) cancel();
      }
    },
    async receiveMedia(chunk) {
      available();
      await invoke('local_ai_media_chunk', {
        chunk: LocalAiMediaChunkSchema.parse(chunk),
      });
    },
    async acknowledge(fence, sequence) {
      available();
      if (!Number.isSafeInteger(sequence) || sequence < 0)
        throw nativeError('INVALID_SEQUENCE');
      await invoke('local_ai_acknowledge', { fence, sequence });
    },
    async status(fence) {
      available();
      const value = await invoke('local_ai_status', { fence });
      return LocalAiAssignmentStatusSchema.nullable().parse(value);
    },
    onCanvasRequest(handler) {
      available();
      canvasHandler = handler;
      if (!canvasSubscribed) {
        canvasSubscribed = true;
        const events = channel((value) => {
          const frame = value as { requestId?: unknown; request?: unknown };
          const requestId =
            typeof frame?.requestId === 'string' ? frame.requestId : null;
          if (!requestId || !canvasHandler) return;
          void Promise.resolve()
            .then(async () => {
              const request = LocalAiCanvasRequestSchema.parse(frame.request);
              return canvasHandler!(request);
            })
            .then(
              (result) =>
                invoke('local_ai_canvas_respond', { requestId, result }),
              () =>
                invoke('local_ai_canvas_respond', {
                  requestId,
                  error: 'UNAVAILABLE',
                }),
            )
            .catch(() => undefined);
        });
        void invoke('local_ai_canvas_subscribe', { channel: events }).catch(
          () => {
            canvasSubscribed = false;
          },
        );
      }
      return () => {
        if (canvasHandler === handler) canvasHandler = null;
      };
    },
    async dispose() {
      if (disposed) return;
      disposed = true;
      canvasHandler = null;
      await invoke('local_ai_dispose');
    },
  };
}
