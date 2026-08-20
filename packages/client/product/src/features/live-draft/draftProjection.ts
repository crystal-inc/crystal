import type { Bounds } from '@repo/engine/geometry';
import type { CandidateRevisionV1 } from './contract';
import type { DraftSlotPlacementV1 } from './draftSlots';

/** The engine-facing projection port. Its implementation remains a client detail. */
export interface DraftProjectionV1 {
  show(input: {
    readonly revision: CandidateRevisionV1;
    readonly placement: DraftSlotPlacementV1;
  }): Promise<Readonly<{ bounds: Bounds; rootIds: readonly string[] }>>;
  clear(): void;
}
