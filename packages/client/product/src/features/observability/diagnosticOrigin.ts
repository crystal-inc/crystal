import { NATIVE_COMMANDS, type NativeCommand } from './nativeCommands';

/**
 * What a diagnostic may say about an error besides its stack: fixed codes only,
 * never text the thrown value holds. Each list is the whole vocabulary.
 */
const ERROR_CODES = ['react', 'unhandled-js', 'unhandled-promise'] as const;
const THROWN_VALUES = [
  'error',
  'dom-exception',
  'event',
  'object',
  'string',
  'empty',
  'other',
] as const;
const DOM_EXCEPTION_NAMES = [
  'AbortError',
  'ConstraintError',
  'DataCloneError',
  'DataError',
  'EncodingError',
  'InvalidAccessError',
  'InvalidStateError',
  'NetworkError',
  'NotAllowedError',
  'NotFoundError',
  'NotReadableError',
  'NotSupportedError',
  'OperationError',
  'QuotaExceededError',
  'ReadOnlyError',
  'SecurityError',
  'SyntaxError',
  'TimeoutError',
  'TransactionInactiveError',
  'UnknownError',
  'VersionError',
] as const;
const THROWN_DETAILS = [
  ...DOM_EXCEPTION_NAMES,
  /** Window errors the browser raises itself, with no error object. */
  'resize-observer-loop',
  'cross-origin-script',
  /** Rejections of the desktop shell's commands, by the shape they serialize to. */
  'library-command',
  'kind-command',
] as const;
/** How long the page had been running: startup, or work well after it. */
const PAGE_AGES = [
  'under-10s',
  'under-1m',
  'under-10m',
  'under-1h',
  'over-1h',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];
export type ThrownDetail = (typeof THROWN_DETAILS)[number];
/** Sentry tags, limited to the fixed codes above. */
export type DiagnosticOrigin = {
  error_code: ErrorCode;
  thrown_value: (typeof THROWN_VALUES)[number];
  thrown_detail?: ThrownDetail;
  /** The desktop command that rejected with the thrown value. */
  native_command?: NativeCommand;
  page_age: (typeof PAGE_AGES)[number];
};

function thrownValue(value: unknown): DiagnosticOrigin['thrown_value'] {
  if (value === null || value === undefined) return 'empty';
  if (typeof value === 'string') return 'string';
  if (typeof value !== 'object') return 'other';
  if (value instanceof DOMException) return 'dom-exception';
  if (value instanceof Error) return 'error';
  if (value instanceof Event) return 'event';
  return 'object';
}

function thrownDetail(value: unknown): ThrownDetail | undefined {
  if (value instanceof DOMException)
    return DOM_EXCEPTION_NAMES.find((name) => name === value.name);
  if (thrownValue(value) !== 'object') return;
  const { code, outcome, kind } = value as Record<string, unknown>;
  if (
    typeof code === 'string' &&
    (outcome === 'unknown' || outcome === 'not-committed')
  )
    return 'library-command';
  return typeof kind === 'string' ? 'kind-command' : undefined;
}

/** Names a window error the browser reports with a message but no error object. */
export function windowErrorDetail(event: ErrorEvent): ThrownDetail | undefined {
  // A plain `Event('error')` sent to the window has neither field.
  const message: unknown = event.message;
  if (event.error || typeof message !== 'string') return;
  if (message.startsWith('ResizeObserver loop')) return 'resize-observer-loop';
  if (message.startsWith('Script error')) return 'cross-origin-script';
  return;
}

const nativeCommand = (value: unknown): NativeCommand | undefined =>
  NATIVE_COMMANDS.find((command) => command === value);

function pageAge(elapsedMs: number): DiagnosticOrigin['page_age'] {
  if (elapsedMs < 10_000) return 'under-10s';
  if (elapsedMs < 60_000) return 'under-1m';
  if (elapsedMs < 600_000) return 'under-10m';
  return elapsedMs < 3_600_000 ? 'under-1h' : 'over-1h';
}

export function describeDiagnosticOrigin(
  error: unknown,
  error_code: ErrorCode,
  detail: ThrownDetail | undefined = thrownDetail(error),
  rejectedBy?: string,
): DiagnosticOrigin {
  const native_command = nativeCommand(rejectedBy);
  return {
    error_code,
    thrown_value: thrownValue(error),
    ...(detail ? { thrown_detail: detail } : {}),
    ...(native_command ? { native_command } : {}),
    page_age: pageAge(performance.now()),
  };
}

/** Reads an origin from untrusted event tags; anything but a fixed code is refused. */
export function readDiagnosticOrigin(
  tags: Record<string, unknown>,
): DiagnosticOrigin | undefined {
  const error_code = ERROR_CODES.find((code) => code === tags.error_code);
  const thrown_value = THROWN_VALUES.find((kind) => kind === tags.thrown_value);
  const thrown_detail = THROWN_DETAILS.find(
    (detail) => detail === tags.thrown_detail,
  );
  const native_command = nativeCommand(tags.native_command);
  const page_age = PAGE_AGES.find((age) => age === tags.page_age);
  if (!error_code || !thrown_value || !page_age) return;
  return {
    error_code,
    thrown_value,
    ...(thrown_detail ? { thrown_detail } : {}),
    ...(native_command ? { native_command } : {}),
    page_age,
  };
}
