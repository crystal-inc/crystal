import type {
  CommandReceiptV1,
  ReplayableRunEventV1,
  RunSnapshotV1,
} from '@repo/api-contracts';
import type { DesignRunGatewayV2 } from '../transport/designRunGateway';
import {
  createDesignRunEventStream,
  type AppliedCheckpointCursorV2,
  type DesignRunEventStreamOptionsV2,
  type DesignRunEventStreamV2,
} from '../transport/eventStream';
import type { DesignRunViewStateV2 } from './designRunReducer';

export type DesignRunEventStreamFactoryV2 = (
  options: DesignRunEventStreamOptionsV2,
) => DesignRunEventStreamV2;

export interface DesignRunProjectionLifecycleV2 {
  applyReplayableEvent(
    event: ReplayableRunEventV1,
    nextState: DesignRunViewStateV2,
    signal: AbortSignal,
  ): Promise<void>;
  reconcileSnapshot(
    snapshot: RunSnapshotV1,
    signal: AbortSignal,
  ): Promise<void>;
  reprojectLastGood(
    checkpoint: AppliedCheckpointCursorV2 | null,
    signal: AbortSignal,
  ): Promise<void>;
  releaseViews(): void;
}

export interface DesignRunDependenciesV2 {
  readonly gateway: DesignRunGatewayV2;
  readonly createEventStream: DesignRunEventStreamFactoryV2;
  readonly createConnectionId: () => string;
  readonly createCommandId: () => string;
  readonly createSteeredIntentIdentity: (
    userText: string,
    state: DesignRunViewStateV2,
    signal?: AbortSignal,
  ) => Promise<Readonly<{ intentRevisionId: string; intentHash: string }>>;
  readonly resolveApprovalGrantId: (
    state: DesignRunViewStateV2,
  ) => string | null;
  readonly projection: DesignRunProjectionLifecycleV2;
  /** Hold the document's background geometry writer independently of canvas views. */
  readonly suspendAutomaticGeometry?: () => () => void;
  readonly onCommandReceipt?: (receipt: CommandReceiptV1) => void;
}

export function createDesignRunDependencies(
  input: Omit<DesignRunDependenciesV2, 'createEventStream'> &
    Partial<Pick<DesignRunDependenciesV2, 'createEventStream'>>,
): DesignRunDependenciesV2 {
  return Object.freeze({
    ...input,
    createEventStream: input.createEventStream ?? createDesignRunEventStream,
  });
}
