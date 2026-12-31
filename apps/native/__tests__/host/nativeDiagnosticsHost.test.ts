import { expect, it, vi } from 'vitest';
import { createNativeDiagnosticsHost } from '../../src/host/nativeDiagnosticsHost';
import {
  beginJournalCheckpoint,
  textCoreMegabytes,
  trackTextCore,
} from '../../src/host/pageMemory';

const state = {
  inSight: true,
  fileOpen: true,
  fileLayers: 3,
  filesOpened: 1,
  closedFilesInMemory: 0,
  agentWorking: false,
};

it('adds what only this shell knows, and tells again when a checkpoint starts or ends', async () => {
  const invoke = vi.fn(async (_command: string, _input?: object) => null);
  const host = createNativeDiagnosticsHost(invoke);
  let layers = 3;
  const read = () => ({ ...state, fileLayers: layers });
  const before = textCoreMegabytes();
  const core = { HEAPU8: new Uint8Array(3 * 1024 * 1024) };
  trackTextCore(core);
  await host.reportPageState!(read);
  await host.reportPageState!(read);
  expect(invoke.mock.calls).toEqual(
    Array(2).fill([
      'report_page_state',
      {
        state: { ...state, textCoreMb: before + 3, checkpointRunning: false },
      },
    ]),
  );
  invoke.mockClear();
  layers = 4;
  const first = beginJournalCheckpoint();
  const second = beginJournalCheckpoint();
  first();
  first();
  expect(invoke).toHaveBeenCalledOnce();
  expect(invoke.mock.lastCall![1]).toMatchObject({
    state: { fileLayers: 4, checkpointRunning: true },
  });
  second();
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(invoke.mock.lastCall![1]).toMatchObject({
    state: { checkpointRunning: false },
  });
  expect(core.HEAPU8).toBeDefined();
});

const incident = {
  eventId: 'a'.repeat(32),
  timestamp: 2,
  reason: 'memory-limit',
  platform: 'macos',
  windowState: null,
  memoryPressure: 'normal',
  recovery: 'reload',
  appAgeMs: 7,
  pageAgeMs: 5,
  pageMemoryMb: 300,
  losses: 1,
  recoveredAfterMs: 7,
  largeMemory: false,
  outOfSightMs: 4,
  pageState: {
    ageMs: 3,
    fileOpen: true,
    fileLayers: 1_200,
    filesOpened: 2,
    closedFilesInMemory: 1,
    agentWorking: true,
    textCoreMb: 40,
    checkpointRunning: false,
  },
};

it('takes the report the shell writes, and nothing beside it', async () => {
  const answer = (value: unknown) =>
    createNativeDiagnosticsHost(async () => value).syncWebContentDiagnostic!(
      null,
    );
  await expect(answer(incident)).resolves.toEqual(incident);
  const silent = {
    ...incident,
    largeMemory: null,
    outOfSightMs: null,
    pageState: null,
  };
  await expect(answer(silent)).resolves.toEqual(silent);
  await expect(
    answer({
      ...incident,
      pageState: { ...incident.pageState, fileName: 'secret' },
    }),
  ).rejects.toThrow();
});
