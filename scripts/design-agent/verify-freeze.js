import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, realpathSync } from 'node:fs';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const FREEZE_KEYS = Object.freeze([
  'schemaVersion',
  'profileId',
  'approvedAt',
  'codeBaseline',
  'algorithmBaseline',
  'documents',
]);
const CODE_BASELINE_KEYS = Object.freeze([
  'superprojectCommit',
  'serverCommit',
  'superprojectRecordedServerGitlink',
]);
const ALGORITHM_BASELINE_KEYS = Object.freeze([
  'nodeCount',
  'edgeCount',
  'validatorTestCount',
]);
const DOCUMENT_KEYS = Object.freeze(['path', 'sha256']);
const GIT_OBJECT_ID = /^[0-9a-f]{40}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const GRAPH_SCENE_PATH =
  'docs/research/design-frontier/frontier-design-agent-executable-algorithm-v0.2.excalidraw';
const VALIDATOR_DIRECTORY = 'docs/research/design-frontier';
const VALIDATOR_TEST_NAME = /^validate-algorithm-v0\.2.*\.test\.mjs$/;
const GRAPH_NODE_TYPES = new Set(['rectangle', 'ellipse', 'diamond']);
const COMPLETION_ADDENDUM_FREEZE_PATH =
  'docs/research/design-frontier/design-agent-v0.2-completion-addendum-freeze.json';
const COMPLETION_FREEZE_KEYS = Object.freeze([
  'schemaVersion',
  'profileId',
  'approvedAt',
  'addendum',
  'sources',
]);
const COMPLETION_DOCUMENT_KEYS = Object.freeze(['path', 'sha256']);
const COMPLETION_SOURCE_KEYS = Object.freeze(['dossierFreeze']);

export class FreezeMismatchError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = 'FreezeMismatchError';
  }
}

function mismatch(message, cause) {
  throw new FreezeMismatchError(
    message,
    cause === undefined ? undefined : { cause },
  );
}

function readJson(path, label) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    mismatch(`${label}: expected readable JSON`, error);
  }
}

function assertRecord(value, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    mismatch(`${label}: expected an object`);
  }
}

function assertClosedKeys(value, expectedKeys, label) {
  assertRecord(value, label);
  const actualKeys = Object.keys(value);
  for (const key of expectedKeys) {
    if (!Object.hasOwn(value, key)) {
      mismatch(`${label}: missing key "${key}"`);
    }
  }
  const expected = new Set(expectedKeys);
  for (const key of actualKeys) {
    if (!expected.has(key)) {
      mismatch(`${label}: unexpected key "${key}"`);
    }
  }
}

function assertGitObjectId(value, label) {
  if (typeof value !== 'string' || !GIT_OBJECT_ID.test(value)) {
    mismatch(`${label}: expected lowercase 40-character Git object ID`);
  }
}

function assertSha256(value, label) {
  if (typeof value !== 'string' || !SHA256.test(value)) {
    mismatch(`${label}: expected lowercase 64-character SHA-256`);
  }
}

function assertPositiveSafeInteger(value, label) {
  if (!Number.isSafeInteger(value) || value <= 0) {
    mismatch(`${label}: expected a positive safe integer`);
  }
}

function assertIsoCalendarDate(value) {
  if (typeof value !== 'string') {
    mismatch('approvedAt: expected an ISO calendar date');
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) mismatch('approvedAt: expected an ISO calendar date');
  const [, year, month, day] = match;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (date.toISOString().slice(0, 10) !== value) {
    mismatch('approvedAt: expected an ISO calendar date');
  }
}

