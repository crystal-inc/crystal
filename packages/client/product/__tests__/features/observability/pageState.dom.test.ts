import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  observeOpenFile,
  PAGE_STATE_INTERVAL_MS,
  readPageState,
  watchPageState,
} from '@/features/observability/pageState';
import { AGENT_WORK_LINGER_MS } from '@/shared/agent-work/agentWork';
import type { ClientHost } from '@/platform/ClientHost';

type Host = NonNullable<ClientHost['nativeDiagnostics']>;
type State = ReturnType<typeof readPageState>;

const told: State[] = [];
const host = {
  reportPageState: async (read: () => State) => {
    told.push(read());
  },
} as Partial<Host> as Host;
let visibility: DocumentVisibilityState = 'visible';
const loaded = (count: number | undefined) => ({
  isSceneGraphLoaded: true,
  sceneGraph: { getNodeCount: () => count },
});
const notLoaded = {
  isSceneGraphLoaded: false,
  get sceneGraph(): never {
    throw new Error('Looking at a page must not load it');
  },
};
const file = (...pages: ReturnType<typeof loaded>[]) => ({
  ydoc: {},
  getPages: () => pages,
});

beforeEach(() => {
  vi.useFakeTimers();
  told.length = 0;
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(
    () => visibility,
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('tells the shell at once what changes, and the rest periodically', () => {
  const stop = watchPageState(host);
  expect(told).toHaveLength(1);
  expect(told[0]).toMatchObject({ inSight: true, fileOpen: false });

  let layers = 5;
  const release = observeOpenFile({
    ydoc: {},
    getPages: () => [loaded(layers), notLoaded, loaded(7)],
  });
  expect(told.at(-1)).toMatchObject({ fileOpen: true, fileLayers: 12 });

  layers = 100;
  expect(told).toHaveLength(2);
  vi.advanceTimersByTime(PAGE_STATE_INTERVAL_MS);
  expect(told).toHaveLength(3);
  expect(told.at(-1)).toMatchObject({ fileLayers: 107 });

  visibility = 'hidden';
  document.dispatchEvent(new Event('visibilitychange'));
  expect(told.at(-1)).toMatchObject({ inSight: false });

  release();
  expect(told.at(-1)).toMatchObject({ fileOpen: false, fileLayers: null });

  stop();
  const count = told.length;
  vi.advanceTimersByTime(PAGE_STATE_INTERVAL_MS * 3);
  document.dispatchEvent(new Event('visibilitychange'));
  observeOpenFile(file())();
  expect(told).toHaveLength(count);
});

it('counts openings, and closed files that are still in memory', () => {
  const before = readPageState().filesOpened;
  const first = file(loaded(1));
  const closeFirst = observeOpenFile(first);
  const held = readPageState().closedFilesInMemory;
  closeFirst();
  closeFirst();
  expect(readPageState().closedFilesInMemory).toBe(held + 1);
  // The same file again is an opening, and no longer a closed file.
  const closeAgain = observeOpenFile(first);
  expect(readPageState()).toMatchObject({
    filesOpened: before + 2,
    closedFilesInMemory: held,
  });
  closeAgain();
});

it('forgets a closed file even while its release is kept', () => {
  const release = observeOpenFile(file(loaded(1)));
  const next = observeOpenFile(file(loaded(2)));
  // A late release of the earlier view leaves the one on screen.
  release();
  expect(readPageState()).toMatchObject({ fileOpen: true, fileLayers: 2 });
  next();
});

it('says so when the number of layers cannot be read without a walk', () => {
  const release = observeOpenFile(file(loaded(undefined)));
  expect(readPageState()).toMatchObject({ fileOpen: true, fileLayers: null });
  release();
});

it('looks more often than an agent counts as working after its last call', () => {
  expect(PAGE_STATE_INTERVAL_MS).toBeLessThan(AGENT_WORK_LINGER_MS);
});

it('never keeps a file from opening or closing', () => {
  let told = 0;
  const fails = {
    reportPageState: () => {
      told += 1;
      if (told > 1) throw new Error();
      return Promise.resolve();
    },
  } as Partial<Host> as Host;
  const stop = watchPageState(fails);
  const release = observeOpenFile(file(loaded(1)));
  expect(told).toBe(2);
  expect(release).not.toThrow();
  expect(told).toBe(3);
  stop();
});

it('is not needed by a shell that cannot keep it', () => {
  watchPageState({} as Host)();
  const refused = { reportPageState: () => Promise.reject(new Error()) };
  watchPageState(refused as Partial<Host> as Host)();
});
