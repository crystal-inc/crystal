import type {
  CodeOpenHost,
  CodeOpenStatus,
  CodeOpenSummary,
} from '@repo/product/platform';

/**
 * FIRST INTEGRATION: the service that opens a code project is a separate local process on a fixed
 * loopback port. The app offers the action only while that process answers.
 */
const SERVICE = 'http://localhost:4590';

export class CodeOpenError extends Error {
  /** Shown to the person as written. */
  readonly userMessage: string;
  constructor(message: string) {
    super(message);
    this.name = 'CodeOpenError';
    this.userMessage = message;
  }
}

/** Any program may hold the port, so an answer counts only when it is this service's own status. */
async function status(signal?: AbortSignal): Promise<CodeOpenStatus | null> {
  try {
    const response = await fetch(`${SERVICE}/status`, { signal });
    const answer: unknown = response.ok ? await response.json() : null;
    return isStatus(answer) ? answer : null;
  } catch {
    return null;
  }
}

function isStatus(value: unknown): value is CodeOpenStatus {
  if (typeof value !== 'object' || value === null) return false;
  const status = value as Partial<Record<keyof CodeOpenStatus, unknown>>;
  return (
    typeof status.busy === 'boolean' &&
    typeof status.step === 'string' &&
    typeof status.seconds === 'number' &&
    (status.project === null || typeof status.project === 'string')
  );
}

const open: CodeOpenHost['open'] = async (signal) => {
  let response: Response;
  try {
    response = await fetch(`${SERVICE}/open`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
      signal,
    });
  } catch {
    throw new CodeOpenError('The code project service is not running.');
  }
  const type = response.headers.get('content-type') ?? '';
  if (type.includes('application/json')) {
    const body = (await response.json()) as {
      cancelled?: boolean;
      message?: string;
    };
    if (response.ok && body.cancelled) return null;
    throw new CodeOpenError(
      body.message ?? 'The code project could not be opened.',
    );
  }
  if (!response.ok)
    throw new CodeOpenError('The code project could not be opened.');
  const summary = parseSummary(response.headers.get('x-code-open'));
  const bytes = await response.arrayBuffer();
  return {
    file: new File([bytes], `${summary.name}.crystal`, {
      type: 'application/zip',
    }),
    summary,
  };
};

export const codeOpenHost: CodeOpenHost = { status, open };

export function parseSummary(header: string | null): CodeOpenSummary {
  let value: Partial<CodeOpenSummary> = {};
  try {
    value = JSON.parse(
      decodeURIComponent(header ?? ''),
    ) as Partial<CodeOpenSummary>;
  } catch {
    // An answer without a readable summary still carries the document.
  }
  const count = (input: unknown) =>
    typeof input === 'number' && Number.isFinite(input) && input >= 0
      ? input
      : 0;
  return {
    name:
      typeof value.name === 'string' && value.name
        ? value.name
        : 'Code project',
    technology: typeof value.technology === 'string' ? value.technology : '',
    screens: count(value.screens),
    found: count(value.found),
    opened: count(value.opened),
    left: count(value.left),
    layers: count(value.layers),
    seconds: count(value.seconds),
  };
}
