import { eventIterator, oc } from '@orpc/contract';
import {
  CompleteEvidenceUploadInputSchema,
  EvidenceUploadGrantSchema,
  PrepareEvidenceUploadInputSchema,
  RequestEvidenceRefSchema,
} from './evidence';
import { RunEventSchema } from './events';
import {
  AckReceiptSchema,
  AckRunEventsInputSchema,
  CheckpointArtifactSchema,
  CommandReceiptSchema,
  CommandRunInputSchema,
  LocateResumableRunInputSchema,
  ReadCheckpointInputSchema,
  ReadRunInputSchema,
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
const eventsContract = oc
  .input(StreamRunEventsInputSchema)
  .output(eventIterator(RunEventSchema));

type FrontierRunContractV2 = {
  prepareEvidenceUpload: typeof prepareEvidenceUploadContract;
  completeEvidenceUpload: typeof completeEvidenceUploadContract;
  locateResumable: typeof locateResumableContract;
  start: typeof startContract;
  command: typeof commandContract;
  snapshot: typeof snapshotContract;
  acknowledge: typeof acknowledgeContract;
  readCheckpoint: typeof readCheckpointContract;
  events: typeof eventsContract;
};

export const frontierRunContractV2: FrontierRunContractV2 = {
  prepareEvidenceUpload: prepareEvidenceUploadContract,
  completeEvidenceUpload: completeEvidenceUploadContract,
  locateResumable: locateResumableContract,
  start: startContract,
  command: commandContract,
  snapshot: snapshotContract,
  acknowledge: acknowledgeContract,
  readCheckpoint: readCheckpointContract,
  events: eventsContract,
};
