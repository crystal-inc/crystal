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
  exception?: {
    values: {
      type: string;
      value: '[redacted]';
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
            value: '[redacted]' as const,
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
