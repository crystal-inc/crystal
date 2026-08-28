import assert from 'node:assert/strict';
import test from 'node:test';

import {
  findExactExecutableProcessIds,
  terminateExactExecutableProcesses,
  type ExactExecutableProcessDependencies,
} from '../../config/nativeAppProcess.ts';

const APPLICATION =
  '/private/var/folders/test/crystal-e2e-app-bundles/worktree/Crystal.app/Contents/MacOS/Crystal';

test('findExactExecutableProcessIds matches only the complete executable path', () => {
  const processTable = [
    `  101 ${APPLICATION} -ApplePersistenceIgnoreState YES`,
    `102 ${APPLICATION}`,
    `103 ${APPLICATION}-helper`,
    `104 /usr/bin/node script.js ${APPLICATION}`,
    '105 /Applications/Crystal.app/Contents/MacOS/Crystal',
  ].join('\n');

  assert.deepEqual(
    findExactExecutableProcessIds(processTable, APPLICATION),
    [101, 102],
  );
});

test('terminateExactExecutableProcesses stops only matching processes gracefully', async () => {
  const signals: Array<readonly [number, NodeJS.Signals]> = [];
  const running = new Set([201, 202]);
  const dependencies: ExactExecutableProcessDependencies = {
    canonicalize: async () => APPLICATION,
    listProcesses: async () =>
      [
        ...(running.has(201) ? [`201 ${APPLICATION}`] : []),
        ...(running.has(202) ? [`202 ${APPLICATION} --flag`] : []),
        `203 ${APPLICATION}-helper`,
      ].join('\n'),
    signal: (pid, signal) => {
      signals.push([pid, signal]);
      running.delete(pid);
    },
    wait: async () => undefined,
  };

  assert.deepEqual(
    await terminateExactExecutableProcesses(APPLICATION, dependencies),
    [201, 202],
  );
  assert.deepEqual(signals, [
    [201, 'SIGTERM'],
    [202, 'SIGTERM'],
  ]);
});

test('terminateExactExecutableProcesses force-stops an unresponsive owned process', async () => {
  const signals: Array<readonly [number, NodeJS.Signals]> = [];
  let forceStopped = false;
  const dependencies: ExactExecutableProcessDependencies = {
    canonicalize: async () => APPLICATION,
    listProcesses: async () => (forceStopped ? '' : `301 ${APPLICATION}`),
    signal: (pid, signal) => {
      signals.push([pid, signal]);
      if (signal === 'SIGKILL') forceStopped = true;
    },
    wait: async () => undefined,
  };

  assert.deepEqual(
    await terminateExactExecutableProcesses(APPLICATION, dependencies),
    [301],
  );
  assert.deepEqual(signals, [
    [301, 'SIGTERM'],
    [301, 'SIGKILL'],
  ]);
});

test('terminateExactExecutableProcesses does not signal a reused process id', async () => {
  const signals: Array<readonly [number, NodeJS.Signals]> = [];
  let processTableReads = 0;
  const dependencies: ExactExecutableProcessDependencies = {
    canonicalize: async () => APPLICATION,
    listProcesses: async () => {
      processTableReads += 1;
      return processTableReads <= 2
        ? `401 ${APPLICATION}`
        : '401 /Applications/Unrelated.app/Contents/MacOS/Unrelated';
    },
    signal: (pid, signal) => {
      signals.push([pid, signal]);
    },
    wait: async () => undefined,
  };

  assert.deepEqual(
    await terminateExactExecutableProcesses(APPLICATION, dependencies),
    [401],
  );
  assert.deepEqual(signals, [[401, 'SIGTERM']]);
});