function parseClosedFreeze(value) {
  assertClosedKeys(value, FREEZE_KEYS, 'freeze');
  if (value.schemaVersion !== 1) {
    mismatch('schemaVersion: expected 1');
  }
  if (value.profileId !== 'GREENFIELD_NO_CONTEXT') {
    mismatch('profileId: expected "GREENFIELD_NO_CONTEXT"');
  }
  assertIsoCalendarDate(value.approvedAt);

  assertClosedKeys(value.codeBaseline, CODE_BASELINE_KEYS, 'codeBaseline');
  for (const key of CODE_BASELINE_KEYS) {
    assertGitObjectId(value.codeBaseline[key], `codeBaseline.${key}`);
  }

  assertClosedKeys(
    value.algorithmBaseline,
    ALGORITHM_BASELINE_KEYS,
    'algorithmBaseline',
  );
  for (const key of ALGORITHM_BASELINE_KEYS) {
    assertPositiveSafeInteger(
      value.algorithmBaseline[key],
      `algorithmBaseline.${key}`,
    );
  }

  if (!Array.isArray(value.documents) || value.documents.length === 0) {
    mismatch('documents: expected a non-empty array');
  }
  for (const [index, document] of value.documents.entries()) {
    const label = `documents[${index}]`;
    assertClosedKeys(document, DOCUMENT_KEYS, label);
    if (typeof document.path !== 'string' || document.path.length === 0) {
      mismatch(`${label}.path: expected a non-empty string`);
    }
    assertSha256(document.sha256, `${label}.sha256`);
  }

  return value;
}

function resolveInsideRoot(rootDir, candidate, label) {
  const target = resolve(rootDir, candidate);
  if (
    isAbsolute(candidate) ||
    target === rootDir ||
    !target.startsWith(`${rootDir}${sep}`)
  ) {
    mismatch(`${label}: path escapes rootDir`);
  }
  let realTarget;
  try {
    realTarget = realpathSync(target);
  } catch (error) {
    if (error?.code === 'ENOENT') {
      mismatch(`${label}: target does not exist`, error);
    }
    mismatch(`${label}: cannot resolve under rootDir`, error);
  }
  if (!realTarget.startsWith(`${rootDir}${sep}`)) {
    mismatch(`${label}: resolved path escapes rootDir`);
  }
  return realTarget;
}

function sha256File(path, label) {
  try {
    return createHash('sha256').update(readFileSync(path)).digest('hex');
  } catch (error) {
    mismatch(`${label}: cannot hash file`, error);
  }
}

function formatValue(value) {
  return typeof value === 'string' ? `"${value}"` : JSON.stringify(value);
}

function assertEqual(actual, expected, label) {
  if (actual !== expected) {
    mismatch(
      `${label}: expected ${formatValue(expected)}, received ${formatValue(actual)}`,
    );
  }
}

function git(directory, args, label) {
  const run = spawnSync('git', args, {
    cwd: directory,
    encoding: 'utf8',
  });
  if (run.error || run.status !== 0) {
    mismatch(
      `${label}: git command failed${run.stderr ? `: ${run.stderr.trim()}` : ''}`,
      run.error,
    );
  }
  return run.stdout.trim();
}

function verifyCodeBaseline(rootDir, codeBaseline) {
  const actualSuperprojectCommit = git(
    rootDir,
    ['rev-parse', 'HEAD'],
    'superproject commit',
  );
  assertEqual(
    actualSuperprojectCommit,
    codeBaseline.superprojectCommit,
    'superproject commit',
  );

  const serverDir = resolveInsideRoot(
    rootDir,
    '.private/crystal-server',
    'server checkout',
  );
  const actualServerCommit = git(
    serverDir,
    ['rev-parse', 'HEAD'],
    'server commit',
  );
  assertEqual(actualServerCommit, codeBaseline.serverCommit, 'server commit');

  const treeEntry = git(
    rootDir,
    [
      'ls-tree',
      codeBaseline.superprojectCommit,
      '--',
      '.private/crystal-server',
    ],
    'recorded server gitlink',
  );
  const match =
    /^160000 commit ([0-9a-f]{40})\t\.private\/crystal-server$/.exec(treeEntry);
  if (!match) mismatch('recorded server gitlink: expected one gitlink entry');
  assertEqual(
    match[1],
    codeBaseline.superprojectRecordedServerGitlink,
    'recorded server gitlink',
  );
}

function readAndBuildFrozenGraph(rootDir) {
  const scenePath = resolveInsideRoot(
    rootDir,
    GRAPH_SCENE_PATH,
    'frozen graph scene',
  );
  const scene = readJson(scenePath, 'frozen graph scene');
  if (!Array.isArray(scene?.elements)) {
    mismatch('frozen graph scene: expected an elements array');
  }
  const nodes = new Map();
  const edges = [];
  for (const element of scene.elements) {
    if (GRAPH_NODE_TYPES.has(element?.type)) nodes.set(element.id, element);
    if (element?.type === 'arrow') edges.push(element);
  }
  return { nodes, edges };
}

