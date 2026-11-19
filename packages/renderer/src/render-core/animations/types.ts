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
  readonly clipId: number;
}
