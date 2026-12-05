import { describe, expectTypeOf, it } from 'vitest';
import type {
  CandidateRasterizerFailureV1,
  CandidateRenderDegradationV1,
  CandidateRenderDiagnosticV1,
  CandidateRendererIdentityV1,
  CandidateRenderReadinessFailureV1,
  CandidateRenderRequiredResourceV1,
  CandidateRenderResourceAcknowledgementV1,
  CandidateRenderRootSelectionV1,
  CandidateRenderSettleBudgetV1,
  CandidateRenderSettleEvidenceV1,
  CanonicalMaterializationForRenderV1,
  FrozenSceneFontResourceV1,
  FrozenSceneImageResourceV1,
  SceneRasterizerApplySnapshotInputV1,
} from '../../src/index';
import type {
  NativeSceneResourceBundleV2,
  NativeSceneSnapshotV4,
} from '@repo/engine/serialization';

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

type RequiredFontContract = {
  readonly kind: 'font';
  readonly id: string;
  readonly contentHash: string;
  readonly byteLength: number;
  readonly family: string;
  readonly weight: number;
  readonly style: 'normal' | 'italic';
  readonly isFallback?: boolean;
};
type RequiredImageContract = {
  readonly kind: 'image';
  readonly id: string;
  readonly contentHash: string;
  readonly byteLength: number;
  readonly mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  readonly declaredWidth: number;
  readonly declaredHeight: number;
};
type ReadyFontContract = {
  readonly status: 'ready';
  readonly kind: 'font';
  readonly id: string;
  readonly contentHash: string;
  readonly byteLength: number;
};
type ReadyImageContract = {
  readonly status: 'ready';
  readonly kind: 'image';
  readonly id: string;
  readonly contentHash: string;
  readonly byteLength: number;
  readonly decodedWidth: number;
  readonly decodedHeight: number;
};
type UnsupportedResourceContract = {
  readonly status: 'unsupported';
  readonly kind: 'font' | 'image';
  readonly id: string;
  readonly contentHash: string;
  readonly byteLength: number;
  readonly reason: string;
};
type LayoutUnsettledFailureContract = {
  readonly kind: 'layout-unsettled';
  readonly passes: number;
  readonly stages: readonly string[];
};
type MissingFontFailureContract = {
  readonly kind: 'missing-font';
  readonly resourceId: string;
};
type UnsupportedFontFailureContract = {
  readonly kind: 'unsupported-font';
  readonly resourceId: string;
  readonly reason: string;
};
type TextMeasurementUnavailableFailureContract = {
  readonly kind: 'text-measurement-unavailable';
  readonly reason:
    | 'provider-unavailable'
    | 'resource-unavailable'
    | 'measurement-unavailable'
    | 'measurement-limit-exceeded';
  readonly message: string;
};
type InvalidAcknowledgementFailureContract = {
  readonly kind: 'invalid-resource-acknowledgement';
  readonly issue:
    | 'missing'
    | 'extra'
    | 'duplicate'
    | 'identity-mismatch'
    | 'decoded-dimensions-mismatch';
  readonly resourceKind: 'font' | 'image';
  readonly resourceId: string;
};
type RenderIncompleteFailureContract = {
  readonly kind: 'render-incomplete';
  readonly frames: number;
  readonly elapsedMs: number;
};
type ResourceLimitFailureContract = {
  readonly kind: 'resource-limit';
  readonly limit:
    | 'root-count'
    | 'node-count'
    | 'resource-count'
    | 'input-resource-bytes'
    | 'scale'
    | 'dimension'
    | 'pixel-count'
    | 'output-bytes'
    | 'wall-time';
  readonly actual: number;
  readonly maximum: number;
};
type ReadinessFailureContract =
  | LayoutUnsettledFailureContract
  | MissingFontFailureContract
  | TextMeasurementUnavailableFailureContract
  | UnsupportedFontFailureContract
  | InvalidAcknowledgementFailureContract
  | RenderIncompleteFailureContract
  | ResourceLimitFailureContract;
type OperationFailureContract = {
  readonly kind: 'operation-failed';
  readonly operation:
    | 'create-session'
    | 'register-resources'
    | 'prepare-geometry'
    | 'apply-snapshot'
    | 'settle-render'
    | 'export-root'
    | 'encode-png'
    | 'dispose-session';
  readonly code:
    | 'host-unavailable'
    | 'host-rejected'
    | 'export-failed'
    | 'png-encode-failed'
    | 'deadline-exceeded'
    | 'internal-error';
  readonly rootId: string | null;
  readonly message: string;
};

