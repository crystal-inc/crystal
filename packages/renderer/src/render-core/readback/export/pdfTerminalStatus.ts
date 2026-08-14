import type { TransportOutcome } from './ExportTransport';

export const PDF_TERMINAL_STATUS = {
  completed: 3,
  failed: 6,
  sceneLimit: 7,
  sceneCycle: 8,
  byteLimit: 9,
} as const;

type PdfTerminalStatus =
  | { readonly kind: 'completed' }
  | { readonly kind: 'error'; readonly outcome: TransportOutcome }
  | { readonly kind: 'unknown' };

/** Decode the status vocabulary shared by the WASM and native PDF adapters. */
export function decodePdfTerminalStatus(status: number): PdfTerminalStatus {
  switch (status) {
    case PDF_TERMINAL_STATUS.completed:
      return { kind: 'completed' };
    case PDF_TERMINAL_STATUS.failed:
      return {
        kind: 'error',
        outcome: { kind: 'failed', detail: 'render-core PDF export failed' },
      };
    case PDF_TERMINAL_STATUS.sceneLimit:
      return {
        kind: 'error',
        outcome: {
          kind: 'resource-limit',
          limit: 'scene',
          detail: 'render-core PDF scene walk exceeded its export limit',
        },
      };
    case PDF_TERMINAL_STATUS.sceneCycle:
      return {
        kind: 'error',
        outcome: {
          kind: 'failed',
          detail: 'render-core PDF export scene contains a cycle',
        },
      };
    case PDF_TERMINAL_STATUS.byteLimit:
      return {
        kind: 'error',
        outcome: {
          kind: 'resource-limit',
          limit: 'bytes',
          detail: 'render-core PDF export exceeded its byte budget',
        },
      };
    default:
      return { kind: 'unknown' };
  }
}
