import {
  LossLedger,
  type TraceLossSummaryV2,
  type TraceRecordV2,
} from '@repo/renderer/render-core/trace';
import {
  profilerFrameRecord,
  type ProfilerFrame,
  type ProfilerFrameRecord,
} from './profilerReducers';

export const PROFILE_MEASUREMENT_VERSION = 1;
export { LossLedger };
export type ProfileLossSummary = TraceLossSummaryV2;

export interface ReactCommitSample {
  kind: 'react-commit';
  timestampMs: number;
  boundaryId: string;
  phase: 'mount' | 'update' | 'nested-update';
  actualDurationMs: number;
  baseDurationMs: number;
  startTimeMs: number;
  commitTimeMs: number;
}

export interface RenderFrameSample {
  kind: 'render-frame';
  timestampMs: number;
  frame: ProfilerFrame;
}

export interface RecordsDroppedSample {
  kind: 'records-dropped';
  timestampMs: number;
  source: 'pending-queue';
  count: number;
}

export type ProfileMeasurementSample =
  | ReactCommitSample
  | RenderFrameSample
  | RecordsDroppedSample;

interface ProfileRecordCoordinates {
  v: typeof PROFILE_MEASUREMENT_VERSION;
  sessionId: string;
  seq: number;
}

export type ReactCommitRecord = ProfileRecordCoordinates & ReactCommitSample;

export type RenderFrameRecord = ProfileRecordCoordinates &
  Omit<RenderFrameSample, 'frame'> & {
    frame: ProfilerFrameRecord;
  };

export type RecordsDroppedRecord = ProfileRecordCoordinates &
  RecordsDroppedSample;

export type ProfileMeasurementRecord =
  | ReactCommitRecord
  | RenderFrameRecord
  | RecordsDroppedRecord;

export function measurementRecord(
  sessionId: string,
  seq: number,
  sample: ProfileMeasurementSample,
): ProfileMeasurementRecord {
  const coordinates: ProfileRecordCoordinates = {
    v: PROFILE_MEASUREMENT_VERSION,
    sessionId,
    seq,
  };

  if (sample.kind === 'render-frame') {
    return {
      ...coordinates,
      ...sample,
      frame: profilerFrameRecord(sample.frame),
    };
  }

  return { ...coordinates, ...sample };
}

export function serializeMeasurementBatch(
  records: readonly ProfileMeasurementRecord[],
): string {
  if (records.length === 0) return '';
  return `${records.map((record) => JSON.stringify(record)).join('\n')}\n`;
}

export function serializeTraceV2Batch(
  records: readonly TraceRecordV2[],
): string {
  if (records.length === 0) return '';
  return `${records.map((record) => JSON.stringify(record)).join('\n')}\n`;
}
