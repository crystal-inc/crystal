import { createHash, randomUUID } from 'node:crypto';
import * as nodeFs from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';

import type { ExecutionContext } from '../../../config/executionProfile.ts';
import { executionArtifactRoot } from '../../../config/executionProfile.ts';
import { isVisualBaselineUpdate } from '../../../config/visualBaseline.ts';
import { recordArtifactError } from '../../../reporting/failureArtifacts/state.ts';
import type { E2ETarget } from '../../core/runtime/target.ts';
import type { CandidateRenderPngResult } from '../../candidate-render/candidateRender.ts';
import {
  CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS,
  type CandidateRenderArtifactManifest,
  type CandidateRendererIdentity,
} from '../../candidate-render/bridge.ts';
import { visualBaselineDirectory } from './baselinePaths.ts';
import { assertVisualTag, E2E_ROOT } from './visualArtifacts.ts';
import {
  assertPngMismatchWithinTolerance,
  comparePngs,
  RETURNED_RENDER_PNG_LIMITS,
  validateSupportedPng,
} from './pngComparison.ts';

const HASH = /^sha256:[a-f0-9]{64}$/;
const RENDERER_KEY = /^renderer-[a-f0-9]{64}$/;
const MAX_RETURNED_PNG_METADATA_BYTES = 32 * 1024;
const METADATA_KEYS = Object.freeze([
  'schemaVersion',
  'targetId',
  'executionProfileKey',
  'visualBaselineKey',
  'renderer',
  'artifact',
]);
const RENDERER_KEYS = [
  'rendererId',
  'buildId',
  'backend',
  'colorProfile',
] as const;
const ARTIFACT_KEYS = Object.freeze([
  'sourceSnapshotHash',
  'rootIds',
  'width',
  'height',
  'sha256',
]);

interface FileStat {
  readonly size: number;
  isFile(): boolean;
  isDirectory(): boolean;
  isSymbolicLink(): boolean;
}

interface WritableFile {
  writeFile(data: Uint8Array | string): Promise<void>;
  sync(): Promise<void>;
  close(): Promise<void>;
}

export interface ReturnedPngFileSystem {
  readFile(path: string): Promise<Buffer>;
  writeFile(path: string, data: Uint8Array | string): Promise<void>;
  mkdir(path: string): Promise<void>;
  readdir(path: string): Promise<string[]>;
  lstat(path: string): Promise<FileStat>;
  realpath(path: string): Promise<string>;
  open(path: string, flags: 'wx', mode: number): Promise<WritableFile>;
  rename(from: string, to: string): Promise<void>;
  unlink(path: string): Promise<void>;
}

export const nodeReturnedPngFileSystem = Object.freeze({
  readFile: (path) => nodeFs.readFile(path),
  writeFile: (path, data) => nodeFs.writeFile(path, data),
  mkdir: (path) => nodeFs.mkdir(path),
  readdir: (path) => nodeFs.readdir(path),
  lstat: (path) => nodeFs.lstat(path),
  realpath: (path) => nodeFs.realpath(path),
  open: (path, flags, mode) => nodeFs.open(path, flags, mode),
  rename: (from, to) => nodeFs.rename(from, to),
  unlink: (path) => nodeFs.unlink(path),
} satisfies ReturnedPngFileSystem);

export interface ReturnedPngBaselinePaths {
  readonly png: string;
  readonly metadata: string;
}

interface ReturnedPngBaselineMetadataV1 {
  readonly schemaVersion: 1;
  readonly targetId: string;
  readonly executionProfileKey: string;
  readonly visualBaselineKey: string;
  readonly renderer: CandidateRendererIdentity;
  readonly artifact: {
    readonly sourceSnapshotHash: string;
    readonly rootIds: readonly string[];
    readonly width: number;
    readonly height: number;
    readonly sha256: string;
  };
}

interface OwnedReturnedPng {
  readonly pngBytes: Buffer;
  readonly artifact: CandidateRenderArtifactManifest;
}

