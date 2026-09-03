import type { CanvasGenerationEvent } from './canvasGenerationContract';

export type CanvasGenerationRunEvent = Extract<
  CanvasGenerationEvent,
  { readonly runId: string }
>;

export type CanvasGenerationIngressErrorCode =
  | 'sequence-gap'
  | 'cross-run-event';

export class CanvasGenerationIngressError extends Error {
  readonly code: CanvasGenerationIngressErrorCode;

  constructor(code: CanvasGenerationIngressErrorCode) {
    super(`Canvas generation ingress failed: ${code}`);
    this.name = 'CanvasGenerationIngressError';
    this.code = code;
  }
}

export interface CanvasGenerationIngress {
  accept(event: CanvasGenerationRunEvent): 'accepted' | 'rejected';
}

export function createCanvasGenerationIngress(): CanvasGenerationIngress {
  let runId: string | null = null;
  let lastSeq = 0;
  return {
    accept(event) {
      if (runId === null) runId = event.runId;
      else if (event.runId !== runId) {
        throw new CanvasGenerationIngressError('cross-run-event');
      }
      if (event.seq <= lastSeq) return 'rejected';
      if (event.seq !== lastSeq + 1) {
        throw new CanvasGenerationIngressError('sequence-gap');
      }
      lastSeq = event.seq;
      return 'accepted';
    },
  };
}
