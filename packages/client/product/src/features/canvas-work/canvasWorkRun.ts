import type {
  CanvasWorkFailure,
  CanvasWorkReport,
} from '@repo/api-contracts/specialized-work';
export type CanvasWorkOutcome =
  /**
   * A durable design run persisted a commit. This does not prove brief coverage.
   */
  | Readonly<{
      kind: 'committed';
      runId: string;
      transactionId?: string;
      committedRevision?: string;
      report: CanvasWorkReport;
    }>
  | Readonly<{
      kind: 'preview-ready';
      runId: string;
      report: CanvasWorkReport;
    }>
  | Readonly<{
      kind: 'partial-valid';
      runId: string;
      report: CanvasWorkReport;
    }>
  | Readonly<{
      kind: 'failed';
      failure?: CanvasWorkFailure;
    }>
  | Readonly<{
      kind: 'cancelled' | 'timed-out' | 'disconnected';
    }>;

export type CanvasSteeringResult = 'accepted' | 'unavailable' | 'rejected';

export interface CanvasWorkRun {
  /** Only durable adapters with verified persisted conversation/run ownership
   * implement this seam. Never used while an invocation is active. */
  steerRestoredOwnedBy?(
    conversationId: string,
    userText: string,
  ): Promise<CanvasSteeringResult>;
  steer?(userText: string): Promise<CanvasSteeringResult>;
  execute(input: {
    invocationId?: string;
    rootRunId?: string;
    prompt: string;
    model: string;
    conversationId?: string;
    canvasTargetId?: string;
    authoringMode?: 'ROOT';
    signal?: AbortSignal;
  }): Promise<CanvasWorkOutcome>;
  terminate(
    reason: 'failed' | 'cancelled' | 'timed-out' | 'disconnected',
  ): boolean;
  reset(): Promise<void>;
  dispose(): Promise<void>;
}