interface MatcherOptions {
  readonly e2eRoot?: string;
  readonly fileSystem?: ReturnedPngFileSystem;
  readonly isUpdate?: () => boolean;
}

function byteLengthDelimited(value: string): string {
  return `${Buffer.byteLength(value, 'utf8')}:${value}`;
}

export function rendererBaselineKey(
  renderer: CandidateRendererIdentity,
): string {
  const canonical = RENDERER_KEYS.map(
    (field) =>
      `${byteLengthDelimited(field)}${byteLengthDelimited(renderer[field])}`,
  ).join('');
  return `renderer-${createHash('sha256').update(canonical).digest('hex')}`;
}

export function returnedPngBaselinePaths(
  renderer: CandidateRendererIdentity,
  target: Readonly<E2ETarget>,
  execution: ExecutionContext,
  tag: string,
  specFile: string,
): ReturnedPngBaselinePaths {
  assertVisualTag(tag);
  if (execution.profile.targetId !== target.id) {
    throw new Error(
      'Returned PNG execution profile does not belong to its target',
    );
  }
  const key = rendererBaselineKey(renderer);
  if (!RENDERER_KEY.test(key)) {
    throw new Error('Returned PNG renderer baseline key is unsafe');
  }
  const directory = resolve(visualBaselineDirectory(specFile, execution), key);
  return Object.freeze({
    png: resolve(directory, `${tag}.png`),
    metadata: resolve(directory, `${tag}.baseline.json`),
  });
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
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
    if (!(key in value)) throw new Error(`${label} is missing field ${key}`);
  }
}

function boundedString(value: unknown, label: string): string {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length >
      CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxIdentityStringCodeUnits
  ) {
    throw new Error(`${label} must be a non-empty bounded string`);
  }
  return value;
}

function prefixedHash(value: unknown, label: string): string {
  const hash = boundedString(value, label);
  if (!HASH.test(hash)) {
    throw new Error(`${label} must be a lowercase prefixed SHA-256 digest`);
  }
  return hash;
}