function parseTestSummary(output) {
  const normalized = output.replaceAll('\r', '');
  const readCount = (name) => {
    const match = new RegExp(`^# ${name} (\\d+)$`, 'm').exec(normalized);
    if (!match) mismatch(`validator suite: missing ${name} summary`);
    return Number(match[1]);
  };
  return Object.freeze({
    tests: readCount('tests'),
    pass: readCount('pass'),
    fail: readCount('fail'),
    cancelled: readCount('cancelled'),
    skipped: readCount('skipped'),
    todo: readCount('todo'),
  });
}

export function verifyValidatorTestSummary(
  output,
  { status, stderr, expectedTestCount },
) {
  const summary = parseTestSummary(output);
  const clean =
    status === 0 &&
    summary.tests === expectedTestCount &&
    summary.pass === expectedTestCount &&
    summary.fail === 0 &&
    summary.cancelled === 0 &&
    summary.skipped === 0 &&
    summary.todo === 0;
  if (!clean) {
    const errorOutput = stderr.trim();
    mismatch(
      `validator suite: expected exactly ${expectedTestCount} passed tests and zero fail/cancelled/skipped/todo (status=${status}, summary=${JSON.stringify(summary)}${errorOutput ? `, stderr=${errorOutput}` : ''})`,
    );
  }
  return summary.pass;
}

