import type {
  CheckpointObservationRequestV1,
  CheckpointObservationV1,
  CompleteCheckpointObservationInputV1,
} from '@repo/api-contracts';
import { apiClient, type ApiClient } from '@/shared/api/client';
import type {
  PrepareSteerInputV1,
  PreparedSteerIdentityV1,
  AckReceiptV1,
  AckRunEventsInputV1,
  CheckpointArtifactV1,
  CommandReceiptV1,
  CommandRunInputV1,
  CompleteEvidenceUploadInputV1,
  EvidenceUploadGrantV1,
  LocateResumableRunInputV1,
  PrepareEvidenceUploadInputV1,
  ReadCheckpointInputV1,
  ReadRunArtifactInputV1,
  ReadRunInputV1,
  ReadStartPolicyInputV1,
  RequestEvidenceRefV1,
  ResumableRunLocatorResultV1,
  RunAcceptedV1,
  RunArtifactBytesV1,
  RunEventV1,
  RunSnapshotV1,
  RunStartPolicyV1,
  StartRunInputV1,
  StreamRunEventsInputV1,
} from '@repo/api-contracts';

type TransportOptionsV2 = Readonly<{ signal: AbortSignal }>;

export interface DesignRunTransportV2 {
  readCheckpointObservations?(
    input: { runId: string },
    options: TransportOptionsV2,
  ): Promise<CheckpointObservationRequestV1[]>;
  completeCheckpointObservation?(
    input: CompleteCheckpointObservationInputV1,
    options: TransportOptionsV2,
  ): Promise<CheckpointObservationV1>;
  prepareSteer?(
    input: PrepareSteerInputV1,
    options: TransportOptionsV2,
  ): Promise<PreparedSteerIdentityV1>;
  prepareEvidenceUpload(
    input: PrepareEvidenceUploadInputV1,
    options: TransportOptionsV2,
  ): Promise<EvidenceUploadGrantV1>;
  completeEvidenceUpload(
    input: CompleteEvidenceUploadInputV1,
    options: TransportOptionsV2,
  ): Promise<RequestEvidenceRefV1>;
  locateResumable(
    input: LocateResumableRunInputV1,
    options: TransportOptionsV2,
  ): Promise<ResumableRunLocatorResultV1>;
  start(
    input: StartRunInputV1,
    options: TransportOptionsV2,
  ): Promise<RunAcceptedV1>;
  command(
    input: CommandRunInputV1,
    options: TransportOptionsV2,
  ): Promise<CommandReceiptV1>;
  snapshot(
    input: ReadRunInputV1,
    options: TransportOptionsV2,
  ): Promise<RunSnapshotV1>;
  acknowledge(
    input: AckRunEventsInputV1,
    options: TransportOptionsV2,
  ): Promise<AckReceiptV1>;
  readCheckpoint(
    input: ReadCheckpointInputV1,
    options: TransportOptionsV2,
  ): Promise<CheckpointArtifactV1>;
  readRunArtifact(
    input: ReadRunArtifactInputV1,
    options: TransportOptionsV2,
  ): Promise<RunArtifactBytesV1>;
  readStartPolicy(
    input: ReadStartPolicyInputV1,
    options: TransportOptionsV2,
  ): Promise<RunStartPolicyV1>;
  events(
    input: StreamRunEventsInputV1,
    options: TransportOptionsV2,
  ): Promise<AsyncIterable<RunEventV1>>;
}

export interface DesignRunGatewayV2 {
  readCheckpointObservations?(
    runId: string,
    signal: AbortSignal,
  ): Promise<CheckpointObservationRequestV1[]>;
  completeCheckpointObservation?(
    input: CompleteCheckpointObservationInputV1,
    signal: AbortSignal,
  ): Promise<CheckpointObservationV1>;
  prepareSteer?(
    input: PrepareSteerInputV1,
    signal: AbortSignal,
  ): Promise<PreparedSteerIdentityV1>;
  prepareEvidenceUpload(
    input: PrepareEvidenceUploadInputV1,
    signal: AbortSignal,
  ): Promise<EvidenceUploadGrantV1>;
  completeEvidenceUpload(
    input: CompleteEvidenceUploadInputV1,
    signal: AbortSignal,
  ): Promise<RequestEvidenceRefV1>;
  locateResumable(
    input: LocateResumableRunInputV1,
    signal: AbortSignal,
  ): Promise<ResumableRunLocatorResultV1>;
  start(input: StartRunInputV1, signal: AbortSignal): Promise<RunAcceptedV1>;
  command(
    input: CommandRunInputV1,
    signal: AbortSignal,
  ): Promise<CommandReceiptV1>;
  snapshot(input: ReadRunInputV1, signal: AbortSignal): Promise<RunSnapshotV1>;
  acknowledge(
    input: AckRunEventsInputV1,
    signal: AbortSignal,
  ): Promise<AckReceiptV1>;
  readCheckpoint(
    input: ReadCheckpointInputV1,
    signal: AbortSignal,
  ): Promise<CheckpointArtifactV1>;
  /** Owner-scoped artifact bytes: checkpoint resources and review bodies alike. */
  readRunArtifact(
    input: ReadRunArtifactInputV1,
    signal: AbortSignal,
  ): Promise<RunArtifactBytesV1>;
  /** The deployment's budget and legal policy ranges, hash-bound. */
  readStartPolicy(
    input: ReadStartPolicyInputV1,
    signal: AbortSignal,
  ): Promise<RunStartPolicyV1>;
  events(
    input: StreamRunEventsInputV1,
    signal: AbortSignal,
  ): AsyncIterable<RunEventV1>;
}