function positiveSafeInteger(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${label} must be a positive safe integer`);
  }
  return value;
}

function parseRenderer(
  value: unknown,
  label: string,
): CandidateRendererIdentity {
  const source = record(value, label);
  exactKeys(source, RENDERER_KEYS, label);
  return Object.freeze({
    rendererId: boundedString(source.rendererId, `${label}.rendererId`),
    buildId: prefixedHash(source.buildId, `${label}.buildId`),
    backend: boundedString(source.backend, `${label}.backend`),
    colorProfile: boundedString(source.colorProfile, `${label}.colorProfile`),
  });
}

function parseRootIds(value: unknown, label: string): readonly string[] {
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.length > CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxRootIds
  ) {
    throw new Error(`${label} must be a non-empty bounded array`);
  }
  const rootIds = value.map((entry, index) =>
    boundedString(entry, `${label}[${index}]`),
  );
  if (new Set(rootIds).size !== rootIds.length) {
    throw new Error(`${label} must contain unique values`);
  }
  return Object.freeze(rootIds);
}

function ownReturnedPng(result: CandidateRenderPngResult): OwnedReturnedPng {
  if (
    result.pngBytes.length > CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxPngBytes
  ) {
    throw new Error(
      `Returned PNG exceeds ${CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxPngBytes} encoded bytes`,
    );
  }
  const bytes = Buffer.from(result.pngBytes);
  const source = record(result.status.artifact, 'Returned PNG artifact');
  const renderer = parseRenderer(source.renderer, 'Returned PNG renderer');
  const rootIds = parseRootIds(source.rootIds, 'Returned PNG artifact rootIds');
  const rootId = boundedString(source.rootId, 'Returned PNG artifact rootId');
  if (rootIds.length !== 1 || rootIds[0] !== rootId) {
    throw new Error(
      'Returned PNG artifact rootId must equal its sole rootIds entry',
    );
  }
  if (source.artifactKind !== 'root') {
    throw new Error('Returned PNG artifactKind must be root');
  }
  if (source.artifactId !== 'canonical-root:0000') {
    throw new Error('Returned PNG artifactId must be canonical-root:0000');
  }
  const sourceSnapshotHash = prefixedHash(
    source.sourceSnapshotHash,
    'Returned PNG artifact sourceSnapshotHash',
  );
  const manifestDigest = prefixedHash(
    source.sha256,
    'Returned PNG artifact digest',
  );
  const width = positiveSafeInteger(
    source.width,
    'Returned PNG artifact width',
  );
  const height = positiveSafeInteger(
    source.height,
    'Returned PNG artifact height',
  );
  const decoded = validateSupportedPng(
    bytes,
    'Returned PNG',
    RETURNED_RENDER_PNG_LIMITS,
  );
  if (decoded.width !== width || decoded.height !== height) {
    throw new Error(
      `Returned PNG dimensions ${decoded.width}x${decoded.height} do not match artifact dimensions ${width}x${height}`,
    );
  }
  const digest = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
  if (digest !== manifestDigest) {
    throw new Error('Returned PNG digest does not match its artifact manifest');
  }
  const byteLength = positiveSafeInteger(
    source.byteLength,
    'Returned PNG artifact byteLength',
  );
  if (byteLength !== bytes.length) {
    throw new Error('Returned PNG byteLength does not match its bytes');
  }
  const chunkCount = positiveSafeInteger(
    source.chunkCount,
    'Returned PNG artifact chunkCount',
  );

  return Object.freeze({
    pngBytes: bytes,
    artifact: Object.freeze({
      artifactKind: 'root',
      artifactId: 'canonical-root:0000',
      rootId,
      sourceSnapshotHash,
      rootIds,
      sha256: digest,
      width,
      height,
      renderer,
      byteLength,
      chunkCount,
    }),
  });
}

function metadataFor(
  live: OwnedReturnedPng,
  target: Readonly<E2ETarget>,
  execution: ExecutionContext,
  pngDigest: string = live.artifact.sha256,
): ReturnedPngBaselineMetadataV1 {
  const visualBaselineKey = execution.profile.visualBaselineKey;
  if (visualBaselineKey === null) {
    throw new Error(
      `Execution profile ${JSON.stringify(execution.profile.automationProfileId)} has no visual baseline identity`,
    );
  }
  return Object.freeze({
    schemaVersion: 1,
    targetId: target.id,
    executionProfileKey: execution.profile.key,
    visualBaselineKey,
    renderer: live.artifact.renderer,
    artifact: Object.freeze({
      sourceSnapshotHash: live.artifact.sourceSnapshotHash,
      rootIds: live.artifact.rootIds,
      width: live.artifact.width,
      height: live.artifact.height,
      sha256: pngDigest,
    }),
  });
}

function parseMetadata(bytes: Buffer): ReturnedPngBaselineMetadataV1 {
  if (bytes.length > MAX_RETURNED_PNG_METADATA_BYTES) {
    throw new Error(
      `Returned-PNG baseline metadata exceeds ${MAX_RETURNED_PNG_METADATA_BYTES} bytes`,
    );
  }
  const serialized = bytes.toString('utf8');
  if (serialized.length > MAX_RETURNED_PNG_METADATA_BYTES) {
    throw new Error(
      `Returned-PNG baseline metadata exceeds ${MAX_RETURNED_PNG_METADATA_BYTES} code units`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(serialized);
  } catch (error: unknown) {
    throw new Error('Returned-PNG baseline metadata is not valid JSON', {
      cause: error,
    });
  }
  const source = record(parsed, 'Returned-PNG baseline metadata');
  exactKeys(source, METADATA_KEYS, 'Returned-PNG baseline metadata');
  if (source.schemaVersion !== 1) {
    throw new Error('Returned-PNG baseline metadata schemaVersion must be 1');
  }
  const renderer = parseRenderer(
    source.renderer,
    'Returned-PNG baseline metadata renderer',
  );
  const artifactSource = record(
    source.artifact,
    'Returned-PNG baseline metadata artifact',
  );
  exactKeys(
    artifactSource,
    ARTIFACT_KEYS,
    'Returned-PNG baseline metadata artifact',
  );
  return Object.freeze({
    schemaVersion: 1,
    targetId: boundedString(source.targetId, 'metadata.targetId'),
    executionProfileKey: boundedString(
      source.executionProfileKey,
      'metadata.executionProfileKey',
    ),
    visualBaselineKey: boundedString(
      source.visualBaselineKey,
      'metadata.visualBaselineKey',
    ),
    renderer,
    artifact: Object.freeze({
      sourceSnapshotHash: prefixedHash(
        artifactSource.sourceSnapshotHash,
        'metadata.artifact.sourceSnapshotHash',
      ),
      rootIds: parseRootIds(
        artifactSource.rootIds,
        'metadata.artifact.rootIds',
      ),
      width: positiveSafeInteger(
        artifactSource.width,
        'metadata.artifact.width',
      ),
      height: positiveSafeInteger(
        artifactSource.height,
        'metadata.artifact.height',
      ),
      sha256: prefixedHash(artifactSource.sha256, 'metadata.artifact.sha256'),
    }),
  });
}

function semanticJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function assertSameJson(
  actual: unknown,
  expected: unknown,
  label: string,
): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${label} does not match the live returned-PNG identity`);
  }
}

