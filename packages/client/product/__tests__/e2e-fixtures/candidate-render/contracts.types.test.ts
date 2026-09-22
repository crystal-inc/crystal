import { describe, expectTypeOf, it } from 'vitest';
import type {
  CandidateRasterizerFailureV1,
  CandidateRenderDegradationV1,
  CandidateRenderDiagnosticV1,
  CandidateRendererIdentityV1,
  CandidateRenderRootSelectionV1,
  CanonicalMaterializationForRenderV1,
} from '@repo/renderer';
import type {
  CandidateCanonicalRenderInputV1,
  CandidateContextualRenderInputV1,
  CandidateRenderedArtifactBaseV1,
  CandidateRenderedArtifactV1,
  CandidateRenderBackgroundV1,
  CandidateRenderSetBudgetV1,
  CandidateRenderSetErrorV1,
  CandidateRenderSetRequestV1,
  CandidateRenderSetResultV1,
  CandidateResponsiveVariantRenderInputV1,
  CandidateRenderViewportV1,
} from '../../../src/features/e2e-fixtures/candidate-render/contracts';
// @ts-expect-error product contracts consume renderer contracts without re-exporting them
import type { CandidateRendererIdentityV1 as _ProductRendererIdentity } from '../../../src/features/e2e-fixtures/candidate-render/contracts';

type HasKey<Value, Key extends PropertyKey> = Key extends keyof Value
  ? true
  : false;
type TypeFingerprint<Value> = <Candidate>() => Candidate extends Value ? 1 : 2;
type IsExactly<Left, Right> =
  TypeFingerprint<Left> extends TypeFingerprint<Right>
    ? TypeFingerprint<Right> extends TypeFingerprint<Left>
      ? true
      : false
    : false;
type InvalidInputErrorContract = {
  readonly kind: 'invalid-input';
  readonly field: string;
  readonly message: string;
};
type SnapshotHashMismatchErrorContract = {
  readonly kind: 'snapshot-hash-mismatch';
  readonly expected: string;
  readonly actual: string;
};
type RasterizerFailedErrorContract = {
  readonly kind: 'rasterizer-failed';
  readonly stage:
    | 'canonical-root'
    | 'contact-sheet'
    | 'responsive-variant'
    | 'contextual';
  readonly artifactId: string;
  readonly failures: readonly CandidateRasterizerFailureV1[];
};
type BudgetExceededErrorContract = {
  readonly kind: 'budget-exceeded';
  readonly limit: 'artifact-count' | 'output-bytes' | 'wall-time';
  readonly actual: number;
  readonly maximum: number;
};
type CancelledErrorContract = {
  readonly kind: 'cancelled';
  readonly message: string;
};
type SuccessResult = Extract<CandidateRenderSetResultV1, { readonly ok: true }>;
type FailureResult = Extract<
  CandidateRenderSetResultV1,
  { readonly ok: false }
>;

