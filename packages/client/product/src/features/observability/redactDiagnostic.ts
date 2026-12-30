import {
  readDiagnosticOrigin,
  type DiagnosticOrigin,
} from './diagnosticOrigin';
import { readWebContentLoss, type WebContentLoss } from './webContentLoss';

/** Diagnostic metadata only. Raw messages, source context, variables and customer URLs never cross this boundary. */
export interface SafeDiagnostic {
  type: undefined;
  event_id: string;
  timestamp?: number;
  platform: 'javascript';
  level: 'error';
  release?: string;
  environment?: string;
  user?: { id: string };
  tags?: DiagnosticOrigin | WebContentLoss;
  fingerprint?: string[];
  exception?: {
    values: {
      type: string;
      value: '[redacted]' | `reason: ${WebContentLoss['termination_reason']}`;
      stacktrace: {
        frames: {
          filename: string;
          lineno?: number;
          colno?: number;
          in_app: true;
        }[];
      };
    }[];
  };
  debug_meta?: {
    images: { type: 'sourcemap'; code_file: string; debug_id: string }[];
  };
}
const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};
function bundleFile(value: unknown, appOrigin: string): string | undefined {
  if (typeof value !== 'string') return;
  try {
    const url = new URL(value);
    const app = new URL(appOrigin);
    if (
      !(url.protocol === 'app:' && url.host === '') &&
      (url.protocol !== app.protocol || url.host !== app.host)
    )
      return;
    if (
      !/^\/(?:assets|src)\/[a-zA-Z0-9_./-]+\.(?:[cm]?js|tsx?)$/.test(
        url.pathname,
      )
    )
      return;
    if (url.pathname.split('/').some((part) => part === '..')) return;
    return `app://${url.pathname}`;
  } catch {
    return;
  }
}
const coordinate = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? value
    : undefined;
export function redactDiagnostic(
  input: unknown,
  release: string | undefined,
  appOrigin: string,
  environment?: string,
): SafeDiagnostic {
  const event = record(input);
  const exception = record(event.exception);
  const user = record(event.user);
  const images = record(event.debug_meta).images;
  const origin = readDiagnosticOrigin(record(event.tags));
  const loss = origin ? undefined : readWebContentLoss(record(event.tags));
  const tags = origin ?? loss;
  const reported = record(
    Array.isArray(exception.values) ? exception.values[0] : undefined,
  );
  // A thrown value without a stack gets the reporter's own stack from the SDK, so
  // Sentry would group every such error as one. A real stack groups by itself.
  const synthetic = record(reported.mechanism).synthetic === true;
  const safeImages = (Array.isArray(images) ? images : [])
    .flatMap((value) => {
      const image = record(value);
      const code_file = bundleFile(image.code_file, appOrigin);
      return code_file &&
        typeof image.debug_id === 'string' &&
        /^[a-f0-9-]{36}$/i.test(image.debug_id)
        ? [{ type: 'sourcemap' as const, code_file, debug_id: image.debug_id }]
        : [];
    })
    .slice(0, 32);
  return {
    type: undefined,
    event_id:
      typeof event.event_id === 'string' &&
      /^[a-f0-9]{32}$/i.test(event.event_id)
        ? event.event_id
        : crypto.randomUUID().replaceAll('-', ''),
    ...(typeof event.timestamp === 'number' && Number.isFinite(event.timestamp)
      ? { timestamp: event.timestamp }
      : {}),
    platform: 'javascript',
    level: 'error',
    ...(release ? { release: release.slice(0, 128) } : {}),
    ...(environment ? { environment: environment.slice(0, 64) } : {}),
    ...(typeof user.id === 'string' && user.id.length <= 512
      ? { user: { id: user.id } }
      : {}),
    ...(tags ? { tags } : {}),
    ...(origin && synthetic
      ? {
          fingerprint: [
            '{{ default }}',
            origin.error_code,
            origin.thrown_value,
            ...(origin.thrown_detail ? [origin.thrown_detail] : []),
            ...(origin.native_command ? [origin.native_command] : []),
          ],
        }
      : {}),
    exception: {
      values: (Array.isArray(exception.values) ? exception.values : [{}])
        .slice(0, 5)
        .map((value) => {
          const item = record(value);
          const stack = record(item.stacktrace);
          return {
            type:
              typeof item.type === 'string' &&
              /^(?:Error|TypeError|RangeError|ReferenceError|SyntaxError|URIError|EvalError|AggregateError|WebContentProcessTerminated|WebContentMemoryLimitExceeded)$/.test(
                item.type,
              )
                ? item.type
                : 'Error',
            // The shell reports a lost page itself, so its reason is a fixed code.
            value: loss
              ? (`reason: ${loss.termination_reason}` as const)
              : ('[redacted]' as const),
            stacktrace: {
              frames: (Array.isArray(stack.frames) ? stack.frames : [])
                .flatMap((value) => {
                  const frame = record(value);
                  const filename = bundleFile(frame.filename, appOrigin);
                  if (!filename) return [];
                  const lineno = coordinate(frame.lineno);
                  const colno = coordinate(frame.colno);
                  return [
                    {
                      filename,
                      ...(lineno !== undefined ? { lineno } : {}),
                      ...(colno !== undefined ? { colno } : {}),
                      in_app: true as const,
                    },
                  ];
                })
                .slice(-50),
            },
          };
        }),
    },
    ...(safeImages.length ? { debug_meta: { images: safeImages } } : {}),
  };
}
