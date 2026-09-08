import type {
  NativeSceneResourceBundleV2,
  NativeSceneSnapshotV4,
} from '@repo/engine/serialization';

export interface CanonicalMaterializationForRenderV1 {
  readonly snapshot: NativeSceneSnapshotV4;
  readonly resources: NativeSceneResourceBundleV2;
  readonly snapshotHash: string;
}

export interface CandidateRenderRootSelectionV1 {
  readonly rootIds: readonly string[];
}

export type CandidateRenderRequiredResourceV1 =
  | {
      readonly kind: 'font';
      readonly id: string;
      readonly contentHash: string;
      readonly byteLength: number;
      readonly family: string;
      readonly weight: number;
      readonly style: 'normal' | 'italic';
      /** Stable identity of one physical Unicode-subset face. */
      readonly subsetTag?: string;
      readonly isFallback?: boolean;
    }
  | {
      readonly kind: 'image';
      readonly id: string;
      readonly contentHash: string;
      readonly byteLength: number;
      readonly mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
      readonly declaredWidth: number;
      readonly declaredHeight: number;
    };

export type CandidateRenderResourceAcknowledgementV1 =
  | {
      readonly status: 'ready';
      readonly kind: 'font';
      readonly id: string;
      readonly contentHash: string;
      readonly byteLength: number;
    }
  | {
      readonly status: 'ready';
      readonly kind: 'image';
      readonly id: string;
      readonly contentHash: string;
      readonly byteLength: number;
      readonly decodedWidth: number;
      readonly decodedHeight: number;
    }
  | {
      readonly status: 'unsupported';
      readonly kind: 'font' | 'image';
      readonly id: string;
      readonly contentHash: string;
      readonly byteLength: number;
      readonly reason: string;
    };

export interface CandidateRenderSettleBudgetV1 {
  readonly maxFrames: number;
  readonly maxWallTimeMs: number;
}

export type CandidateRenderSettleEvidenceV1 =
  | {
      readonly status: 'full';
      readonly frames: number;
      readonly elapsedMs: number;
    }
  | {
      readonly status: 'exhausted';
      readonly frames: number;
      readonly elapsedMs: number;
    };

export interface CandidateRendererIdentityV1 {
  readonly rendererId: string;
  readonly buildId: string;
  readonly backend: string;
  readonly colorProfile: string;
}

export type CandidateRenderReadinessFailureV1 =
  | {
      readonly kind: 'layout-unsettled';
      readonly passes: number;
      readonly stages: readonly string[];
    }
  | { readonly kind: 'missing-font'; readonly resourceId: string }
  | {
      readonly kind: 'text-measurement-unavailable';
      readonly reason:
        | 'provider-unavailable'
        | 'resource-unavailable'
        | 'measurement-unavailable'
        | 'measurement-limit-exceeded';
      readonly message: string;
    }
  | {
      readonly kind: 'unsupported-font';
      readonly resourceId: string;
      readonly reason: string;
    }
  | {
      readonly kind: 'invalid-resource-acknowledgement';
      readonly issue:
        | 'missing'
        | 'extra'
        | 'duplicate'
        | 'identity-mismatch'
        | 'decoded-dimensions-mismatch';
      readonly resourceKind: 'font' | 'image';
      readonly resourceId: string;
    }
  | {
      readonly kind: 'render-incomplete';
      readonly frames: number;
      readonly elapsedMs: number;
    }
  | {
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

export type CandidateRenderDegradationV1 = {
  readonly kind: 'undecodable-image';
  readonly resourceId: string;
  readonly reason: string;
};

export type CandidateRenderDiagnosticV1 = {
  readonly kind: 'lossy-rendering';
  readonly feature: string;
  readonly nodeId: string | null;
};

export type CandidateRasterizerFailureV1 =
  | CandidateRenderReadinessFailureV1
  | {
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