type RequiredFont = Extract<
  CandidateRenderRequiredResourceV1,
  { readonly kind: 'font' }
>;
type RequiredImage = Extract<
  CandidateRenderRequiredResourceV1,
  { readonly kind: 'image' }
>;
type ReadyFont = Extract<
  CandidateRenderResourceAcknowledgementV1,
  { readonly status: 'ready'; readonly kind: 'font' }
>;
type ReadyImage = Extract<
  CandidateRenderResourceAcknowledgementV1,
  { readonly status: 'ready'; readonly kind: 'image' }
>;
type UnsupportedResource = Extract<
  CandidateRenderResourceAcknowledgementV1,
  { readonly status: 'unsupported' }
>;
type InvalidAcknowledgement = Extract<
  CandidateRenderReadinessFailureV1,
  { readonly kind: 'invalid-resource-acknowledgement' }
>;
type ResourceLimit = Extract<
  CandidateRenderReadinessFailureV1,
  { readonly kind: 'resource-limit' }
>;
type OperationFailure = Extract<
  CandidateRasterizerFailureV1,
  { readonly kind: 'operation-failed' }
>;

describe('candidate render public contracts', () => {
  it('pins renderer-owned immutable DTOs and their closed failure vocabulary', () => {
    const readyImage = {
      status: 'ready',
      kind: 'image',
      id: 'image-1',
      contentHash: 'sha256:image',
      byteLength: 10,
      decodedWidth: 2,
      decodedHeight: 5,
    } as const satisfies CandidateRenderResourceAcknowledgementV1;

    expectTypeOf(readyImage).toMatchTypeOf<ReadyImage>();
    expectTypeOf<CanonicalMaterializationForRenderV1>().toEqualTypeOf<{
      readonly snapshot: NativeSceneSnapshotV4;
      readonly resources: NativeSceneResourceBundleV2;
      readonly snapshotHash: string;
    }>();
    expectTypeOf<CandidateRenderRootSelectionV1>().toEqualTypeOf<{
      readonly rootIds: readonly string[];
    }>();

    expectTypeOf<
      IsExactly<
        CandidateRenderRequiredResourceV1,
        RequiredFontContract | RequiredImageContract
      >
    >().toEqualTypeOf<true>();
    expectTypeOf<CandidateRenderRequiredResourceV1['kind']>().toEqualTypeOf<
      'font' | 'image'
    >();
    expectTypeOf<
      IsExactly<RequiredFont, RequiredFontContract>
    >().toEqualTypeOf<true>();
    expectTypeOf<
      IsExactly<RequiredImage, RequiredImageContract>
    >().toEqualTypeOf<true>();

    expectTypeOf<
      IsExactly<
        CandidateRenderResourceAcknowledgementV1,
        ReadyFontContract | ReadyImageContract | UnsupportedResourceContract
      >
    >().toEqualTypeOf<true>();
    expectTypeOf<
      CandidateRenderResourceAcknowledgementV1['status']
    >().toEqualTypeOf<'ready' | 'unsupported'>();
    expectTypeOf<
      CandidateRenderResourceAcknowledgementV1['kind']
    >().toEqualTypeOf<'font' | 'image'>();
    expectTypeOf<
      IsExactly<ReadyFont, ReadyFontContract>
    >().toEqualTypeOf<true>();
    expectTypeOf<
      IsExactly<ReadyImage, ReadyImageContract>
    >().toEqualTypeOf<true>();
    expectTypeOf<
      IsExactly<UnsupportedResource, UnsupportedResourceContract>
    >().toEqualTypeOf<true>();

    expectTypeOf<CandidateRenderSettleBudgetV1>().toEqualTypeOf<{
      readonly maxFrames: number;
      readonly maxWallTimeMs: number;
    }>();
    expectTypeOf<CandidateRenderSettleEvidenceV1>().toEqualTypeOf<
      | {
          readonly status: 'full';
          readonly frames: number;
          readonly elapsedMs: number;
        }
      | {
          readonly status: 'exhausted';
          readonly frames: number;
          readonly elapsedMs: number;
        }
    >();
    expectTypeOf<CandidateRendererIdentityV1>().toEqualTypeOf<{
      readonly rendererId: string;
      readonly buildId: string;
      readonly backend: string;
      readonly colorProfile: string;
    }>();

    expectTypeOf<
      IsExactly<CandidateRenderReadinessFailureV1, ReadinessFailureContract>
    >().toEqualTypeOf<true>();
    expectTypeOf<CandidateRenderReadinessFailureV1['kind']>().toEqualTypeOf<
      | 'layout-unsettled'
      | 'missing-font'
      | 'text-measurement-unavailable'
      | 'unsupported-font'
      | 'invalid-resource-acknowledgement'
      | 'render-incomplete'
      | 'resource-limit'
    >();
    expectTypeOf<
      IsExactly<InvalidAcknowledgement, InvalidAcknowledgementFailureContract>
    >().toEqualTypeOf<true>();
    expectTypeOf<
      IsExactly<ResourceLimit, ResourceLimitFailureContract>
    >().toEqualTypeOf<true>();
    expectTypeOf<
      IsExactly<
        Extract<
          CandidateRenderReadinessFailureV1,
          { readonly kind: 'layout-unsettled' }
        >,
        LayoutUnsettledFailureContract
      >
    >().toEqualTypeOf<true>();
    expectTypeOf<
      IsExactly<
        Extract<
          CandidateRenderReadinessFailureV1,
          { readonly kind: 'missing-font' }
        >,
        MissingFontFailureContract
      >
    >().toEqualTypeOf<true>();
    expectTypeOf<
      IsExactly<
        Extract<
          CandidateRenderReadinessFailureV1,
          { readonly kind: 'unsupported-font' }
        >,
        UnsupportedFontFailureContract
      >
    >().toEqualTypeOf<true>();
    expectTypeOf<
      IsExactly<
        Extract<
          CandidateRenderReadinessFailureV1,
          { readonly kind: 'render-incomplete' }
        >,
        RenderIncompleteFailureContract
      >
    >().toEqualTypeOf<true>();
    expectTypeOf<CandidateRenderDegradationV1>().toEqualTypeOf<{
      readonly kind: 'undecodable-image';
      readonly resourceId: string;
      readonly reason: string;
    }>();
    expectTypeOf<CandidateRenderDiagnosticV1>().toEqualTypeOf<{
      readonly kind: 'lossy-rendering';
      readonly feature: string;
      readonly nodeId: string | null;
    }>();
    expectTypeOf<
      IsExactly<
        CandidateRasterizerFailureV1,
        ReadinessFailureContract | OperationFailureContract
      >
    >().toEqualTypeOf<true>();
    expectTypeOf<CandidateRasterizerFailureV1['kind']>().toEqualTypeOf<
      | 'layout-unsettled'
      | 'missing-font'
      | 'text-measurement-unavailable'
      | 'unsupported-font'
      | 'invalid-resource-acknowledgement'
      | 'render-incomplete'
      | 'resource-limit'
      | 'operation-failed'
    >();
    expectTypeOf<
      IsExactly<OperationFailure, OperationFailureContract>
    >().toEqualTypeOf<true>();
    expectTypeOf<
      IsExactly<
        Extract<
          CandidateRasterizerFailureV1,
          { readonly kind: 'layout-unsettled' }
        >,
        LayoutUnsettledFailureContract
      >
    >().toEqualTypeOf<true>();
    expectTypeOf<
      IsExactly<
        Extract<
          CandidateRasterizerFailureV1,
          { readonly kind: 'missing-font' }
        >,
        MissingFontFailureContract
      >
    >().toEqualTypeOf<true>();
    expectTypeOf<
      IsExactly<
        Extract<
          CandidateRasterizerFailureV1,
          { readonly kind: 'unsupported-font' }
        >,
        UnsupportedFontFailureContract
      >
    >().toEqualTypeOf<true>();
    expectTypeOf<
      IsExactly<
        Extract<
          CandidateRasterizerFailureV1,
          { readonly kind: 'invalid-resource-acknowledgement' }
        >,
        InvalidAcknowledgementFailureContract
      >
    >().toEqualTypeOf<true>();
    expectTypeOf<
      IsExactly<
        Extract<
          CandidateRasterizerFailureV1,
          { readonly kind: 'render-incomplete' }
        >,
        RenderIncompleteFailureContract
      >
    >().toEqualTypeOf<true>();
    expectTypeOf<
      IsExactly<
        Extract<
          CandidateRasterizerFailureV1,
          { readonly kind: 'resource-limit' }
        >,
        ResourceLimitFailureContract
      >
    >().toEqualTypeOf<true>();

    expectTypeOf<
      HasKey<CanonicalMaterializationForRenderV1, 'registerResources'>
    >().toEqualTypeOf<false>();
    expectTypeOf<
      HasKey<CandidateRenderSettleEvidenceV1, 'ready'>
    >().toEqualTypeOf<false>();
    expectTypeOf<
      HasKey<CandidateRenderRequiredResourceV1, string>
    >().toEqualTypeOf<false>();

    const materialization =
      undefined as unknown as CanonicalMaterializationForRenderV1;
    const selection = undefined as unknown as CandidateRenderRootSelectionV1;
    const layoutFailure = undefined as unknown as Extract<
      CandidateRenderReadinessFailureV1,
      { readonly kind: 'layout-unsettled' }
    >;

    // @ts-expect-error canonical materialization is immutable
    materialization.snapshotHash = 'sha256:changed';
    // @ts-expect-error ordered root selection is immutable
    selection.rootIds.push('another-root');
    // @ts-expect-error readiness evidence arrays are immutable
    layoutFailure.stages.push('changed');

    const illegalStatus: CandidateRenderResourceAcknowledgementV1 = {
      // @ts-expect-error acknowledgements have a closed status discriminant
      status: 'pending',
      kind: 'font',
      id: 'font-1',
      contentHash: 'sha256:font',
      byteLength: 10,
    };
    void illegalStatus;

    // @ts-expect-error ready image acknowledgement requires decoded dimensions
    const imageWithoutDecodedDimensions: CandidateRenderResourceAcknowledgementV1 =
      {
        status: 'ready',
        kind: 'image',
        id: 'image-1',
        contentHash: 'sha256:image',
        byteLength: 10,
      };
    void imageWithoutDecodedDimensions;

    // @ts-expect-error unsupported acknowledgement requires a reason
    const unsupportedWithoutReason: CandidateRenderResourceAcknowledgementV1 = {
      status: 'unsupported',
      kind: 'font',
      id: 'font-1',
      contentHash: 'sha256:font',
      byteLength: 10,
    };
    void unsupportedWithoutReason;

    // @ts-expect-error resource identity requires a content digest
    const fontWithoutDigest: CandidateRenderRequiredResourceV1 = {
      kind: 'font',
      id: 'font-1',
      byteLength: 10,
      family: 'Inter',
      weight: 400,
      style: 'normal',
    };
    void fontWithoutDigest;

    // @ts-expect-error invalid acknowledgement failures require the exact validation issue
    const acknowledgementWithoutIssue: CandidateRenderReadinessFailureV1 = {
      kind: 'invalid-resource-acknowledgement',
      resourceKind: 'image',
      resourceId: 'image-1',
    };
    void acknowledgementWithoutIssue;

    const resourceLimitWithResourceId: CandidateRenderReadinessFailureV1 = {
      kind: 'resource-limit',
      limit: 'resource-count',
      actual: 3,
      maximum: 2,
      // @ts-expect-error aggregate resource-limit failures do not identify one resource
      resourceId: 'image-1',
    };
    void resourceLimitWithResourceId;

    const operationWithIllegalCode: CandidateRasterizerFailureV1 = {
      kind: 'operation-failed',
      operation: 'encode-png',
      // @ts-expect-error operation failure codes are closed
      code: 'unknown-error',
      rootId: 'root-1',
      message: 'failed',
    };
    void operationWithIllegalCode;

    const failureWithIllegalKind: CandidateRasterizerFailureV1 = {
      // @ts-expect-error rasterizer failures have a closed kind discriminant
      kind: 'resource-unavailable',
    };
    void failureWithIllegalKind;

    expectTypeOf<Omit<FrozenSceneFontResourceV1, 'bytes'>>().toMatchTypeOf<
      Extract<CandidateRenderRequiredResourceV1, { kind: 'font' }>
    >();
    expectTypeOf<Omit<FrozenSceneImageResourceV1, 'bytes'>>().toMatchTypeOf<
      Extract<CandidateRenderRequiredResourceV1, { kind: 'image' }>
    >();

    expectTypeOf<SceneRasterizerApplySnapshotInputV1>().not.toHaveProperty(
      'session',
    );
    expectTypeOf<SceneRasterizerApplySnapshotInputV1>().not.toHaveProperty(
      'capture',
    );
    expectTypeOf<SceneRasterizerApplySnapshotInputV1>().not.toHaveProperty(
      'exportChannel',
    );
    expectTypeOf<SceneRasterizerApplySnapshotInputV1>().not.toHaveProperty(
      'composePng',
    );
  });
});
