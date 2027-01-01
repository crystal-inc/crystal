import type { ClientHost } from '@/platform/ClientHost';
import { AGE_BUCKETS, ageBucket } from './ageBucket';

/** Finer around the sizes WebKit ends a page at: about 4, 8 and 16 GB. */
const MEMORY_BUCKETS = [
  'under-512mb',
  'under-1gb',
  'under-2gb',
  'under-3gb',
  'under-4gb',
  'under-5gb',
  'under-7gb',
  'under-8gb',
  'under-9gb',
  'under-15gb',
  'under-17gb',
  'over-17gb',
] as const;
const FILE_COUNTS = ['0', '1', '2-to-3', '4-to-9', '10-or-more'] as const;

/**
 * What a report may say about an editor page whose process ended: fixed codes
 * only. Each list is the whole vocabulary. The desktop shell
 * (`web_content/evidence.rs`) writes the same codes.
 */
const CODES = {
  termination_reason: [
    /** Also a process the system ended: macOS doesn't tell the two apart. */
    'crash',
    'memory-limit',
    'cpu-limit',
    'unresponsive',
    'killed',
    'launch-failed',
    'unknown',
  ],
  shell_platform: ['macos', 'windows', 'linux'],
  window_state: ['focused', 'unfocused', 'minimized', 'hidden'],
  app_age: AGE_BUCKETS,
  page_age: AGE_BUCKETS,
  /** The page process's size, measured up to ten seconds before it ended. */
  page_memory: MEMORY_BUCKETS,
  /** How short of memory the whole computer was. */
  memory_pressure: ['normal', 'warning', 'critical'],
  /** Pages lost since the app started, this one included. */
  losses: ['1', '2', '3-or-more'],
  recovery: ['reload', 'start-screen'],
  /** From the loss to a page that could send this report. */
  recovered_after: AGE_BUCKETS,
  /**
   * WebKit ends a page in sight at about 8 GB, or 16 GB on a computer with more
   * than 16 GB of memory, and one out of sight for 8 minutes at about 4 GB.
   */
  computer_memory: ['up-to-16gb', 'over-16gb', 'unknown'],
  out_of_sight: [
    'in-sight',
    'under-1m',
    'under-8m',
    'under-10m',
    'under-1h',
    'over-1h',
    'unknown',
  ],
  /** What the page last told of itself, and how long before it ended. */
  page_state_age: [...AGE_BUCKETS, 'unknown'],
  file: ['open', 'none', 'unknown'],
  /** Layers of the open file's loaded pages. */
  file_layers: [
    'none',
    'under-1k',
    'under-5k',
    'under-10k',
    'under-25k',
    'under-50k',
    'under-100k',
    'over-100k',
    'unknown',
  ],
  /** Files the editor opened since the page loaded, the open one included. */
  files_opened: [...FILE_COUNTS, 'unknown'],
  /** Closed files whose memory was not reclaimed when last looked at. */
  closed_files_in_memory: [...FILE_COUNTS, 'unknown'],
  agent: ['working', 'idle', 'unknown'],
  /** WebAssembly heaps of the text cores, with the fonts copied into them. */
  text_core_memory: [
    'under-64mb',
    'under-256mb',
    'under-1gb',
    'over-1gb',
    'unknown',
  ],
  /** A worker rebuilding a journal holds a second copy of the document. */
  journal_checkpoint: ['running', 'idle', 'unknown'],
} as const;

type Codes = typeof CODES;
/** Sentry tags, limited to the fixed codes above. */
export type WebContentLoss = {
  termination_reason: Codes['termination_reason'][number];
} & { [Tag in keyof Codes]?: Codes[Tag][number] };

type Incident = NonNullable<
  Awaited<
    ReturnType<
      NonNullable<
        NonNullable<ClientHost['nativeDiagnostics']>['syncWebContentDiagnostic']
      >
    >
  >
>;

/** The first code whose limit is above `value`; the last one has none. */
function bucket(
  value: number,
  codes: readonly string[],
  limits: readonly number[],
): string | undefined {
  const index = limits.findIndex((limit) => value < limit);
  return codes[index === -1 ? limits.length : index];
}

