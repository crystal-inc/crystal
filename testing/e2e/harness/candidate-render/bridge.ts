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

export type CandidateRenderE2EScenario =
  | 'capability-corpus'
  | 'missing-font-readiness';

export interface CandidateRendererIdentity {
  readonly rendererId: string;
  readonly buildId: string;
  readonly backend: string;
  readonly colorProfile: string;
}

export interface CandidateRenderArtifactManifest {
  readonly artifactKind: 'root';
  readonly artifactId: string;
  readonly rootId: string;
  readonly sourceSnapshotHash: string;
  readonly rootIds: readonly string[];
  readonly sha256: string;
  readonly width: number;
  readonly height: number;
  readonly renderer: CandidateRendererIdentity;
  readonly byteLength: number;
  readonly chunkCount: number;
}

type CandidateFailure = Readonly<Record<string, unknown> & { kind: string }>;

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
      readonly failure: CandidateFailure;
    };

export type CandidateRenderStatus =
  | {
      readonly schemaVersion: 1;
      readonly state: 'idle';
      readonly runId: 0;
    }
  | {
      readonly schemaVersion: 1;
      readonly state: 'rendering';
      readonly runId: number;
      readonly scenario: CandidateRenderE2EScenario;
    }
  | CandidateRenderSucceededStatus
  | {
      readonly schemaVersion: 1;
      readonly state: 'failed';
      readonly runId: number;
      readonly scenario: CandidateRenderE2EScenario;
      readonly errors: readonly CandidateRenderErrorSummary[];
    };

export interface CandidateRenderSucceededStatus {
  readonly schemaVersion: 1;
  readonly state: 'succeeded';
  readonly runId: number;
  readonly scenario: 'capability-corpus';
  readonly artifact: CandidateRenderArtifactManifest;
}

const HASH = /^sha256:[a-f0-9]{64}$/;
const BASE64 =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const SCENARIOS = new Set<CandidateRenderE2EScenario>([
  'capability-corpus',
  'missing-font-readiness',
]);

