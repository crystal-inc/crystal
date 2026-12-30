import type { ClientHost } from '@/platform/ClientHost';
import { AGE_BUCKETS, ageBucket } from './ageBucket';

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
  page_memory: [
    'under-512mb',
    'under-1gb',
    'under-2gb',
    'under-4gb',
    'under-8gb',
    'over-8gb',
  ],
  /** How short of memory the whole computer was. */
  memory_pressure: ['normal', 'warning', 'critical'],
  /** Pages lost since the app started, this one included. */
  losses: ['1', '2', '3-or-more'],
  recovery: ['reload', 'start-screen'],
  /** From the loss to a page that could send this report. */
  recovered_after: AGE_BUCKETS,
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

function memoryBucket(megabytes: number): Codes['page_memory'][number] {
  if (megabytes < 512) return 'under-512mb';
  if (megabytes < 1024) return 'under-1gb';
  if (megabytes < 2048) return 'under-2gb';
  if (megabytes < 4096) return 'under-4gb';
  return megabytes < 8192 ? 'under-8gb' : 'over-8gb';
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