const GB = 1024;
const memoryBucket = (megabytes: number) =>
  bucket(
    megabytes,
    MEMORY_BUCKETS,
    [0.5, 1, 2, 3, 4, 5, 7, 8, 9, 15, 17].map((limit) => limit * GB),
  );
const fileCount = (files: number) => bucket(files, FILE_COUNTS, [1, 2, 4, 10]);
const layerBucket = (layers: number) =>
  bucket(
    layers,
    CODES.file_layers,
    [1, 1_000, 5_000, 10_000, 25_000, 50_000, 100_000],
  );
const MINUTE = 60_000;
const outOfSightBucket = (elapsedMs: number) =>
  bucket(elapsedMs, CODES.out_of_sight, [
    1,
    MINUTE,
    8 * MINUTE,
    10 * MINUTE,
    60 * MINUTE,
  ]);

/** Every tag is present: a state the page never told reads `unknown`. */
function describePageState(incident: Incident) {
  const { pageState: state, largeMemory, outOfSightMs } = incident;
  return {
    computer_memory:
      largeMemory === null
        ? 'unknown'
        : largeMemory
          ? 'over-16gb'
          : 'up-to-16gb',
    out_of_sight:
      outOfSightMs === null ? 'unknown' : outOfSightBucket(outOfSightMs),
    ...(state
      ? {
          page_state_age: ageBucket(state.ageMs),
          file: state.fileOpen ? 'open' : 'none',
          file_layers: !state.fileOpen
            ? 'none'
            : state.fileLayers === null
              ? 'unknown'
              : layerBucket(state.fileLayers),
          files_opened: fileCount(state.filesOpened),
          closed_files_in_memory: fileCount(state.closedFilesInMemory),
          agent: state.agentWorking ? 'working' : 'idle',
          text_core_memory: bucket(state.textCoreMb, CODES.text_core_memory, [
            64,
            256,
            GB,
          ]),
          journal_checkpoint: state.checkpointRunning ? 'running' : 'idle',
        }
      : {
          page_state_age: 'unknown',
          file: 'unknown',
          file_layers: 'unknown',
          files_opened: 'unknown',
          closed_files_in_memory: 'unknown',
          agent: 'unknown',
          text_core_memory: 'unknown',
          journal_checkpoint: 'unknown',
        }),
  };
}

/** Turns what the shell observed into tags; a code this page doesn't know is left out. */
export function describeWebContentLoss(incident: Incident): WebContentLoss {
  const { pageAgeMs, pageMemoryMb, losses } = incident;
  const tags = {
    termination_reason: incident.reason,
    shell_platform: incident.platform,
    window_state: incident.windowState,
    app_age: ageBucket(incident.appAgeMs),
    page_age: pageAgeMs === null ? null : ageBucket(pageAgeMs),
    page_memory: pageMemoryMb === null ? null : memoryBucket(pageMemoryMb),
    memory_pressure: incident.memoryPressure,
    losses: losses < 3 ? String(losses) : '3-or-more',
    recovery: incident.recovery,
    recovered_after: ageBucket(incident.recoveredAfterMs),
    ...describePageState(incident),
  };
  // A reason newer than this list must not cost the report the rest.
  return (
    readWebContentLoss(tags) ?? {
      ...readWebContentLoss({ ...tags, termination_reason: 'unknown' }),
      termination_reason: 'unknown',
    }
  );
}

/** Reads a loss from untrusted event tags; anything but a fixed code is refused. */
export function readWebContentLoss(
  tags: Record<string, unknown>,
): WebContentLoss | undefined {
  const known = Object.fromEntries(
    Object.entries(CODES).flatMap(([tag, codes]) => {
      const code = codes.find((value) => value === tags[tag]);
      return code ? [[tag, code]] : [];
    }),
  ) as Partial<WebContentLoss>;
  const { termination_reason } = known;
  return termination_reason ? { ...known, termination_reason } : undefined;
}