function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} must be an object`);
  }
  return value as Record<string, unknown>;
}

function exactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
  label: string,
): void {
  const allowed = new Set(expected);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) throw new Error(`${label} has unknown field ${key}`);
  }
  for (const key of expected) {
    if (!(key in value)) throw new Error(`${label}.${key} is required`);
  }
}

function string(
  value: unknown,
  label: string,
  maximum = CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxIdentityStringCodeUnits,
): string {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > maximum
  ) {
    throw new Error(
      `${label} must be a non-empty string of at most ${maximum} code units`,
    );
  }
  return value;
}

function integer(
  value: unknown,
  label: string,
  minimum: number,
  maximum = Number.MAX_SAFE_INTEGER,
): number {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < minimum ||
    value > maximum
  ) {
    throw new Error(
      `${label} must be a safe integer in ${minimum}..${maximum}`,
    );
  }
  return value;
}

function finiteNumber(value: unknown, label: string, minimum = 0): number {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < minimum ||
    value > Number.MAX_SAFE_INTEGER
  ) {
    throw new Error(
      `${label} must be a finite number in ${minimum}..${Number.MAX_SAFE_INTEGER}`,
    );
  }
  return value;
}

function hash(value: unknown, label: string): string {
  const result = string(value, label);
  if (!HASH.test(result))
    throw new Error(`${label} must be a lowercase prefixed SHA-256`);
  return result;
}

function scenario(value: unknown): CandidateRenderE2EScenario {
  if (
    typeof value !== 'string' ||
    !SCENARIOS.has(value as CandidateRenderE2EScenario)
  ) {
    throw new Error('Candidate render status scenario is invalid');
  }
  return value as CandidateRenderE2EScenario;
}

function enumeration<T extends string>(
  value: unknown,
  allowed: readonly T[],
  label: string,
): T {
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    throw new Error(`${label} is invalid`);
  }
  return value as T;
}

function parseRenderer(value: unknown): CandidateRendererIdentity {
  const source = record(value, 'Candidate render artifact renderer');
  exactKeys(
    source,
    ['rendererId', 'buildId', 'backend', 'colorProfile'],
    'Candidate render artifact renderer',
  );
  return Object.freeze({
    rendererId: string(source.rendererId, 'renderer.rendererId'),
    buildId: hash(source.buildId, 'renderer.buildId'),
    backend: string(source.backend, 'renderer.backend'),
    colorProfile: string(source.colorProfile, 'renderer.colorProfile'),
  });
}

function parseArtifact(value: unknown): CandidateRenderArtifactManifest {
  const source = record(value, 'Candidate render artifact');
  exactKeys(
    source,
    [
      'artifactKind',
      'artifactId',
      'rootId',
      'sourceSnapshotHash',
      'rootIds',
      'sha256',
      'width',
      'height',
      'renderer',
      'byteLength',
      'chunkCount',
    ],
    'Candidate render artifact',
  );
  if (source.artifactKind !== 'root') {
    throw new Error('Candidate render artifactKind must be root');
  }
  if (!Array.isArray(source.rootIds)) {
    throw new Error('Candidate render artifact rootIds must be an array');
  }
  if (
    source.rootIds.length === 0 ||
    source.rootIds.length > CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxRootIds
  ) {
    throw new Error('Candidate render artifact rootIds count is invalid');
  }
  const rootIds = source.rootIds.map((id, index) =>
    string(
      id,
      `artifact.rootIds[${index}]`,
      CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxRootIdCodeUnits,
    ),
  );
  if (new Set(rootIds).size !== rootIds.length) {
    throw new Error('Candidate render artifact rootIds must be unique');
  }
  const rootId = string(
    source.rootId,
    'artifact.rootId',
    CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxRootIdCodeUnits,
  );
  if (rootIds.length !== 1 || rootIds[0] !== rootId) {
    throw new Error(
      'Candidate render artifact rootId must equal its sole rootIds entry',
    );
  }
  if (source.artifactId !== 'canonical-root:0000') {
    throw new Error('Candidate render artifactId must be canonical-root:0000');
  }
  const byteLength = integer(
    source.byteLength,
    'artifact.byteLength',
    1,
    CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxPngBytes,
  );
  const chunkCount = integer(
    source.chunkCount,
    'artifact.chunkCount',
    1,
    CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxChunks,
  );
  const expectedChunks = Math.ceil(
    byteLength / CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.chunkBytes,
  );
  if (chunkCount !== expectedChunks) {
    throw new Error(
      `Candidate render artifact chunkCount ${chunkCount} is inconsistent with byteLength ${byteLength}`,
    );
  }
  return Object.freeze({
    artifactKind: 'root',
    artifactId: 'canonical-root:0000',
    rootId,
    sourceSnapshotHash: hash(
      source.sourceSnapshotHash,
      'artifact.sourceSnapshotHash',
    ),
    rootIds: Object.freeze(rootIds),
    sha256: hash(source.sha256, 'artifact.sha256'),
    width: integer(source.width, 'artifact.width', 1),
    height: integer(source.height, 'artifact.height', 1),
    renderer: parseRenderer(source.renderer),
    byteLength,
    chunkCount,
  });
}

function parseCandidateFailure(value: unknown): CandidateFailure {
  const source = record(value, 'Candidate render candidate failure');
  const kind = string(source.kind, 'candidate failure kind');
  switch (kind) {
    case 'layout-unsettled': {
      exactKeys(
        source,
        ['kind', 'passes', 'stages'],
        'Candidate render candidate failure',
      );
      if (
        !Array.isArray(source.stages) ||
        source.stages.length > CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxErrors
      ) {
        throw new Error(
          'Candidate render layout-unsettled stages must be a bounded array',
        );
      }
      return deepFreeze({
        kind,
        passes: integer(source.passes, 'candidate failure passes', 0),
        stages: source.stages.map((stage, index) =>
          string(stage, `candidate failure stages[${index}]`),
        ),
      });
    }
    case 'missing-font':
      exactKeys(
        source,
        ['kind', 'resourceId'],
        'Candidate render candidate failure',
      );
      return Object.freeze({
        kind,
        resourceId: string(source.resourceId, 'candidate failure resourceId'),
      });
    case 'unsupported-font':
      exactKeys(
        source,
        ['kind', 'resourceId', 'reason'],
        'Candidate render candidate failure',
      );
      return Object.freeze({
        kind,
        resourceId: string(source.resourceId, 'candidate failure resourceId'),
        reason: string(
          source.reason,
          'candidate failure reason',
          CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxErrorMessageCodeUnits,
        ),
      });
    case 'invalid-resource-acknowledgement':
      exactKeys(
        source,
        ['kind', 'issue', 'resourceKind', 'resourceId'],
        'Candidate render candidate failure',
      );
      return Object.freeze({
        kind,
        issue: enumeration(
          source.issue,
          [
            'missing',
            'extra',
            'duplicate',
            'identity-mismatch',
            'decoded-dimensions-mismatch',
          ],
          'candidate failure issue',
        ),
        resourceKind: enumeration(
          source.resourceKind,
          ['font', 'image'],
          'candidate failure resourceKind',
        ),
        resourceId: string(source.resourceId, 'candidate failure resourceId'),
      });
    case 'render-incomplete':
      exactKeys(
        source,
        ['kind', 'frames', 'elapsedMs'],
        'Candidate render candidate failure',
      );
      return Object.freeze({
        kind,
        frames: integer(source.frames, 'candidate failure frames', 0),
        elapsedMs: finiteNumber(
          source.elapsedMs,
          'candidate failure elapsedMs',
        ),
      });
    case 'resource-limit':
      exactKeys(
        source,
        ['kind', 'limit', 'actual', 'maximum'],
        'Candidate render candidate failure',
      );
      return Object.freeze({
        kind,
        limit: enumeration(
          source.limit,
          [
            'root-count',
            'node-count',
            'resource-count',
            'input-resource-bytes',
            'scale',
            'dimension',
            'pixel-count',
            'output-bytes',
            'wall-time',
          ],
          'candidate failure resource limit',
        ),
        actual: finiteNumber(source.actual, 'candidate failure actual'),
        maximum: finiteNumber(source.maximum, 'candidate failure maximum'),
      });
    case 'operation-failed': {
      exactKeys(
        source,
        ['kind', 'operation', 'code', 'rootId', 'message'],
        'Candidate render candidate failure',
      );
      const rootId =
        source.rootId === null
          ? null
          : string(source.rootId, 'candidate failure rootId');
      return Object.freeze({
        kind,
        operation: enumeration(
          source.operation,
          [
            'create-session',
            'register-resources',
            'apply-snapshot',
            'settle-render',
            'export-root',
            'encode-png',
            'dispose-session',
          ],
          'candidate failure operation',
        ),
        code: enumeration(
          source.code,
          [
            'host-unavailable',
            'host-rejected',
            'export-failed',
            'png-encode-failed',
            'deadline-exceeded',
            'internal-error',
          ],
          'candidate failure code',
        ),
        rootId,
        message: string(
          source.message,
          'candidate failure message',
          CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxErrorMessageCodeUnits,
        ),
      });
    }
    default:
      throw new Error(
        `Candidate render candidate failure kind ${kind} is invalid`,
      );
  }
}

function parseError(value: unknown): CandidateRenderErrorSummary {
  const source = record(value, 'Candidate render error');
  switch (source.kind) {
    case 'bridge-failure':
    case 'cancelled':
      exactKeys(source, ['kind', 'message'], 'Candidate render error');
      return Object.freeze({
        kind: source.kind,
        message: string(
          source.message,
          'Candidate render error message',
          CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxErrorMessageCodeUnits,
        ),
      });
    case 'invalid-input':
      exactKeys(source, ['kind', 'field', 'message'], 'Candidate render error');
      return Object.freeze({
        kind: 'invalid-input',
        field: string(source.field, 'Candidate render invalid field'),
        message: string(
          source.message,
          'Candidate render error message',
          CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxErrorMessageCodeUnits,
        ),
      });
    case 'snapshot-hash-mismatch':
      exactKeys(
        source,
        ['kind', 'expected', 'actual'],
        'Candidate render error',
      );
      return Object.freeze({
        kind: 'snapshot-hash-mismatch',
        expected: hash(source.expected, 'Candidate render expected hash'),
        actual: hash(source.actual, 'Candidate render actual hash'),
      });
    case 'budget-exceeded':
      exactKeys(
        source,
        ['kind', 'limit', 'actual', 'maximum'],
        'Candidate render error',
      );
      return Object.freeze({
        kind: 'budget-exceeded',
        limit: enumeration(
          source.limit,
          ['artifact-count', 'output-bytes', 'wall-time'],
          'Candidate render budget limit',
        ),
        actual: integer(source.actual, 'Candidate render budget actual', 0),
        maximum: integer(source.maximum, 'Candidate render budget maximum', 0),
      });
    case 'candidate-failure':
      exactKeys(
        source,
        ['kind', 'stage', 'artifactId', 'failure'],
        'Candidate render error',
      );
      return Object.freeze({
        kind: 'candidate-failure',
        stage: enumeration(
          source.stage,
          [
            'canonical-root',
            'contact-sheet',
            'responsive-variant',
            'contextual',
          ],
          'Candidate render candidate stage',
        ),
        artifactId: string(source.artifactId, 'Candidate render artifactId'),
        failure: parseCandidateFailure(source.failure),
      });
    default:
      throw new Error('Candidate render error kind is invalid');
  }
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) {
      deepFreeze(child);
    }
  }
  return value;
}

export function parseCandidateRenderStatus(
  serialized: string,
): CandidateRenderStatus {
  if (
    serialized.length >
    CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxStatusJsonCodeUnits
  ) {
    throw new Error('Candidate render status JSON exceeds 32768 code units');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(serialized);
  } catch (error: unknown) {
    throw new Error('Candidate render status is not valid JSON', {
      cause: error,
    });
  }
  const source = record(parsed, 'Candidate render status');
  if (source.schemaVersion !== 1) {
    throw new Error('Candidate render status schemaVersion must be 1');
  }
  switch (source.state) {
    case 'idle':
      exactKeys(
        source,
        ['schemaVersion', 'state', 'runId'],
        'Candidate render status',
      );
      if (source.runId !== 0)
        throw new Error('Candidate render idle runId must be 0');
      return Object.freeze({ schemaVersion: 1, state: 'idle', runId: 0 });
    case 'rendering': {
      exactKeys(
        source,
        ['schemaVersion', 'state', 'runId', 'scenario'],
        'Candidate render status',
      );
      return Object.freeze({
        schemaVersion: 1,
        state: 'rendering',
        runId: integer(source.runId, 'Candidate render status runId', 1),
        scenario: scenario(source.scenario),
      });
    }
    case 'succeeded': {
      exactKeys(
        source,
        ['schemaVersion', 'state', 'runId', 'scenario', 'artifact'],
        'Candidate render status',
      );
      if (source.scenario !== 'capability-corpus') {
        throw new Error('Only capability-corpus may have a succeeded status');
      }
      return Object.freeze({
        schemaVersion: 1,
        state: 'succeeded',
        runId: integer(source.runId, 'Candidate render status runId', 1),
        scenario: 'capability-corpus',
        artifact: parseArtifact(source.artifact),
      });
    }
    case 'failed': {
      exactKeys(
        source,
        ['schemaVersion', 'state', 'runId', 'scenario', 'errors'],
        'Candidate render status',
      );
      if (!Array.isArray(source.errors)) {
        throw new Error('Candidate render status errors must be an array');
      }
      if (
        source.errors.length === 0 ||
        source.errors.length > CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxErrors
      ) {
        throw new Error('Candidate render status errors count is invalid');
      }
      return Object.freeze({
        schemaVersion: 1,
        state: 'failed',
        runId: integer(source.runId, 'Candidate render status runId', 0),
        scenario: scenario(source.scenario),
        errors: Object.freeze(source.errors.map(parseError)),
      });
    }
    default:
      throw new Error('Candidate render status state is invalid');
  }
}

function decodeChunk(chunk: string, index: number, final: boolean): Buffer {
  if (
    chunk.length > CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxBase64ChunkCodeUnits
  ) {
    if (
      chunk.length <=
        CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxBase64ChunkCodeUnits + 4 &&
      chunk.length % 4 === 0 &&
      BASE64.test(chunk)
    ) {
      const padding = chunk.endsWith('==') ? 2 : chunk.endsWith('=') ? 1 : 0;
      const decodedLength = (chunk.length / 4) * 3 - padding;
      if (decodedLength > CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.chunkBytes) {
        throw new Error(
          `Candidate render chunk ${index} decodes above 12288 bytes`,
        );
      }
    }
    throw new Error(`Candidate render chunk ${index} exceeds 16384 code units`);
  }
  if (chunk.length % 4 !== 0) {
    throw new Error(
      `Candidate render chunk ${index} length must be divisible by four`,
    );
  }
  if (!BASE64.test(chunk)) {
    throw new Error(
      `Candidate render chunk ${index} is not canonical RFC 4648 base64`,
    );
  }
  const decoded = Buffer.from(chunk, 'base64');
  if (decoded.length > CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.chunkBytes) {
    throw new Error(
      `Candidate render chunk ${index} decodes above 12288 bytes`,
    );
  }
  if (decoded.toString('base64') !== chunk) {
    throw new Error(
      `Candidate render chunk ${index} fails canonical base64 re-encoding`,
    );
  }
  if (
    !final &&
    decoded.length !== CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.chunkBytes
  ) {
    throw new Error(
      `Candidate render non-final chunk ${index} must decode to 12288 bytes`,
    );
  }
  if (
    final &&
    (decoded.length < 1 ||
      decoded.length > CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.chunkBytes)
  ) {
    throw new Error(
      'Candidate render final chunk must decode to 1..12288 bytes',
    );
  }
  return decoded;
}

export function reassembleCandidateRenderPng(
  status: CandidateRenderSucceededStatus,
  chunks: readonly string[],
): Buffer {
  if (chunks.length !== status.artifact.chunkCount) {
    throw new Error(
      `Candidate render manifest declares ${status.artifact.chunkCount} chunks but received ${chunks.length}`,
    );
  }
  const decoded = chunks.map((chunk, index) => {
    if (typeof chunk !== 'string')
      throw new Error(`Candidate render chunk ${index} must be a string`);
    return decodeChunk(chunk, index, index === chunks.length - 1);
  });
  const total = decoded.reduce((sum, chunk) => sum + chunk.length, 0);
  if (total !== status.artifact.byteLength) {
    throw new Error(
      `Candidate render decoded byte length ${total} does not match manifest ${status.artifact.byteLength}`,
    );
  }
  return Buffer.concat(decoded, total);
}
