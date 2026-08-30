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

export const frontierRunContractV2 = {
  prepareEvidenceUpload: oc
    .input(PrepareEvidenceUploadInputSchema)
    .output(EvidenceUploadGrantSchema),
  completeEvidenceUpload: oc
    .input(CompleteEvidenceUploadInputSchema)
    .output(RequestEvidenceRefSchema),
  locateResumable: oc
    .input(LocateResumableRunInputSchema)
    .output(ResumableRunLocatorResultSchema),
  start: oc.input(StartRunInputSchema).output(RunAcceptedSchema),
  command: oc.input(CommandRunInputSchema).output(CommandReceiptSchema),
  snapshot: oc.input(ReadRunInputSchema).output(RunSnapshotSchema),
  acknowledge: oc.input(AckRunEventsInputSchema).output(AckReceiptSchema),
  readCheckpoint: oc
    .input(ReadCheckpointInputSchema)
    .output(CheckpointArtifactSchema),
  events: oc
    .input(StreamRunEventsInputSchema)
    .output(eventIterator(RunEventSchema)),
};
