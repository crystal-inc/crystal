/**
 * The local service that opens a code project: the app
 * asks it for a project, it shows the system's folder dialog, reads and runs the project's code
 * without the project's own server, and answers with the screens as a `.crystal` file.
 *
 * FIRST INTEGRATION: the service is a separate local process on a fixed loopback port. The app
 * offers the action only while that process answers.
 */
const SERVICE = 'http://localhost:4590';

export interface CodeOpenSummary {
  readonly name: string;
  readonly technology: string;
  /** Screens in the returned document. */
  readonly screens: number;
  /** Screens the project declares. */
  readonly found: number;
  /** Screens whose own component drew. */
  readonly opened: number;
  /** Opened screens left out of this document because it would be too large. */
  readonly left: number;
  readonly layers: number;
  readonly seconds: number;
}

export interface CodeOpenStatus {
  readonly busy: boolean;
  readonly step: string;
  readonly project: string | null;
  readonly seconds: number;
}

export interface OpenedCodeProject {
  readonly file: File;
  readonly summary: CodeOpenSummary;
}

export class CodeOpenError extends Error {
  /** Shown to the person as written. */
  readonly userMessage: string;
  constructor(message: string) {
    super(message);
    this.name = 'CodeOpenError';
    this.userMessage = message;
  }
}

export async function codeOpenAvailable(
  signal?: AbortSignal,
): Promise<boolean> {
  try {
    const response = await fetch(`${SERVICE}/health`, { signal });
    return response.ok;
  } catch {
    return false;
  }
}

export async function codeOpenStatus(
  signal?: AbortSignal,
): Promise<CodeOpenStatus | null> {
  try {
    const response = await fetch(`${SERVICE}/status`, { signal });
    return response.ok ? ((await response.json()) as CodeOpenStatus) : null;
  } catch {
    return null;
  }
}

/** `null` when the person closed the folder dialog. */
export async function openCodeProject(
  signal?: AbortSignal,
): Promise<OpenedCodeProject | null> {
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
}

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
