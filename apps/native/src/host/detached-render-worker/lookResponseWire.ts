import type {
  LocalAgentEditorRequest,
  LocalAgentEditorResult,
  LocalAgentRenderResult,
} from '@repo/api-contracts/local-ai/helper';

type RenderRequest = Extract<LocalAgentEditorRequest, { op: 'render' }>;

/** A native helper delivery can use the bytes checked by its own rendering worker.
 * Public callers receive the ordinary result and never allocate this second representation. */
interface LookDelivery {
  answer?: { result: LocalAgentRenderResult; json: Uint8Array };
}
const deliveries = new WeakMap<RenderRequest, LookDelivery>();

export function beginLookDelivery(request: RenderRequest) {
  const delivery: LookDelivery = {};
  deliveries.set(request, delivery);
  return {
    bytesFor(result: LocalAgentEditorResult) {
      return delivery.answer?.result === result
        ? delivery.answer.json
        : undefined;
    },
    close() {
      deliveries.delete(request);
      delivery.answer = undefined;
    },
  };
}

export function wantsLookResponseBytes(request: RenderRequest): boolean {
  return deliveries.has(request);
}

export function receiveLookResponseBytes(
  request: RenderRequest,
  result: LocalAgentRenderResult,
  json: Uint8Array,
): void {
  const delivery = deliveries.get(request);
  if (delivery) delivery.answer = { result, json };
}
