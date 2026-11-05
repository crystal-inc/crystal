import type { CandidateRenderDiagnosticV1 } from '../candidateRenderContracts';

/** Encoded content only. Publication, base64 and document authority belong to the caller. */
export interface RasterOutput {
  readonly bytes: Uint8Array;
  readonly mimeType: 'image/png' | 'image/jpeg';
  readonly width: number;
  readonly height: number;
  readonly diagnostics: readonly CandidateRenderDiagnosticV1[];
}

/** An already framed integer output, distinct from world-space extents and scale. */
export interface RasterDeviceSize {
  readonly width: number;
  readonly height: number;
}
