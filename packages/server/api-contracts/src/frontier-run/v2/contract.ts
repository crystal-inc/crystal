import {
  ReadCheckpointObservationsInputSchema,
  PendingCheckpointObservationsSchema,
  CompleteCheckpointObservationInputSchema,
  CheckpointObservationSchema,
} from './checkpoint-observation';
import { PrepareSteerInputSchema, PreparedSteerIdentitySchema } from './steer';
import { eventIterator, oc } from '@orpc/contract';
import {
  CompleteEvidenceUploadInputSchema,
  EvidenceUploadGrantSchema,
  PrepareEvidenceUploadInputSchema,
  RequestEvidenceRefSchema,
} from './evidence';
import { RunEventSchema } from './events';
import { ReadStartPolicyInputSchema, RunStartPolicySchema } from './request';
import {
  AckReceiptSchema,
  AckRunEventsInputSchema,
  CheckpointArtifactSchema,
  CommandReceiptSchema,
  CommandRunInputSchema,
  LocateResumableRunInputSchema,
  ReadCheckpointInputSchema,
  ReadRunArtifactInputSchema,
  ReadRunInputSchema,
  RunArtifactBytesSchema,
  ResumableRunLocatorResultSchema,
  RunAcceptedSchema,
  RunSnapshotSchema,
  StartRunInputSchema,
  StreamRunEventsInputSchema,
} from './snapshots';

const prepareEvidenceUploadContract = oc
  .input(PrepareEvidenceUploadInputSchema)
  .output(EvidenceUploadGrantSchema);
const completeEvidenceUploadContract = oc
  .input(CompleteEvidenceUploadInputSchema)
  .output(RequestEvidenceRefSchema);
const locateResumableContract = oc
  .input(LocateResumableRunInputSchema)
  .output(ResumableRunLocatorResultSchema);
const startContract = oc.input(StartRunInputSchema).output(RunAcceptedSchema);
const commandContract = oc
  .input(CommandRunInputSchema)
  .output(CommandReceiptSchema);
const snapshotContract = oc.input(ReadRunInputSchema).output(RunSnapshotSchema);
const acknowledgeContract = oc
  .input(AckRunEventsInputSchema)
  .output(AckReceiptSchema);
const readCheckpointContract = oc
  .input(ReadCheckpointInputSchema)
  .output(CheckpointArtifactSchema);
/**
 * Publishes the deployment's budget and legal policy ranges, hash-bound so a
 * request assembled against an older policy is rejected rather than accepted
 * silently.
 */
const readStartPolicyContract = oc
  .input(ReadStartPolicyInputSchema)
  .output(RunStartPolicySchema);
/**
 * Owner-scoped artifact bytes for checkpoint resources and review bodies.
 *
 * Without it a projection could only claim to have verified resources it never
 * fetched, and the review surface could only guess.
 */
const readRunArtifactContract = oc
  .input(ReadRunArtifactInputSchema)
  .output(RunArtifactBytesSchema);
const eventsContract = oc
  .input(StreamRunEventsInputSchema)
  .output(eventIterator(RunEventSchema));

const prepareSteerContract = oc
  .input(PrepareSteerInputSchema)
  .output(PreparedSteerIdentitySchema);

const readCheckpointObservationsContract = oc
  .input(ReadCheckpointObservationsInputSchema)
  .output(PendingCheckpointObservationsSchema);
const completeCheckpointObservationContract = oc
  .input(CompleteCheckpointObservationInputSchema)
  .output(CheckpointObservationSchema);

type FrontierRunContractV2 = {
  readCheckpointObservations: typeof readCheckpointObservationsContract;
  completeCheckpointObservation: typeof completeCheckpointObservationContract;
  prepareSteer: typeof prepareSteerContract;
  prepareEvidenceUpload: typeof prepareEvidenceUploadContract;
  completeEvidenceUpload: typeof completeEvidenceUploadContract;
  locateResumable: typeof locateResumableContract;
  start: typeof startContract;
  command: typeof commandContract;
  snapshot: typeof snapshotContract;
  acknowledge: typeof acknowledgeContract;
  readCheckpoint: typeof readCheckpointContract;
  readRunArtifact: typeof readRunArtifactContract;
  readStartPolicy: typeof readStartPolicyContract;
  events: typeof eventsContract;
};

export const frontierRunContractV2: FrontierRunContractV2 = {
  readCheckpointObservations: readCheckpointObservationsContract,
  completeCheckpointObservation: completeCheckpointObservationContract,
  prepareSteer: prepareSteerContract,
  prepareEvidenceUpload: prepareEvidenceUploadContract,
  completeEvidenceUpload: completeEvidenceUploadContract,
  locateResumable: locateResumableContract,
  start: startContract,
  command: commandContract,
  snapshot: snapshotContract,
  acknowledge: acknowledgeContract,
  readCheckpoint: readCheckpointContract,
  readRunArtifact: readRunArtifactContract,
  readStartPolicy: readStartPolicyContract,
  events: eventsContract,
};
