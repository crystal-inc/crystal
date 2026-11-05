import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  getDevTraceStore,
  installDevTrace,
  devTrace,
} from '../../src/utils/devTrace';
import { traceAgentTransport } from '../../src/utils/agentTransportTrace';
import { installAgentTransportFileTrace } from '../../src/node/agentTransportTrace';

let directory: string;
let dispose = () => {};
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'crystal-trace-test-'));
  vi.stubEnv('TMPDIR', directory);
});
afterEach(async () => {
  dispose();
  getDevTraceStore()?.dispose();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await rm(directory, { recursive: true, force: true });
});
const file = () =>
  join(directory, `crystal-agent-transport-${process.pid}.ndjson`);

it('requires the exact opt-in and owns no preexisting trace store', async () => {
  vi.stubEnv('CRYSTAL_AGENT_TRACE', 'true');
  dispose = installAgentTransportFileTrace();
  expect(getDevTraceStore()).toBeNull();
  dispose();
  vi.stubEnv('CRYSTAL_AGENT_TRACE', '1');
  const existing = installDevTrace();
  const exitListeners = process.listenerCount('exit');
  dispose = installAgentTransportFileTrace();
  expect(process.listenerCount('exit')).toBe(exitListeners + 1);
  traceAgentTransport('helper.publication-appended', {
    assignmentId: 'private id',
    sequence: 1,
  });
  devTrace('design-agent.unrelated', { secret: 'do not write' });
  devTrace('design-agent.transport', {
    stage: 'arbitrary secret stage',
    text: 'do not write',
  });
  devTrace('design-agent.transport', {
    stage: 'server.tool-result-ready',
    assignmentKey: '/private/raw-id',
    text: 'do not write',
  });
  dispose();
  dispose();
  expect(getDevTraceStore()).toBe(existing);
  expect(process.listenerCount('exit')).toBe(exitListeners);
  const text = await readFile(file(), 'utf8');
  expect(text.trim().split('\n')).toHaveLength(2);
  expect(text).not.toContain('/private/raw-id');
  expect(text).not.toContain('private id');
  expect(text).not.toContain('do not write');
});

it('batches a bounded queue and reports drops without touching stdout or stderr', async () => {
  vi.useFakeTimers();
  vi.stubEnv('CRYSTAL_AGENT_TRACE', '1');
  const stdout = vi.spyOn(process.stdout, 'write');
  const stderr = vi.spyOn(process.stderr, 'write');
  dispose = installAgentTransportFileTrace();
  for (let index = 0; index < 600; index++)
    traceAgentTransport('server.publication-committed', { sequence: index });
  await expect(readFile(file())).rejects.toMatchObject({ code: 'ENOENT' });
  await vi.advanceTimersByTimeAsync(500);
  expect((await readFile(file(), 'utf8')).trim().split('\n')).toHaveLength(512);
  dispose();
  const records = (await readFile(file(), 'utf8'))
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  expect(records.at(-1)).toMatchObject({ kind: 'dropped', droppedRecords: 88 });
  expect(stdout).not.toHaveBeenCalled();
  expect(stderr).not.toHaveBeenCalled();
  expect(getDevTraceStore()).toBeNull();
});

it('caps lifetime records and releases its timer, subscription, and exit hook', async () => {
  vi.useFakeTimers();
  vi.stubEnv('CRYSTAL_AGENT_TRACE', '1');
  dispose = installAgentTransportFileTrace();
  for (let batch = 0; batch < 21; batch++) {
    for (let index = 0; index < 500; index++)
      traceAgentTransport('helper.dynamic-result-written', { bytes: index });
    await vi.advanceTimersByTimeAsync(500);
  }
  dispose();
  const records = (await readFile(file(), 'utf8'))
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  expect(records).toHaveLength(10_000);
  expect(records.at(-1)).toMatchObject({
    kind: 'dropped',
    droppedRecords: 501,
  });
  expect(vi.getTimerCount()).toBe(0);
});

it('ignores filesystem failures and leaves execution and disposal usable', () => {
  vi.stubEnv('CRYSTAL_AGENT_TRACE', '1');
  vi.stubEnv('TMPDIR', join(directory, 'missing'));
  dispose = installAgentTransportFileTrace();
  traceAgentTransport('webview.assignment-failed');
  expect(dispose).not.toThrow();
});

it('flushes on process exit and prevents a borrowed installer from disposing its owner', async () => {
  vi.stubEnv('CRYSTAL_AGENT_TRACE', '1');
  const before = new Set(process.listeners('exit'));
  dispose = installAgentTransportFileTrace();
  const store = getDevTraceStore();
  const borrowed = installAgentTransportFileTrace();
  borrowed();
  expect(getDevTraceStore()).toBe(store);
  traceAgentTransport('provider.dynamic-tool-completed', { bytes: 10 });
  const exit = process
    .listeners('exit')
    .find((listener) => !before.has(listener))!;
  exit(0);
  expect((await readFile(file(), 'utf8')).trim().split('\n')).toHaveLength(1);
  expect(getDevTraceStore()).toBeNull();
});

it('starts a fresh bounded capture when explicitly reinstalled', async () => {
  vi.stubEnv('CRYSTAL_AGENT_TRACE', '1');
  dispose = installAgentTransportFileTrace();
  traceAgentTransport('webview.claim-start', { sequence: 1 });
  dispose();
  dispose = installAgentTransportFileTrace();
  traceAgentTransport('webview.claim-end', { sequence: 2 });
  dispose();
  const text = await readFile(file(), 'utf8');
  expect(text.trim().split('\n')).toHaveLength(1);
  expect(text).toContain('webview.claim-end');
  expect(text).not.toContain('webview.claim-start');
});

it('persists only fixed native terminal labels even when another trace publisher supplies arbitrary payload', async () => {
  vi.stubEnv('CRYSTAL_AGENT_TRACE', '1');
  dispose = installAgentTransportFileTrace();
  traceAgentTransport('server.native-turn-done', {
    turnId: 'private-turn',
    adapterId: 'codex-cli',
    status: 'failed',
    reason: 'protocol-error',
  });
  devTrace('design-agent.transport', {
    stage: 'server.native-turn-done',
    turnKey: 'raw-private-turn',
    adapterId: 'private adapter',
    status: 'private status',
    reason: 'private reason',
    message: 'private error',
    stderr: 'private stderr',
  });
  dispose();
  const text = await readFile(file(), 'utf8');
  const records = text
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  expect(records[0]).toMatchObject({
    adapterId: 'codex-cli',
    status: 'failed',
    reason: 'protocol-error',
    turnKey: expect.stringMatching(/^[a-f0-9]{64}$/),
  });
  expect(records[1]).toEqual({ stage: 'server.native-turn-done' });
  expect(text).not.toContain('private');
});
