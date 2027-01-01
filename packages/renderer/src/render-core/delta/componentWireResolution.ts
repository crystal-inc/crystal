import type {
  ComponentIndexReader,
  ResolvedComponentSet,
  ComponentSourceScene,
  InstanceTreeMemoPass,
  ResolveInstanceTreeResult,
} from '@repo/engine/scene';

/** Keep the authored set even while its selected variant is missing. */
export interface InstanceSwapTarget {
  readonly setId: string;
  readonly source: ResolvedComponentSet | undefined;
}

/** Page-qualified component lookup shared by every component wire section. */
export interface ComponentWireResolution {
  readonly pageId: string;
  /** Report the exact target selected by the wire writer, at any depth. */
  readonly onSwapTarget?: (target: InstanceSwapTarget) => void;
  readonly sourceScene?: ComponentSourceScene;
  readonly components: ComponentIndexReader;
  /** Instances whose exact page-qualified source disappeared this frame. */
  readonly blockedInstanceIds?: ReadonlySet<string>;
  /** Resolutions shared with the canvas's other readers: this batch's pass. */
  readonly memo?: InstanceTreeMemoPass<ResolveInstanceTreeResult>;
}