type FrontierRunClientV2 = Pick<ApiClient, 'frontierRun'>;

export function createRpcDesignRunTransport(
  client: FrontierRunClientV2 = apiClient,
): DesignRunTransportV2 {
  const transport: DesignRunTransportV2 = {
    readCheckpointObservations: (input, options) =>
      client.frontierRun.readCheckpointObservations(input, options),
    completeCheckpointObservation: (input, options) =>
      client.frontierRun.completeCheckpointObservation(input, options),
    prepareSteer: (input, options) =>
      client.frontierRun.prepareSteer(input, options),
    prepareEvidenceUpload: (input, options) =>
      client.frontierRun.prepareEvidenceUpload(input, options),
    completeEvidenceUpload: (input, options) =>
      client.frontierRun.completeEvidenceUpload(input, options),
    locateResumable: (input, options) =>
      client.frontierRun.locateResumable(input, options),
    start: (input, options) => client.frontierRun.start(input, options),
    command: (input, options) => client.frontierRun.command(input, options),
    snapshot: (input, options) => client.frontierRun.snapshot(input, options),
    acknowledge: (input, options) =>
      client.frontierRun.acknowledge(input, options),
    readCheckpoint: (input, options) =>
      client.frontierRun.readCheckpoint(input, options),
    readRunArtifact: (input, options) =>
      client.frontierRun.readRunArtifact(input, options),
    readStartPolicy: (input, options) =>
      client.frontierRun.readStartPolicy(input, options),
    events: (input, options) => client.frontierRun.events(input, options),
  };
  return Object.freeze(transport);
}

async function* streamEvents(
  transport: DesignRunTransportV2,
  input: StreamRunEventsInputV1,
  signal: AbortSignal,
): AsyncGenerator<RunEventV1> {
  const source = await transport.events(input, { signal });
  const iterator = source[Symbol.asyncIterator]();
  try {
    while (!signal.aborted) {
      const next = await iterator.next();
      if (next.done === true) return;
      yield next.value;
    }
  } finally {
    await iterator.return?.(undefined);
  }
}

export function createDesignRunGateway(
  transport: DesignRunTransportV2 = createRpcDesignRunTransport(),
): DesignRunGatewayV2 {
  const gateway: DesignRunGatewayV2 = {
    readCheckpointObservations: (runId, signal) =>
      transport.readCheckpointObservations?.({ runId }, { signal }) ??
      Promise.resolve([]),
    completeCheckpointObservation: (input, signal) =>
      transport.completeCheckpointObservation?.(input, { signal }) ??
      Promise.resolve({ status: 'UNAVAILABLE', reason: 'CLIENT_UNAVAILABLE' }),
    prepareSteer: (input, signal) => {
      if (!transport.prepareSteer)
        throw new Error('DESIGN_RUN_STEER_PREPARATION_UNAVAILABLE');
      return transport.prepareSteer(input, { signal });
    },
    prepareEvidenceUpload: (input, signal) =>
      transport.prepareEvidenceUpload(input, { signal }),
    completeEvidenceUpload: (input, signal) =>
      transport.completeEvidenceUpload(input, { signal }),
    locateResumable: (input, signal) =>
      transport.locateResumable(input, { signal }),
    start: (input, signal) => transport.start(input, { signal }),
    command: (input, signal) => transport.command(input, { signal }),
    snapshot: (input, signal) => transport.snapshot(input, { signal }),
    acknowledge: (input, signal) => transport.acknowledge(input, { signal }),
    readCheckpoint: (input, signal) =>
      transport.readCheckpoint(input, { signal }),
    readRunArtifact: (input, signal) =>
      transport.readRunArtifact(input, { signal }),
    readStartPolicy: (input, signal) =>
      transport.readStartPolicy(input, { signal }),
    events: (input, signal) => streamEvents(transport, input, signal),
  };
  return Object.freeze(gateway);
}