function validateBaselinePair(
  png: Buffer,
  metadataBytes: Buffer,
  target: Readonly<E2ETarget>,
  execution: ExecutionContext,
  renderer: CandidateRendererIdentity,
): ReturnedPngBaselineMetadataV1 {
  const metadata = parseMetadata(metadataBytes);
  const decoded = validateSupportedPng(
    png,
    'Returned-PNG baseline',
    RETURNED_RENDER_PNG_LIMITS,
  );
  const digest = `sha256:${createHash('sha256').update(png).digest('hex')}`;
  if (digest !== metadata.artifact.sha256) {
    throw new Error('Returned-PNG baseline PNG digest disagrees with metadata');
  }
  if (
    decoded.width !== metadata.artifact.width ||
    decoded.height !== metadata.artifact.height
  ) {
    throw new Error(
      'Returned-PNG baseline PNG dimensions disagree with metadata',
    );
  }
  assertSameJson(metadata.targetId, target.id, 'Returned-PNG baseline target');
  assertSameJson(
    metadata.executionProfileKey,
    execution.profile.key,
    'Returned-PNG baseline execution profile',
  );
  assertSameJson(
    metadata.visualBaselineKey,
    execution.profile.visualBaselineKey,
    'Returned-PNG baseline visual profile',
  );
  assertSameJson(
    metadata.renderer,
    renderer,
    'Returned-PNG baseline renderer identity',
  );
  return metadata;
}

