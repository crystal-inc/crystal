import { createSceneRasterizer, type SceneRasterizerV1 } from '@repo/renderer';
import { getClientHost } from '@/platform';
import type {
  CandidateRenderedArtifactV1,
  CandidateRenderSetErrorV1,
  CandidateRenderSetRequestV1,
  CandidateRenderSetResultV1,
} from '@/features/e2e-fixtures/candidate-render/contracts';
import { produceCandidateRenderSet } from '@/features/e2e-fixtures/candidate-render/produceCandidateRenderSet';
import {
  CANDIDATE_RENDER_CAPABILITY_ROOT_ID,
  buildCandidateRenderCorpus,
  type CandidateRenderCorpus,
  type CandidateRenderE2EScenario,
} from './buildCandidateRenderCorpus';

export const CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS = Object.freeze({
  maxPngBytes: 4 * 1024 * 1024,
  chunkBytes: 12 * 1024,
  maxChunks: 342,
  maxBase64ChunkCodeUnits: 16 * 1024,
  maxStatusJsonCodeUnits: 32 * 1024,
  maxErrors: 16,
  maxErrorMessageCodeUnits: 1_024,
  maxIdentityStringCodeUnits: 1_024,
  maxRootIds: 32,
  maxRootIdCodeUnits: 1_024,
});

export type CandidateRenderErrorSummary =
  | { readonly kind: 'bridge-failure'; readonly message: string }
  | { readonly kind: 'cancelled'; readonly message: string }
  | {
      readonly kind: 'invalid-input';
      readonly field: string;
      readonly message: string;
    }
  | {
      readonly kind: 'snapshot-hash-mismatch';
      readonly expected: string;
      readonly actual: string;
    }
  | {
      readonly kind: 'budget-exceeded';
      readonly limit: 'artifact-count' | 'output-bytes' | 'wall-time';
      readonly actual: number;
      readonly maximum: number;
    }
  | {
      readonly kind: 'candidate-failure';
      readonly stage:
        | 'canonical-root'
        | 'contact-sheet'
        | 'responsive-variant'
        | 'contextual';
      readonly artifactId: string;
      readonly failure: Readonly<Record<string, unknown> & { kind: string }>;
    };

export type CandidateRenderStatus =
  | { readonly schemaVersion: 1; readonly state: 'idle'; readonly runId: 0 }
  | {
      readonly schemaVersion: 1;
      readonly state: 'rendering';
      readonly runId: number;
      readonly scenario: CandidateRenderE2EScenario;
    }
  | {
      readonly schemaVersion: 1;
      readonly state: 'succeeded';
      readonly runId: number;
      readonly scenario: 'capability-corpus';
      readonly artifact: {
        readonly artifactKind: 'root';
        readonly artifactId: string;
        readonly rootId: string;
        readonly sourceSnapshotHash: string;
        readonly rootIds: readonly string[];
        readonly sha256: string;
        readonly width: number;
        readonly height: number;
        readonly renderer: CandidateRenderedArtifactV1['renderer'];
        readonly byteLength: number;
        readonly chunkCount: number;
      };
    }
  | {
      readonly schemaVersion: 1;
      readonly state: 'failed';
      readonly runId: number;
      readonly scenario: CandidateRenderE2EScenario;
      readonly errors: readonly CandidateRenderErrorSummary[];
    };

export interface CandidateRenderSnapshot {
  readonly status: CandidateRenderStatus;
  readonly chunks: readonly string[];
}

export interface CandidateRenderCoordinatorDependencies {
  buildCorpus(
    scenario: CandidateRenderE2EScenario,
  ): Promise<CandidateRenderCorpus>;
  createRasterizer(): SceneRasterizerV1;
  produce(
    rasterizer: SceneRasterizerV1,
    request: CandidateRenderSetRequestV1,
    signal: AbortSignal,
  ): Promise<CandidateRenderSetResultV1>;
}

type Listener = () => void;

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) {
      deepFreeze(child);
    }
  }
  return value;
}

function boundedMessage(value: unknown): string {
  let message = 'Candidate render failed';
  try {
    if (value instanceof Error && typeof value.message === 'string') {
      message = value.message;
    } else if (typeof value === 'string') {
      message = value;
    }
  } catch {
    message = 'Candidate render failed';
  }
  const firstLine = message.split(/[\r\n]/u, 1)[0] ?? 'Candidate render failed';
  return firstLine.slice(
    0,
    CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxErrorMessageCodeUnits,
  );
}

function boundedString(value: string): string {
  return value.slice(
    0,
    CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxIdentityStringCodeUnits,
  );
}