describe('candidate render-set public contracts', () => {
  it('pins product ownership, immutable inputs, artifacts, and all-or-nothing results', () => {
    expectTypeOf<
      import('@repo/renderer').CandidateRendererIdentityV1
    >().toEqualTypeOf<{
      readonly rendererId: string;
      readonly buildId: string;
      readonly backend: string;
      readonly colorProfile: string;
    }>();
    expectTypeOf<
      import('../../../src/features/e2e-fixtures/candidate-render/contracts').CandidateRenderSetRequestV1
    >().toEqualTypeOf<CandidateRenderSetRequestV1>();

    const canonicalInput = {
      materialization:
        undefined as unknown as CanonicalMaterializationForRenderV1,
      selection: undefined as unknown as CandidateRenderRootSelectionV1,
      viewport: undefined as unknown as CandidateRenderViewportV1,
    } satisfies CandidateCanonicalRenderInputV1;

    expectTypeOf(
      canonicalInput,
    ).toMatchTypeOf<CandidateCanonicalRenderInputV1>();
    expectTypeOf<CandidateRenderBackgroundV1>().toEqualTypeOf<
      | { readonly kind: 'transparent' }
      | { readonly kind: 'solid'; readonly rgba: number }
    >();
    expectTypeOf<CandidateRenderViewportV1>().toEqualTypeOf<{
      readonly scale: number;
      readonly width: number;
      readonly height: number;
      readonly contentsOnly: boolean;
      readonly background: CandidateRenderBackgroundV1;
      readonly maxOutputBytes: number;
    }>();
    expectTypeOf<CandidateCanonicalRenderInputV1>().toEqualTypeOf<{
      readonly materialization: CanonicalMaterializationForRenderV1;
      readonly selection: CandidateRenderRootSelectionV1;
      readonly viewport: CandidateRenderViewportV1;
    }>();
    expectTypeOf<CandidateResponsiveVariantRenderInputV1>().toEqualTypeOf<{
      readonly variantId: string;
      readonly materialization: CanonicalMaterializationForRenderV1;
      readonly selection: CandidateRenderRootSelectionV1;
      readonly viewport: CandidateRenderViewportV1;
    }>();
    expectTypeOf<CandidateContextualRenderInputV1>().toEqualTypeOf<{
      readonly materialization: CanonicalMaterializationForRenderV1;
      readonly candidateRootIds: readonly string[];
      readonly neighbourRootIds: readonly string[];
      readonly viewport: CandidateRenderViewportV1;
    }>();
    expectTypeOf<CandidateRenderSetBudgetV1>().toEqualTypeOf<{
      readonly maxArtifacts: number;
      readonly maxOutputBytes: number;
      readonly maxWallTimeMs: number;
    }>();
    expectTypeOf<CandidateRenderSetRequestV1>().toEqualTypeOf<{
      readonly canonical: CandidateCanonicalRenderInputV1;
      readonly variants: readonly CandidateResponsiveVariantRenderInputV1[];
      readonly contextual: CandidateContextualRenderInputV1 | null;
      readonly contactSheet: boolean;
      readonly budget: CandidateRenderSetBudgetV1;
    }>();

    expectTypeOf<CandidateRenderedArtifactBaseV1>().toEqualTypeOf<{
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
    }>();
    expectTypeOf<CandidateRenderedArtifactV1>().toEqualTypeOf<
      CandidateRenderedArtifactBaseV1 &
        (
          | { readonly artifactKind: 'root'; readonly rootId: string }
          | { readonly artifactKind: 'contact-sheet' }
          | {
              readonly artifactKind: 'responsive-variant';
              readonly variantId: string;
            }
          | { readonly artifactKind: 'contextual' }
        )
    >();
    expectTypeOf<
      IsExactly<
        CandidateRenderSetErrorV1,
        | InvalidInputErrorContract
        | SnapshotHashMismatchErrorContract
        | RasterizerFailedErrorContract
        | BudgetExceededErrorContract
        | CancelledErrorContract
      >
    >().toEqualTypeOf<true>();
    expectTypeOf<CandidateRenderSetErrorV1['kind']>().toEqualTypeOf<
      | 'invalid-input'
      | 'snapshot-hash-mismatch'
      | 'rasterizer-failed'
      | 'budget-exceeded'
      | 'cancelled'
    >();
    expectTypeOf<
      IsExactly<
        Extract<CandidateRenderSetErrorV1, { readonly kind: 'invalid-input' }>,
        InvalidInputErrorContract
      >
    >().toEqualTypeOf<true>();
    expectTypeOf<
      IsExactly<
        Extract<
          CandidateRenderSetErrorV1,
          { readonly kind: 'snapshot-hash-mismatch' }
        >,
        SnapshotHashMismatchErrorContract
      >
    >().toEqualTypeOf<true>();
    expectTypeOf<
      IsExactly<
        Extract<
          CandidateRenderSetErrorV1,
          { readonly kind: 'rasterizer-failed' }
        >,
        RasterizerFailedErrorContract
      >
    >().toEqualTypeOf<true>();
    expectTypeOf<
      IsExactly<
        Extract<
          CandidateRenderSetErrorV1,
          { readonly kind: 'budget-exceeded' }
        >,
        BudgetExceededErrorContract
      >
    >().toEqualTypeOf<true>();
    expectTypeOf<
      IsExactly<
        Extract<CandidateRenderSetErrorV1, { readonly kind: 'cancelled' }>,
        CancelledErrorContract
      >
    >().toEqualTypeOf<true>();
    expectTypeOf<SuccessResult>().toEqualTypeOf<{
      readonly ok: true;
      readonly artifacts: readonly CandidateRenderedArtifactV1[];
      readonly degradations: readonly CandidateRenderDegradationV1[];
      readonly errors?: never;
    }>();
    expectTypeOf<FailureResult>().toEqualTypeOf<{
      readonly ok: false;
      readonly errors: readonly CandidateRenderSetErrorV1[];
      readonly degradations: readonly CandidateRenderDegradationV1[];
      readonly artifacts?: never;
    }>();

    expectTypeOf<
      HasKey<CandidateRenderSetRequestV1, 'serverRef'>
    >().toEqualTypeOf<false>();
    expectTypeOf<
      HasKey<CandidateRenderSetRequestV1, 'model'>
    >().toEqualTypeOf<false>();
    expectTypeOf<
      HasKey<CandidateRenderSetRequestV1, 'provider'>
    >().toEqualTypeOf<false>();
    expectTypeOf<
      HasKey<CandidateRenderSetRequestV1, 'direction'>
    >().toEqualTypeOf<false>();
    expectTypeOf<
      HasKey<CandidateRenderSetResultV1, 'accept'>
    >().toEqualTypeOf<false>();
    expectTypeOf<
      HasKey<CandidateRenderSetResultV1, 'commit'>
    >().toEqualTypeOf<false>();
    expectTypeOf<
      HasKey<CandidateRenderedArtifactV1, 'upload'>
    >().toEqualTypeOf<false>();
    expectTypeOf<
      HasKey<CandidateRenderSetRequestV1, string>
    >().toEqualTypeOf<false>();

    const request = undefined as unknown as CandidateRenderSetRequestV1;
    const variant =
      undefined as unknown as CandidateResponsiveVariantRenderInputV1;
    const contextual = undefined as unknown as CandidateContextualRenderInputV1;
    const artifact = undefined as unknown as CandidateRenderedArtifactBaseV1;

    // @ts-expect-error render-set requests are immutable
    request.contactSheet = false;
    // @ts-expect-error variant list is immutable
    request.variants.push(variant);
    // @ts-expect-error every responsive variant owns an immutable materialization
    variant.materialization = request.canonical.materialization;
    // @ts-expect-error contextual candidate roots are immutable
    contextual.candidateRootIds.push('candidate-2');
    // @ts-expect-error contextual neighbour roots are immutable
    contextual.neighbourRootIds.push('neighbour-2');
    // @ts-expect-error rendered PNG bytes cannot be replaced
    artifact.pngBytes = new Uint8Array();

    const illegalBackground: CandidateRenderBackgroundV1 = {
      // @ts-expect-error backgrounds have a closed discriminant
      kind: 'checkerboard',
    };
    void illegalBackground;

    // @ts-expect-error responsive variants require their own materialization
    const variantWithoutMaterialization: CandidateResponsiveVariantRenderInputV1 =
      {
        variantId: 'mobile',
        selection: request.canonical.selection,
        viewport: request.canonical.viewport,
      };
    void variantWithoutMaterialization;

    // @ts-expect-error contextual renders require a post-placement materialization
    const contextualWithoutMaterialization: CandidateContextualRenderInputV1 = {
      candidateRootIds: ['candidate-1'],
      neighbourRootIds: ['neighbour-1'],
      viewport: request.canonical.viewport,
    };
    void contextualWithoutMaterialization;

    // @ts-expect-error contextual renders require explicit neighbour roots
    const contextualWithoutNeighbours: CandidateContextualRenderInputV1 = {
      materialization: request.canonical.materialization,
      candidateRootIds: ['candidate-1'],
      viewport: request.canonical.viewport,
    };
    void contextualWithoutNeighbours;

    // @ts-expect-error rasterizer failures carry a required artifact identity
    const rasterizerErrorWithoutArtifactId: CandidateRenderSetErrorV1 = {
      kind: 'rasterizer-failed',
      stage: 'canonical-root',
      failures: [],
    };
    void rasterizerErrorWithoutArtifactId;

    const errorWithIllegalKind: CandidateRenderSetErrorV1 = {
      // @ts-expect-error render-set errors have a closed kind discriminant
      kind: 'renderer-unavailable',
    };
    void errorWithIllegalKind;

    const successWithErrorsSource = {
      ok: true as const,
      artifacts: [] as readonly CandidateRenderedArtifactV1[],
      degradations: [] as readonly CandidateRenderDegradationV1[],
      errors: [] as readonly CandidateRenderSetErrorV1[],
    };
    // @ts-expect-error a success cannot carry errors, including through structural assignment
    const successWithErrors: CandidateRenderSetResultV1 =
      successWithErrorsSource;
    void successWithErrors;

    const failureWithArtifactsSource = {
      ok: false as const,
      errors: [] as readonly CandidateRenderSetErrorV1[],
      degradations: [] as readonly CandidateRenderDegradationV1[],
      artifacts: [] as readonly CandidateRenderedArtifactV1[],
    };
    // @ts-expect-error a failure cannot carry artifacts, including through structural assignment
    const failureWithArtifacts: CandidateRenderSetResultV1 =
      failureWithArtifactsSource;
    void failureWithArtifacts;
  });
});
