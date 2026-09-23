import type {
  CandidateRasterizerFailureV1,
  CandidateRenderDegradationV1,
  CandidateRenderDiagnosticV1,
  CandidateRendererIdentityV1,
  CandidateRenderRootSelectionV1,
  CanonicalMaterializationForRenderV1,
} from '@repo/renderer';

export type CandidateRenderBackgroundV1 =
  | { readonly kind: 'transparent' }
  | { readonly kind: 'solid'; readonly rgba: number };

export interface CandidateRenderViewportV1 {
  readonly scale: number;
  readonly width: number;
  readonly height: number;
  readonly contentsOnly: boolean;
  readonly background: CandidateRenderBackgroundV1;
  readonly maxOutputBytes: number;
}

export interface CandidateCanonicalRenderInputV1 {
  readonly materialization: CanonicalMaterializationForRenderV1;
  readonly selection: CandidateRenderRootSelectionV1;
  readonly viewport: CandidateRenderViewportV1;
}

export interface CandidateResponsiveVariantRenderInputV1 {
  readonly variantId: string;
  readonly materialization: CanonicalMaterializationForRenderV1;
  readonly selection: CandidateRenderRootSelectionV1;
  readonly viewport: CandidateRenderViewportV1;
}

export interface CandidateContextualRenderInputV1 {
  readonly materialization: CanonicalMaterializationForRenderV1;
  readonly candidateRootIds: readonly string[];
  readonly neighbourRootIds: readonly string[];
  readonly viewport: CandidateRenderViewportV1;
}

export interface CandidateRenderSetBudgetV1 {
  readonly maxArtifacts: number;
  readonly maxOutputBytes: number;
  readonly maxWallTimeMs: number;
}

export interface CandidateRenderSetRequestV1 {
  readonly canonical: CandidateCanonicalRenderInputV1;
  readonly variants: readonly CandidateResponsiveVariantRenderInputV1[];
  readonly contextual: CandidateContextualRenderInputV1 | null;
  readonly contactSheet: boolean;
  readonly budget: CandidateRenderSetBudgetV1;
}

export interface CandidateRenderedArtifactBaseV1 {
  readonly artifactId: string;
  readonly sourceSnapshotHash: string;
  readonly rootIds: readonly string[];
  readonly pngBytes: Uint8Array;
  readonly sha256: string;
  readonly width: number;
  readonly height: number;
  readonly renderer: CandidateRendererIdentityV1;
  readonly diagnostics: readonly CandidateRenderDiagnosticV1[];
  readonly degradations: readonly CandidateRenderDegradationV1[];
}

export type CandidateRenderedArtifactV1 = CandidateRenderedArtifactBaseV1 &
  (
    | { readonly artifactKind: 'root'; readonly rootId: string }
    | { readonly artifactKind: 'contact-sheet' }
    | {
        readonly artifactKind: 'responsive-variant';
        readonly variantId: string;
      }
    | { readonly artifactKind: 'contextual' }
  );

export type CandidateRenderSetErrorV1 =
  | {
      readonly kind: 'invalid-input';
      readonly field: string;
      readonly message: string;
    }
  | {
      readonly kind: 'snapshot-hash-mismatch';
      readonly expected: string;
      readonly actual: string;
    }
  | {
      readonly kind: 'rasterizer-failed';
      readonly stage:
        | 'canonical-root'
        | 'contact-sheet'
        | 'responsive-variant'
        | 'contextual';
      readonly artifactId: string;
      readonly failures: readonly CandidateRasterizerFailureV1[];
    }
  | {
      readonly kind: 'budget-exceeded';
      readonly limit: 'artifact-count' | 'output-bytes' | 'wall-time';
      readonly actual: number;
      readonly maximum: number;
    }
  | { readonly kind: 'cancelled'; readonly message: string };

export type CandidateRenderSetResultV1 =
  | {
      readonly ok: true;
      readonly artifacts: readonly CandidateRenderedArtifactV1[];
      readonly degradations: readonly CandidateRenderDegradationV1[];
      readonly errors?: never;
    }
  | {
      readonly ok: false;
      readonly errors: readonly CandidateRenderSetErrorV1[];
      readonly degradations: readonly CandidateRenderDegradationV1[];
      readonly artifacts?: never;
    };