function assertBaselineBindsLive(
  metadata: ReturnedPngBaselineMetadataV1,
  live: OwnedReturnedPng,
): void {
  assertSameJson(
    {
      sourceSnapshotHash: metadata.artifact.sourceSnapshotHash,
      rootIds: metadata.artifact.rootIds,
      width: metadata.artifact.width,
      height: metadata.artifact.height,
    },
    {
      sourceSnapshotHash: live.artifact.sourceSnapshotHash,
      rootIds: live.artifact.rootIds,
      width: live.artifact.width,
      height: live.artifact.height,
    },
    'Returned-PNG baseline artifact identity',
  );
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

function isWithin(parent: string, candidate: string): boolean {
  const child = relative(parent, candidate);
  return (
    child === '' ||
    (!child.startsWith(`..${sep}`) && child !== '..' && !isAbsolute(child))
  );
}

async function existingStat(
  fileSystem: ReturnedPngFileSystem,
  path: string,
): Promise<FileStat | null> {
  try {
    return await fileSystem.lstat(path);
  } catch (error: unknown) {
    if (isMissing(error)) return null;
    throw error;
  }
}

async function rejectSymlinkComponents(
  fileSystem: ReturnedPngFileSystem,
  root: string,
  candidate: string,
): Promise<void> {
  if (!isWithin(root, candidate)) {
    throw new Error(`Returned-PNG path escapes trusted root ${root}`);
  }
  const remainder = relative(root, candidate);
  let current = root;
  for (const component of remainder.split(sep).filter(Boolean)) {
    current = resolve(current, component);
    const stat = await existingStat(fileSystem, current);
    if (stat === null) continue;
    if (stat.isSymbolicLink()) {
      throw new Error(
        `Returned-PNG path component is a symbolic link: ${current}`,
      );
    }
  }
}

async function trustedSpec(
  fileSystem: ReturnedPngFileSystem,
  e2eRoot: string,
  specFile: string,
): Promise<string> {
  const lexicalRoot = resolve(e2eRoot);
  const lexicalSpec = resolve(specFile);
  if (!isWithin(lexicalRoot, lexicalSpec)) {
    throw new Error(
      'Returned-PNG baseline owner must be beneath testing/e2e/specs/renderer',
    );
  }
  await rejectSymlinkComponents(fileSystem, lexicalRoot, lexicalSpec);
  const stat = await fileSystem.lstat(lexicalSpec);
  if (stat.isSymbolicLink()) {
    throw new Error('Returned-PNG baseline owner must not be a symbolic link');
  }
  if (!stat.isFile()) {
    throw new Error('Returned-PNG baseline owner must be a regular file');
  }
  const realSpec = await fileSystem.realpath(lexicalSpec);
  const root = await fileSystem.realpath(lexicalRoot);
  const rendererSpecs = resolve(root, 'specs', 'renderer');
  if (!isWithin(rendererSpecs, realSpec)) {
    throw new Error(
      'Returned-PNG baseline owner must be beneath testing/e2e/specs/renderer',
    );
  }
  if (!realSpec.endsWith('.e2e.ts')) {
    throw new Error(
      'Returned-PNG baseline owner must be a regular .e2e.ts file',
    );
  }
  return realSpec;
}

async function ensureDirectoryPath(
  fileSystem: ReturnedPngFileSystem,
  root: string,
  directory: string,
): Promise<void> {
  if (!isWithin(root, directory)) {
    throw new Error(
      'Returned-PNG baseline directory escapes its snapshot root',
    );
  }
  let current = root;
  for (const component of relative(root, directory)
    .split(sep)
    .filter(Boolean)) {
    current = resolve(current, component);
    const existing = await existingStat(fileSystem, current);
    if (existing !== null) {
      if (existing.isSymbolicLink() || !existing.isDirectory()) {
        throw new Error(
          `Returned-PNG directory component is unsafe: ${current}`,
        );
      }
      continue;
    }
    try {
      await fileSystem.mkdir(current);
    } catch (error: unknown) {
      const raced = await existingStat(fileSystem, current);
      if (raced === null || raced.isSymbolicLink() || !raced.isDirectory()) {
        throw error;
      }
    }
  }
}

interface PairState {
  readonly exists: boolean;
  readonly png?: Buffer;
  readonly metadata?: Buffer;
}

const TRANSACTION_PREFIX = '.returned-png-';

async function assertNoTransactionResidue(
  fileSystem: ReturnedPngFileSystem,
  directory: string,
): Promise<void> {
  let entries: string[];
  try {
    entries = await fileSystem.readdir(directory);
  } catch (error: unknown) {
    if (isMissing(error)) return;
    throw error;
  }
  const residue = entries
    .filter((entry) => entry.startsWith(TRANSACTION_PREFIX))
    .sort();
  if (residue.length > 0) {
    throw new Error(
      `Returned-PNG baseline transaction residue is present: ${residue[0]}`,
    );
  }
}

function assertBoundedStatSize(
  stat: FileStat,
  maximum: number,
  label: string,
): void {
  if (!Number.isSafeInteger(stat.size) || stat.size < 0) {
    throw new Error(`${label} has an unsafe file size`);
  }
  if (stat.size > maximum) {
    throw new Error(`${label} exceeds ${maximum} bytes`);
  }
}

function assertBoundedReadSize(
  bytes: Buffer,
  maximum: number,
  label: string,
): void {
  if (bytes.length > maximum) {
    throw new Error(`${label} exceeds ${maximum} bytes`);
  }
}

async function readPair(
  fileSystem: ReturnedPngFileSystem,
  paths: ReturnedPngBaselinePaths,
): Promise<PairState> {
  await assertNoTransactionResidue(fileSystem, dirname(paths.png));
  const [pngStat, metadataStat] = await Promise.all([
    existingStat(fileSystem, paths.png),
    existingStat(fileSystem, paths.metadata),
  ]);
  if (pngStat?.isSymbolicLink() || metadataStat?.isSymbolicLink()) {
    throw new Error(
      'Returned-PNG baseline pair must not contain symbolic links',
    );
  }
  if ((pngStat === null) !== (metadataStat === null)) {
    throw new Error('Returned-PNG baseline is a partial baseline pair');
  }
  if (pngStat === null || metadataStat === null) return { exists: false };
  if (!pngStat.isFile() || !metadataStat.isFile()) {
    throw new Error('Returned-PNG baseline pair must contain regular files');
  }
  assertBoundedStatSize(
    pngStat,
    CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxPngBytes,
    'Returned-PNG baseline PNG',
  );
  assertBoundedStatSize(
    metadataStat,
    MAX_RETURNED_PNG_METADATA_BYTES,
    'Returned-PNG baseline metadata',
  );
  const [png, metadata] = await Promise.all([
    fileSystem.readFile(paths.png),
    fileSystem.readFile(paths.metadata),
  ]);
  assertBoundedReadSize(
    png,
    CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxPngBytes,
    'Returned-PNG baseline PNG',
  );
  assertBoundedReadSize(
    metadata,
    MAX_RETURNED_PNG_METADATA_BYTES,
    'Returned-PNG baseline metadata',
  );
  return { exists: true, png, metadata };
}

async function exclusiveFile(
  fileSystem: ReturnedPngFileSystem,
  directory: string,
  suffix: string,
  contents: Uint8Array | string,
): Promise<string> {
  const path = resolve(directory, `.returned-png-${randomUUID()}-${suffix}`);
  const handle = await fileSystem.open(path, 'wx', 0o600);
  const errors: unknown[] = [];
  try {
    await handle.writeFile(contents);
    await handle.sync();
  } catch (error: unknown) {
    errors.push(error);
  }
  try {
    await handle.close();
  } catch (error: unknown) {
    errors.push(error);
  }
  if (errors.length > 0) {
    try {
      await fileSystem.unlink(path);
    } catch (error: unknown) {
      if (!isMissing(error)) errors.push(error);
    }
    if (errors.length === 1) throw errors[0];
    throw new AggregateError(
      errors,
      `Returned-PNG durable stage failed: ${String(errors[0])}`,
    );
  }
  return path;
}

async function reserveBackup(
  fileSystem: ReturnedPngFileSystem,
  directory: string,
  suffix: string,
): Promise<string> {
  return exclusiveFile(
    fileSystem,
    directory,
    `${suffix}.backup`,
    Buffer.alloc(0),
  );
}

async function replacePair(
  fileSystem: ReturnedPngFileSystem,
  paths: ReturnedPngBaselinePaths,
  oldExists: boolean,
  png: Buffer,
  metadata: string,
): Promise<void> {
  const directory = dirname(paths.png);
  let stagedPng: string | null = null;
  let stagedMetadata: string | null = null;
  let backupPng: string | null = null;
  let backupMetadata: string | null = null;
  let oldPngMoved = false;
  let oldMetadataMoved = false;
  let newPngInstalled = false;
  let newMetadataInstalled = false;
  try {
    stagedPng = await exclusiveFile(fileSystem, directory, 'png.stage', png);
    stagedMetadata = await exclusiveFile(
      fileSystem,
      directory,
      'metadata.stage',
      metadata,
    );
    if (oldExists) {
      backupPng = await reserveBackup(fileSystem, directory, 'png');
      backupMetadata = await reserveBackup(fileSystem, directory, 'metadata');
      await fileSystem.rename(paths.png, backupPng);
      oldPngMoved = true;
      await fileSystem.rename(paths.metadata, backupMetadata);
      oldMetadataMoved = true;
    }
    await fileSystem.rename(stagedPng, paths.png);
    newPngInstalled = true;
    await fileSystem.rename(stagedMetadata, paths.metadata);
    newMetadataInstalled = true;
  } catch (primary: unknown) {
    const rollbackErrors: unknown[] = [];
    const rollback = async (action: () => Promise<void>): Promise<void> => {
      try {
        await action();
      } catch (error: unknown) {
        if (!isMissing(error)) rollbackErrors.push(error);
      }
    };
    if (newMetadataInstalled) {
      await rollback(() => fileSystem.unlink(paths.metadata));
    }
    if (newPngInstalled) await rollback(() => fileSystem.unlink(paths.png));
    const finalCleanupFailed = rollbackErrors.length > 0;
    if (!finalCleanupFailed) {
      if (oldMetadataMoved && backupMetadata !== null) {
        const backup = backupMetadata;
        await rollback(() => fileSystem.rename(backup, paths.metadata));
      }
      if (oldPngMoved && backupPng !== null) {
        const backup = backupPng;
        await rollback(() => fileSystem.rename(backup, paths.png));
      }
    }
    if (stagedPng !== null) {
      const staged = stagedPng;
      await rollback(() => fileSystem.unlink(staged));
    }
    if (stagedMetadata !== null) {
      const staged = stagedMetadata;
      await rollback(() => fileSystem.unlink(staged));
    }
    if (!oldPngMoved && backupPng !== null) {
      const backup = backupPng;
      await rollback(() => fileSystem.unlink(backup));
    }
    if (!oldMetadataMoved && backupMetadata !== null) {
      const backup = backupMetadata;
      await rollback(() => fileSystem.unlink(backup));
    }
    if (rollbackErrors.length > 0) {
      throw new AggregateError(
        [primary, ...rollbackErrors],
        'Returned-PNG baseline update failed and rollback was incomplete',
      );
    }
    throw primary;
  }

  const cleanupErrors: unknown[] = [];
  for (const backup of [backupPng, backupMetadata]) {
    if (backup === null) continue;
    try {
      await fileSystem.unlink(backup);
    } catch (error: unknown) {
      if (!isMissing(error)) cleanupErrors.push(error);
    }
  }
  if (cleanupErrors.length > 0) {
    throw new AggregateError(
      cleanupErrors,
      `Returned-PNG baseline committed but backup cleanup was incomplete: ${String(cleanupErrors[0])}`,
    );
  }
}

interface DiagnosticInputs {
  readonly actual: Buffer;
  readonly expected?: Buffer;
  readonly diff?: Uint8Array;
  readonly metadata: ReturnedPngBaselineMetadataV1;
}

async function writeDiagnostics(
  fileSystem: ReturnedPngFileSystem,
  e2eRoot: string,
  execution: ExecutionContext,
  rendererKey: string,
  tag: string,
  inputs: DiagnosticInputs,
): Promise<void> {
  const root = resolve(
    executionArtifactRoot(e2eRoot, execution),
    'returned-png',
    rendererKey,
  );
  const files: readonly (readonly [string, Uint8Array | string])[] = [
    [resolve(root, `${tag}.actual.png`), inputs.actual],
    ...(inputs.expected === undefined
      ? []
      : ([[resolve(root, `${tag}.expected.png`), inputs.expected]] as const)),
    ...(inputs.diff === undefined
      ? []
      : ([[resolve(root, `${tag}.diff.png`), inputs.diff]] as const)),
    [resolve(root, `${tag}.live.json`), semanticJson(inputs.metadata)],
  ];
  const results = await Promise.allSettled(
    files.map(async ([path, contents]) => {
      await ensureDirectoryPath(fileSystem, e2eRoot, dirname(path));
      await fileSystem.writeFile(path, contents);
    }),
  );
  for (const [index, result] of results.entries()) {
    if (result.status !== 'rejected') continue;
    const path = files[index]?.[0] ?? 'returned-png/unknown';
    recordArtifactError(relative(e2eRoot, path), result.reason);
  }
}

async function matchOwnedReturnedPng(
  live: OwnedReturnedPng,
  target: Readonly<E2ETarget>,
  execution: ExecutionContext,
  tag: string,
  specFile: string,
  options: Required<MatcherOptions>,
): Promise<void> {
  if (execution.profile.targetId !== target.id) {
    throw new Error(
      'Returned PNG execution profile does not belong to its target',
    );
  }
  assertVisualTag(tag);
  const root = await options.fileSystem.realpath(options.e2eRoot);
  const owner = await trustedSpec(
    options.fileSystem,
    options.e2eRoot,
    specFile,
  );
  const snapshotRoot = visualBaselineDirectory(owner, execution);
  const paths = returnedPngBaselinePaths(
    live.artifact.renderer,
    target,
    execution,
    tag,
    owner,
  );
  if (
    !isWithin(snapshotRoot, paths.png) ||
    !isWithin(snapshotRoot, paths.metadata)
  ) {
    throw new Error(
      'Returned-PNG baseline path escapes its snapshot directory',
    );
  }
  await rejectSymlinkComponents(options.fileSystem, root, dirname(paths.png));
  const update = options.isUpdate();
  if (update) {
    await ensureDirectoryPath(options.fileSystem, root, dirname(paths.png));
  }

  let pair: PairState;
  let expected: Buffer | undefined;
  let diff: Uint8Array | undefined;
  const liveMetadata = metadataFor(live, target, execution);
  try {
    pair = await readPair(options.fileSystem, paths);
    if (!pair.exists) {
      if (!update) {
        throw new Error(`Missing returned-PNG baseline at ${paths.png}`);
      }
      await replacePair(
        options.fileSystem,
        paths,
        false,
        live.pngBytes,
        semanticJson(liveMetadata),
      );
      return;
    }
    expected = pair.png;
    if (pair.png === undefined || pair.metadata === undefined) {
      throw new Error('Returned-PNG baseline pair was read incompletely');
    }
    const baselineMetadata = validateBaselinePair(
      pair.png,
      pair.metadata,
      target,
      execution,
      live.artifact.renderer,
    );
    if (update) {
      await replacePair(
        options.fileSystem,
        paths,
        true,
        live.pngBytes,
        semanticJson(liveMetadata),
      );
      return;
    }
    assertBaselineBindsLive(baselineMetadata, live);
    const comparison = comparePngs(live.pngBytes, pair.png, {
      actual: 'Returned PNG',
      baseline: 'returned-PNG baseline',
      dimensions: 'Returned PNG',
    });
    diff = comparison.diffPng;
    assertPngMismatchWithinTolerance('Returned PNG', tag, comparison.mismatch);
  } catch (error: unknown) {
    if (!update) {
      await writeDiagnostics(
        options.fileSystem,
        root,
        execution,
        rendererBaselineKey(live.artifact.renderer),
        tag,
        {
          actual: live.pngBytes,
          expected,
          diff,
          metadata: liveMetadata,
        },
      );
    }
    throw error;
  }
}

export function createReturnedPngMatcher(options: MatcherOptions = {}) {
  const resolved: Required<MatcherOptions> = {
    e2eRoot: options.e2eRoot ?? E2E_ROOT,
    fileSystem: options.fileSystem ?? nodeReturnedPngFileSystem,
    isUpdate: options.isUpdate ?? isVisualBaselineUpdate,
  };
  return async function matchReturnedPng(
    result: CandidateRenderPngResult,
    target: Readonly<E2ETarget>,
    execution: ExecutionContext,
    tag: string,
    specFile: string,
  ): Promise<void> {
    const live = ownReturnedPng(result);
    await matchOwnedReturnedPng(
      live,
      target,
      execution,
      tag,
      specFile,
      resolved,
    );
  };
}

export const matchReturnedPng = createReturnedPngMatcher();
