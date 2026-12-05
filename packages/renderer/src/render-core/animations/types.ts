import { ANIMATION_MAX_FRAME_GROWTH_TRACKS } from '../generated/deltaLayoutV2';
/** Immutable, product-neutral CSS export format. Coordinates are local to bounds. */
export type CanvasAnimationRect = readonly [
  x: number,
  y: number,
  width: number,
  height: number,
];
export type CanvasAnimationMatrix = readonly [
  a: number,
  b: number,
  c: number,
  d: number,
  e: number,
  f: number,
];
export interface CanvasAnimationSample {
  readonly timeMs: number;
  readonly transform: CanvasAnimationMatrix;
  readonly opacity: number;
}
export interface CanvasAnimationImage {
  readonly id: string;
  readonly src: string;
  readonly width: number;
  readonly height: number;
  readonly padding: number;
}
export interface CanvasAnimationImageVariant {
  readonly density: number;
  readonly imageId: string;
  readonly frames: readonly {
    readonly timeMs: number;
    readonly rect: CanvasAnimationRect;
  }[];
}
interface CanvasAnimationPrimitiveBase {
  readonly bounds: CanvasAnimationRect;
  readonly tintSlot: number;
  readonly samples: readonly CanvasAnimationSample[];
}
export type CanvasAnimationPrimitive =
  | (CanvasAnimationPrimitiveBase & {
      readonly kind: 'image' | 'mask';
      readonly variants: readonly CanvasAnimationImageVariant[];
    })
  | (CanvasAnimationPrimitiveBase & {
      readonly kind: 'roundedRect';
      /** Uniform circular corner radius in local clip units. */
      readonly radius: number;
    })
  | (CanvasAnimationPrimitiveBase & {
      readonly kind: 'stroke';
      readonly points: readonly (readonly [number, number])[];
      readonly closed: boolean;
      readonly widthCssPx: number;
    });
export interface CanvasAnimationClip {
  readonly id: string;
  readonly durationMs: number;
  /** For loops: play the intro once, then wrap within durationMs. */
  readonly introDurationMs: number;
  readonly loop: boolean;
  readonly fill: 'both';
  readonly space: 'world' | 'screen';
  readonly bounds: CanvasAnimationRect;
  readonly clip: CanvasAnimationRect | null;
  readonly primitives: readonly CanvasAnimationPrimitive[];
  /** Static, source-derived pose; an empty list hides the effect. */
  readonly reducedMotion: {
    readonly primitives: readonly CanvasAnimationPrimitive[];
  };
}
export interface CanvasAnimationCatalog {
  readonly formatVersion: 2;
  readonly sourceFingerprint: string;
  readonly sampleRateHz: number;
  readonly images: readonly CanvasAnimationImage[];
  readonly clips: readonly CanvasAnimationClip[];
}

export type CanvasAnimationPlacement =
  | {
      readonly kind: 'world';
      /** Top-left, top-right, bottom-right, bottom-left; maps clip bounds affinely. */
      readonly quad: readonly [
        number,
        number,
        number,
        number,
        number,
        number,
        number,
        number,
      ];
    }
  // Offset is in viewport CSS axes; rotation is clockwise radians about the
  // offset anchor. sizeCssPx maps clip bounds into that rotated local box.
  | {
      readonly kind: 'screen';
      readonly worldAnchor: readonly [number, number];
      readonly offsetCssPx: readonly [number, number];
      readonly sizeCssPx: readonly [number, number];
      readonly rotation: number;
    };
export interface CanvasAnimationInstance {
  readonly id: string;
  readonly generation: number;
  readonly clipId: string;
  /** Elapsed time on first acceptance of this ID/generation. */
  readonly elapsedMs: number;
  readonly placement: CanvasAnimationPlacement;
  /** Clip the canonical world quad with the matching scene frame's height track. */
  readonly growthNodeId?: string;
  /**
   * The world quad (and any placement transition) is measured against this
   * node's committed box. The renderer carries it with the node's live preview:
   * a drag, resize or group move of the node or an ancestor, and a commit that
   * lands before the owner re-measures. Ignored by a renderer without support.
   */
  readonly followNodeId?: string;
  /** Ease-out cubic from this quad to placement.quad on the generation clock. */
  readonly placementTransition?: {
    readonly from: Extract<CanvasAnimationPlacement, { kind: 'world' }>['quad'];
    readonly startMs: number;
    readonly durationMs: number;
  };
  /** Fade the original straight alpha of every tint on the same unwrapped clock. */
  readonly tintFade?: {
    readonly startMs: number;
    readonly durationMs: number;
    readonly opacity: number;
    readonly easing: 'linear' | 'ease-out-cubic';
  };
  /** Straight RGBA packed as 0xRRGGBBAA; indexed by primitive tintSlot. */
  readonly tints: readonly number[];
  readonly reducedMotion: boolean;
  /** Shares the current chrome label LOD gate; collision eligibility stays with the label owner. */
  readonly visibility?: 'always' | 'labels';
}
export interface CanvasAnimationLease {
  set(instances: readonly CanvasAnimationInstance[]): void;
  dispose(): void;
}
export interface CanvasAnimationPort {
  /** Paired renderer can sample placement and tint tracks independently of host frames. */
  readonly supportsInstanceTransitions?: boolean;
  /** Instances with ready resources, as supplied to the renderer. */
  snapshot?(): readonly CanvasAnimationSnapshotInstance[];
  /** Completed graph binding changes retire leases; owners may now read and reacquire. */
  subscribeInvalidation?(listener: () => void): () => void;
  acquire(catalog: CanvasAnimationCatalog): CanvasAnimationLease;
}
/** Stable until a set/dispose/resource rebind; Rust owns time after acceptance. */
export interface CanvasAnimationSnapshotInstance extends Omit<
  CanvasAnimationInstance,
  'clipId'
> {
  readonly instanceId: number;
  readonly growthWireId?: number;
  readonly followWireId?: number;
  readonly clipId: number;
}

/** Frame-growth height tracks one chrome frame carries; render-core's decoder
 * refuses a frame with more. Producers clamp to it, never exceed it. */
export const MAX_FRAME_GROWTH_TRACKS = ANIMATION_MAX_FRAME_GROWTH_TRACKS;