function cloneFailure(
  failure: Readonly<Record<string, unknown> & { kind: string }>,
): Readonly<Record<string, unknown> & { kind: string }> {
  const clone = structuredClone(failure) as Record<string, unknown> & {
    kind: string;
  };
  for (const key of ['message', 'reason']) {
    if (typeof clone[key] === 'string') clone[key] = boundedMessage(clone[key]);
  }
  for (const key of ['resourceId', 'rootId']) {
    if (typeof clone[key] === 'string') clone[key] = boundedString(clone[key]);
  }
  if (Array.isArray(clone.stages)) {
    clone.stages = clone.stages
      .slice(0, CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxErrors)
      .map((stage) => boundedString(String(stage)));
  }
  return deepFreeze(clone);
}

function summarizeErrors(
  errors: readonly CandidateRenderSetErrorV1[],
): readonly CandidateRenderErrorSummary[] {
  const summaries: CandidateRenderErrorSummary[] = [];
  for (const error of errors) {
    if (summaries.length >= CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxErrors)
      break;
    switch (error.kind) {
      case 'rasterizer-failed':
        for (const failure of error.failures) {
          if (
            summaries.length >= CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxErrors
          )
            break;
          summaries.push({
            kind: 'candidate-failure',
            stage: error.stage,
            artifactId: boundedString(error.artifactId),
            failure: cloneFailure(
              failure as Readonly<Record<string, unknown> & { kind: string }>,
            ),
          });
        }
        break;
      case 'cancelled':
        summaries.push({
          kind: 'cancelled',
          message: boundedMessage(error.message),
        });
        break;
      case 'invalid-input':
        summaries.push({
          kind: 'invalid-input',
          field: boundedString(error.field),
          message: boundedMessage(error.message),
        });
        break;
      case 'snapshot-hash-mismatch':
        summaries.push({
          kind: 'snapshot-hash-mismatch',
          expected: error.expected,
          actual: error.actual,
        });
        break;
      case 'budget-exceeded':
        summaries.push({ ...error });
        break;
    }
  }
  return Object.freeze(
    summaries.length > 0
      ? summaries.map((summary) => deepFreeze(summary))
      : [
          Object.freeze({
            kind: 'bridge-failure' as const,
            message: 'Candidate renderer returned no failure evidence',
          }),
        ],
  );
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function splitPng(bytes: Uint8Array): readonly string[] {
  if (
    bytes.length < 1 ||
    bytes.length > CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxPngBytes
  ) {
    throw new Error(
      'Returned PNG byte length is outside the E2E transport limit',
    );
  }
  const chunks: string[] = [];
  for (
    let offset = 0;
    offset < bytes.length;
    offset += CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.chunkBytes
  ) {
    const chunk = bytes.subarray(
      offset,
      Math.min(
        offset + CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.chunkBytes,
        bytes.length,
      ),
    );
    const base64 = bytesToBase64(chunk);
    if (
      base64.length >
      CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxBase64ChunkCodeUnits
    ) {
      throw new Error('Returned PNG chunk exceeds the E2E base64 limit');
    }
    chunks.push(base64);
  }
  if (chunks.length > CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxChunks) {
    throw new Error('Returned PNG exceeds the E2E chunk-count limit');
  }
  return Object.freeze(chunks);
}

function requestFor(
  corpus: CandidateRenderCorpus,
): CandidateRenderSetRequestV1 {
  return {
    canonical: {
      materialization: corpus.materialization,
      selection: { rootIds: [corpus.rootId] },
      viewport: {
        scale: 1,
        width: 960,
        height: 640,
        contentsOnly: true,
        background: { kind: 'solid', rgba: 0xf8fafcff },
        maxOutputBytes: CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxPngBytes,
      },
    },
    variants: [],
    contextual: null,
    contactSheet: false,
    budget: {
      maxArtifacts: 1,
      maxOutputBytes: CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxPngBytes,
      maxWallTimeMs: 30_000,
    },
  };
}

function validateArtifact(
  result: Extract<CandidateRenderSetResultV1, { ok: true }>,
  corpus: CandidateRenderCorpus,
): Extract<CandidateRenderedArtifactV1, { artifactKind: 'root' }> {
  if (result.degradations.length !== 0) {
    throw new Error(
      'Candidate capability render returned an unexpected degradation',
    );
  }
  if (result.artifacts.length !== 1) {
    throw new Error(
      'Candidate capability render must return exactly one artifact',
    );
  }
  const artifact = result.artifacts[0]!;
  if (
    artifact.artifactKind !== 'root' ||
    artifact.rootId !== CANDIDATE_RENDER_CAPABILITY_ROOT_ID ||
    artifact.artifactId !== 'canonical-root:0000' ||
    artifact.rootIds.length !== 1 ||
    artifact.rootIds[0] !== CANDIDATE_RENDER_CAPABILITY_ROOT_ID ||
    artifact.sourceSnapshotHash !== corpus.materialization.snapshotHash ||
    artifact.width !== 960 ||
    artifact.height !== 640 ||
    artifact.degradations.length !== 0
  ) {
    throw new Error(
      'Candidate capability render returned inconsistent artifact evidence',
    );
  }
  return artifact;
}

export function serializeCandidateRenderStatus(
  status: CandidateRenderStatus,
): string {
  const serialized = JSON.stringify(status);
  if (
    serialized.length >
    CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxStatusJsonCodeUnits
  ) {
    throw new Error(
      'Candidate render status exceeds the E2E JSON transport limit',
    );
  }
  return serialized;
}

export class CandidateRenderCoordinator {
  private readonly listeners = new Set<Listener>();
  private readonly dependencies: CandidateRenderCoordinatorDependencies;
  private nextRunId = 0;
  private active: Promise<CandidateRenderSnapshot> | null = null;
  private snapshot: CandidateRenderSnapshot = deepFreeze({
    status: { schemaVersion: 1, state: 'idle', runId: 0 },
    chunks: [],
  });

  constructor(dependencies: CandidateRenderCoordinatorDependencies) {
    this.dependencies = dependencies;
  }

  getSnapshot = (): CandidateRenderSnapshot => this.snapshot;

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  request(
    scenario: CandidateRenderE2EScenario,
  ): Promise<CandidateRenderSnapshot> {
    if (this.active) return this.active;
    if (this.nextRunId >= Number.MAX_SAFE_INTEGER) {
      throw new Error('Candidate render run id space is exhausted');
    }
    const runId = ++this.nextRunId;
    this.publish({
      status: { schemaVersion: 1, state: 'rendering', runId, scenario },
      chunks: [],
    });
    const operation = this.execute(runId, scenario);
    this.active = operation;
    void operation.finally(() => {
      if (this.active === operation) this.active = null;
    });
    return operation;
  }

  private async execute(
    runId: number,
    scenario: CandidateRenderE2EScenario,
  ): Promise<CandidateRenderSnapshot> {
    try {
      const corpus = await this.dependencies.buildCorpus(scenario);
      const rasterizer = this.dependencies.createRasterizer();
      const request = requestFor(corpus);
      const signal = new AbortController().signal;
      const result = await this.dependencies.produce(
        rasterizer,
        request,
        signal,
      );
      if (!result.ok) {
        if (result.degradations.length !== 0) {
          return this.fail(runId, scenario, [
            {
              kind: 'bridge-failure',
              message: 'Candidate renderer returned an unexpected degradation',
            },
          ]);
        }
        return this.fail(runId, scenario, summarizeErrors(result.errors));
      }
      if (scenario !== 'capability-corpus') {
        return this.fail(runId, scenario, [
          {
            kind: 'bridge-failure',
            message: 'Missing-font readiness unexpectedly returned PNG bytes',
          },
        ]);
      }
      const artifact = validateArtifact(result, corpus);
      const chunks = splitPng(artifact.pngBytes);
      const status: CandidateRenderStatus = deepFreeze({
        schemaVersion: 1,
        state: 'succeeded',
        runId,
        scenario,
        artifact: {
          artifactKind: 'root',
          artifactId: artifact.artifactId,
          rootId: artifact.rootId,
          sourceSnapshotHash: artifact.sourceSnapshotHash,
          rootIds: [...artifact.rootIds],
          sha256: artifact.sha256,
          width: artifact.width,
          height: artifact.height,
          renderer: { ...artifact.renderer },
          byteLength: artifact.pngBytes.length,
          chunkCount: chunks.length,
        },
      });
      serializeCandidateRenderStatus(status);
      return this.publishIfCurrent(runId, { status, chunks });
    } catch (error: unknown) {
      return this.fail(runId, scenario, [
        { kind: 'bridge-failure', message: boundedMessage(error) },
      ]);
    }
  }

  private fail(
    runId: number,
    scenario: CandidateRenderE2EScenario,
    errors: readonly CandidateRenderErrorSummary[],
  ): CandidateRenderSnapshot {
    const status: CandidateRenderStatus = deepFreeze({
      schemaVersion: 1,
      state: 'failed',
      runId,
      scenario,
      errors: errors.slice(0, CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxErrors),
    });
    serializeCandidateRenderStatus(status);
    return this.publishIfCurrent(runId, { status, chunks: [] });
  }

  private publishIfCurrent(
    runId: number,
    snapshot: CandidateRenderSnapshot,
  ): CandidateRenderSnapshot {
    if (runId !== this.nextRunId) return this.snapshot;
    return this.publish(snapshot);
  }

  private publish(snapshot: CandidateRenderSnapshot): CandidateRenderSnapshot {
    this.snapshot = deepFreeze({
      status: snapshot.status,
      chunks: [...snapshot.chunks],
    });
    for (const listener of this.listeners) listener();
    return this.snapshot;
  }
}

export const candidateRenderCoordinator = new CandidateRenderCoordinator({
  buildCorpus: buildCandidateRenderCorpus,
  createRasterizer: () =>
    createSceneRasterizer(getClientHost().detachedRenderer),
  produce: (rasterizer, request, signal) =>
    produceCandidateRenderSet(rasterizer, request, signal),
});
