import { expect, it } from 'vitest';
import {
  describeWebContentLoss,
  readWebContentLoss,
} from '@/features/observability/webContentLoss';

const incident = {
  eventId: 'a'.repeat(32),
  timestamp: 1,
  reason: 'crash',
  platform: 'windows',
  windowState: null,
  memoryPressure: null,
  recovery: 'start-screen',
  appAgeMs: 0,
  pageAgeMs: null,
  pageMemoryMb: null,
  losses: 7,
  recoveredAfterMs: 60_000,
  largeMemory: null,
  outOfSightMs: null,
  pageState: null,
};

it('leaves out what the shell could not observe', () => {
  expect(describeWebContentLoss(incident)).toEqual({
    termination_reason: 'crash',
    shell_platform: 'windows',
    recovery: 'start-screen',
    app_age: 'under-10s',
    losses: '3-or-more',
    recovered_after: 'under-10m',
    computer_memory: 'unknown',
    out_of_sight: 'unknown',
    page_state_age: 'unknown',
    file: 'unknown',
    file_layers: 'unknown',
    files_opened: 'unknown',
    closed_files_in_memory: 'unknown',
    agent: 'unknown',
    text_core_memory: 'unknown',
    journal_checkpoint: 'unknown',
  });
});

const GB = 1024;
it.each([
  [3 * GB, 'under-4gb'],
  [4 * GB, 'under-5gb'],
  [7 * GB, 'under-8gb'],
  [8 * GB, 'under-9gb'],
  [16 * GB, 'under-17gb'],
  [64 * GB, 'over-17gb'],
])('tells the limits of WebKit apart: %i MB', (pageMemoryMb, page_memory) => {
  expect(describeWebContentLoss({ ...incident, pageMemoryMb })).toMatchObject({
    page_memory,
  });
});

const MINUTE = 60_000;
it.each([
  [0, 'in-sight'],
  [1, 'under-1m'],
  [8 * MINUTE - 1, 'under-8m'],
  [8 * MINUTE, 'under-10m'],
  [60 * MINUTE, 'over-1h'],
])('tells time out of sight around the 8th minute: %i ms', (ms, code) => {
  expect(
    describeWebContentLoss({ ...incident, outOfSightMs: ms }).out_of_sight,
  ).toBe(code);
});

const pageState = {
  ageMs: 0,
  fileOpen: true,
  fileLayers: 0,
  filesOpened: 1,
  closedFilesInMemory: 0,
  agentWorking: false,
  textCoreMb: 0,
  checkpointRunning: false,
};
it.each([
  [{ fileLayers: 0 }, { file_layers: 'none' }],
  [{ fileLayers: 999 }, { file_layers: 'under-1k' }],
  [{ fileLayers: 100_000 }, { file_layers: 'over-100k' }],
  [{ fileLayers: null }, { file: 'open', file_layers: 'unknown' }],
  [
    { fileOpen: false, fileLayers: null },
    { file: 'none', file_layers: 'none' },
  ],
  [{ filesOpened: 3 }, { files_opened: '2-to-3' }],
  [{ filesOpened: 10 }, { files_opened: '10-or-more' }],
  [{ closedFilesInMemory: 4 }, { closed_files_in_memory: '4-to-9' }],
  [{ textCoreMb: 1024 }, { text_core_memory: 'over-1gb' }],
])('names a state by its size only: %o', (state, tags) => {
  expect(
    describeWebContentLoss({
      ...incident,
      pageState: { ...pageState, ...state },
    }),
  ).toMatchObject(tags);
});

it('keeps a report whose reason it does not know', () => {
  expect(
    describeWebContentLoss({ ...incident, reason: 'CUSTOMER_SECRET' }),
  ).toMatchObject({ termination_reason: 'unknown', losses: '3-or-more' });
});

it('refuses tags that name no loss', () => {
  expect(
    readWebContentLoss({ termination_reason: 'secret', losses: '1' }),
  ).toBeUndefined();
});
