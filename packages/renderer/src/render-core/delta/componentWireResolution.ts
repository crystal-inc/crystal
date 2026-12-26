import type {
  ComponentIndexReader,
  InstanceTreeMemoPass,
  ResolveInstanceTreeResult,
} from '@repo/engine/scene';

/** Page-qualified component lookup shared by every component wire section. */
export interface ComponentWireResolution {
  readonly pageId: string;
  readonly components: ComponentIndexReader;
  /** Instances whose exact page-qualified source disappeared this frame. */
  readonly blockedInstanceIds?: ReadonlySet<string>;
  /** Resolutions shared with the canvas's other readers: this batch's pass. */
  readonly memo?: InstanceTreeMemoPass<ResolveInstanceTreeResult>;
}