function runFrozenValidatorSuite(rootDir, expectedTestCount) {
  const validatorDir = resolveInsideRoot(
    rootDir,
    VALIDATOR_DIRECTORY,
    'validator directory',
  );
  const testFiles = readdirSync(validatorDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && VALIDATOR_TEST_NAME.test(entry.name))
    .map((entry) => join(validatorDir, entry.name))
    .sort();
  if (testFiles.length === 0) {
    mismatch('validator suite: no frozen test files found');
  }
  const validatorEnvironment = { ...process.env };
  delete validatorEnvironment.NODE_TEST_CONTEXT;
  const run = spawnSync(
    process.execPath,
    ['--test', '--test-reporter=tap', ...testFiles],
    {
      cwd: rootDir,
      encoding: 'utf8',
      env: validatorEnvironment,
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  if (run.error)
    mismatch('validator suite: Node test runner failed', run.error);
  return verifyValidatorTestSummary(run.stdout, {
    status: run.status,
    stderr: run.stderr,
    expectedTestCount,
  });
}

/**
 * Verifies the approved completion addendum against its own freeze manifest.
 *
 * The addendum resolves the frozen contract conflicts recorded in the dossier.
 * It is hashed separately from the six dossier documents so the original freeze
 * file stays byte-identical — the runtime-authorization addendum already pins
 * that file's digest, and rewriting it would break that binding.
 */
export function verifyCompletionAddendum(rootDir, completionFreezePath) {
  let realRoot;
  try {
    realRoot = realpathSync(rootDir);
  } catch (error) {
    mismatch('rootDir: cannot resolve repository root', error);
  }

  const freeze = readJson(completionFreezePath, 'completion addendum freeze');
  assertClosedKeys(
    freeze,
    COMPLETION_FREEZE_KEYS,
    'completion addendum freeze',
  );
  if (freeze.schemaVersion !== 1) {
    mismatch('completion addendum freeze schemaVersion: expected 1');
  }
  if (freeze.profileId !== 'GREENFIELD_NO_CONTEXT') {
    mismatch('completion addendum freeze profileId: expected "GREENFIELD_NO_CONTEXT"');
  }
  assertIsoCalendarDate(freeze.approvedAt);

  assertClosedKeys(
    freeze.addendum,
    COMPLETION_DOCUMENT_KEYS,
    'completion addendum',
  );
  if (
    typeof freeze.addendum.path !== 'string' ||
    freeze.addendum.path.length === 0
  ) {
    mismatch('completion addendum.path: expected a non-empty string');
  }
  assertSha256(freeze.addendum.sha256, 'completion addendum.sha256');

  assertClosedKeys(
    freeze.sources,
    COMPLETION_SOURCE_KEYS,
    'completion addendum sources',
  );
  assertClosedKeys(
    freeze.sources.dossierFreeze,
    COMPLETION_DOCUMENT_KEYS,
    'completion addendum sources.dossierFreeze',
  );
  if (
    typeof freeze.sources.dossierFreeze.path !== 'string' ||
    freeze.sources.dossierFreeze.path.length === 0
  ) {
    mismatch(
      'completion addendum sources.dossierFreeze.path: expected a non-empty string',
    );
  }
  assertSha256(
    freeze.sources.dossierFreeze.sha256,
    'completion addendum sources.dossierFreeze.sha256',
  );

  const addendumPath = resolveInsideRoot(
    realRoot,
    freeze.addendum.path,
    'completion addendum.path',
  );
  const actualAddendum = sha256File(addendumPath, freeze.addendum.path);
  if (actualAddendum !== freeze.addendum.sha256) {
    mismatch(
      `completion addendum hash mismatch: ${freeze.addendum.path} expected "${freeze.addendum.sha256}", received "${actualAddendum}"`,
    );
  }

  const dossierPath = resolveInsideRoot(
    realRoot,
    freeze.sources.dossierFreeze.path,
    'completion addendum sources.dossierFreeze.path',
  );
  const actualDossier = sha256File(
    dossierPath,
    freeze.sources.dossierFreeze.path,
  );
  if (actualDossier !== freeze.sources.dossierFreeze.sha256) {
    mismatch(
      `completion addendum source hash mismatch: ${freeze.sources.dossierFreeze.path} expected "${freeze.sources.dossierFreeze.sha256}", received "${actualDossier}"`,
    );
  }

  return actualAddendum;
}

export function verifyFreeze(rootDir, freezePath, { requireCodeBaseline }) {
  if (typeof requireCodeBaseline !== 'boolean') {
    mismatch('requireCodeBaseline: expected a boolean');
  }
  let realRoot;
  try {
    realRoot = realpathSync(rootDir);
  } catch (error) {
    mismatch('rootDir: cannot resolve repository root', error);
  }
  const freeze = parseClosedFreeze(readJson(freezePath, 'freeze'));

  if (requireCodeBaseline) {
    verifyCodeBaseline(realRoot, freeze.codeBaseline);
  }

  for (const [index, document] of freeze.documents.entries()) {
    const path = resolveInsideRoot(
      realRoot,
      document.path,
      `documents[${index}].path`,
    );
    assertEqual(
      sha256File(path, document.path),
      document.sha256,
      document.path,
    );
  }

  const graph = readAndBuildFrozenGraph(realRoot);
  assertEqual(
    graph.nodes.size,
    freeze.algorithmBaseline.nodeCount,
    'node count',
  );
  assertEqual(
    graph.edges.length,
    freeze.algorithmBaseline.edgeCount,
    'edge count',
  );

  const validatorTestCount = requireCodeBaseline
    ? runFrozenValidatorSuite(
        realRoot,
        freeze.algorithmBaseline.validatorTestCount,
      )
    : freeze.algorithmBaseline.validatorTestCount;
  assertEqual(
    validatorTestCount,
    freeze.algorithmBaseline.validatorTestCount,
    'validator test count',
  );

  const completionAddendumSha256 = verifyCompletionAddendum(
    realRoot,
    resolveInsideRoot(
      realRoot,
      COMPLETION_ADDENDUM_FREEZE_PATH,
      'completion addendum freeze path',
    ),
  );

  return Object.freeze({
    ok: true,
    nodeCount: graph.nodes.size,
    edgeCount: graph.edges.length,
    validatorTestCount,
    documentCount: freeze.documents.length,
    completionAddendumSha256,
  });
}

function runCli() {
  const [mode, freezeArgument, ...extra] = process.argv.slice(2);
  if (!['--require-code-baseline', '--inputs-only'].includes(mode)) {
    mismatch('mode: expected --require-code-baseline or --inputs-only');
  }
  if (freezeArgument === undefined) {
    mismatch('freeze path: expected one argument');
  }
  if (extra.length !== 0) {
    mismatch('arguments: expected no values after freeze path');
  }
  const result = verifyFreeze(
    process.cwd(),
    resolve(process.cwd(), freezeArgument),
    {
      requireCodeBaseline: mode === '--require-code-baseline',
    },
  );
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

const invokedPath = process.argv[1]
  ? pathToFileURL(resolve(process.argv[1])).href
  : undefined;
if (invokedPath === import.meta.url) {
  try {
    runCli();
  } catch (error) {
    const name = error instanceof Error ? error.name : 'Error';
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${name}: ${message}\n`);
    process.exitCode = 1;
  }
}
