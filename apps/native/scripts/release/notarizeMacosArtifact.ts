import { reportReleaseStep } from './releaseProgress.ts';
import { execFile } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';

export interface AppleToolRequest {
  readonly args: readonly string[];
  readonly timeoutMs: number;
}
export interface AppleToolResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}
interface Dependencies {
  readonly execute?: (request: AppleToolRequest) => Promise<AppleToolResult>;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly now?: () => number;
  readonly sleep?: (milliseconds: number) => Promise<void>;
  readonly report?: (message: string) => void;
}
type Operation = 'submit' | 'wait' | 'info' | 'staple' | 'validate';
const responseSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(['Accepted', 'In Progress', 'Invalid', 'Rejected']).optional(),
});
const backoffs = [5000, 15000, 30000];
const waitLimitMs = 30 * 60 * 1000;

/** Apple credentials stay in child arguments; no child stream or raw error is inherited. */
export function captureAppleTool(
  request: AppleToolRequest,
): Promise<AppleToolResult> {
  return new Promise((done) => {
    execFile(
      '/usr/bin/xcrun',
      request.args,
      {
        encoding: 'utf8',
        timeout: request.timeoutMs,
        maxBuffer: 1024 * 1024,
      },
      (error, stdout, stderr) => {
        const code =
          error === null
            ? 0
            : typeof error.code === 'number'
              ? error.code
              : error.code === 'ENOENT'
                ? 127
                : 1;
        done({ code, stdout, stderr });
      },
    );
  });
}

/** Keep one Apple submission through transport recovery, then attach and verify its ticket. */
export async function notarizeAndStapleMacosArtifact(
  input: Readonly<{
    uploadPath: string;
    staplePath: string;
    artifact: 'app' | 'dmg';
  }>,
  dependencies: Dependencies = {},
): Promise<void> {
  const execute = dependencies.execute ?? captureAppleTool;
  const now = dependencies.now ?? Date.now;
  const pause = dependencies.sleep ?? sleep;
  const report = dependencies.report ?? console.log;
  const env = dependencies.env ?? process.env;
  const fail = (operation: Operation, code: number): never => {
    throw new Error(
      `Apple notarization failed: artifact=${input.artifact} operation=${operation} exit=${code}`,
    );
  };
  if (!env.APPLE_ID || !env.APPLE_PASSWORD || !env.APPLE_TEAM_ID)
    fail('submit', 1);
  const auth = [
    '--apple-id',
    env.APPLE_ID!,
    '--password',
    env.APPLE_PASSWORD!,
    '--team-id',
    env.APPLE_TEAM_ID!,
  ];
  let id: string | undefined = undefined;
  const invoke = async (
    operation: Operation,
    args: readonly string[],
    timeoutMs: number,
    attempt: number,
  ) => {
    const phase = `${input.artifact}-${operation}` as const;
    reportReleaseStep(phase, 'started', report);
    const captured = await execute({ args, timeoutMs }).catch(() => ({
      code: 1,
      stdout: '',
      stderr: '',
    }));
    const code =
      Number.isInteger(captured.code) &&
      captured.code >= 0 &&
      captured.code <= 255
        ? captured.code
        : 1;
    reportReleaseStep(phase, code === 0 ? 'finished' : 'failed', report);
    report(
      `Apple notarization: artifact=${input.artifact} operation=${operation} attempt=${attempt} exit=${code}${id ? ` id=${id}` : ''}`,
    );
    return { ...captured, code };
  };
  const response = (operation: Operation, captured: AppleToolResult) => {
    let raw: unknown;
    try {
      raw = JSON.parse(captured.stdout);
    } catch {
      raw = undefined;
    }
    const parsed = responseSchema.safeParse(raw);
    if (!parsed.success) {
      if (
        captured.code === 0 ||
        (typeof raw === 'object' && raw !== null && 'id' in raw)
      )
        fail(operation, captured.code);
      return undefined;
    }
    if (id !== undefined && parsed.data.id.toLowerCase() !== id)
      fail(operation, captured.code);
    if (parsed.data.status === 'Invalid' || parsed.data.status === 'Rejected')
      fail(operation, captured.code);
    if (
      operation !== 'submit' &&
      parsed.data.status === undefined &&
      captured.code === 0
    )
      fail(operation, captured.code);
    return parsed.data;
  };
  const notaryArgs = (
    operation: 'submit' | 'wait' | 'info',
    target: string,
    extra: readonly string[] = [],
  ) => [
    'notarytool',
    operation,
    target,
    ...auth,
    '--output-format',
    'json',
    ...extra,
  ];

  const submitted = await invoke(
    'submit',
    notaryArgs('submit', input.uploadPath),
    waitLimitMs,
    1,
  );
  const acknowledgement =
    response('submit', submitted) ?? fail('submit', submitted.code);
  id = acknowledgement.id.toLowerCase();
  const deadline = now() + waitLimitMs;
  let attempt = 0;
  let lastWaitCode = 1;
  const remaining = () => {
    const milliseconds = deadline - now();
    if (milliseconds <= 0) fail('wait', lastWaitCode);
    return milliseconds;
  };
  while (true) {
    attempt++;
    const budget = remaining();
    const waited = await invoke(
      'wait',
      notaryArgs('wait', id, [
        '--timeout',
        `${Math.max(1, Math.ceil(budget / 1000))}s`,
      ]),
      budget,
      attempt,
    );
    lastWaitCode = waited.code;
    const status = response('wait', waited)?.status;
    if (status === 'Accepted') break;
    if (waited.code !== 0 && ![1, 68, 75].includes(waited.code))
      fail('wait', waited.code);
    if (waited.code !== 0) {
      const info = await invoke(
        'info',
        notaryArgs('info', id),
        Math.min(60000, remaining()),
        attempt,
      );
      if (response('info', info)?.status === 'Accepted') break;
      if (info.code !== 0 && ![1, 68, 75].includes(info.code))
        fail('info', info.code);
    }
    await pause(
      Math.min(
        backoffs[Math.min(attempt - 1, backoffs.length - 1)],
        remaining(),
      ),
    );
  }
  for (const operation of ['staple', 'validate'] as const) {
    for (let retry = 0; ; retry++) {
      const captured = await invoke(
        operation,
        ['stapler', operation, input.staplePath],
        60000,
        retry + 1,
      );
      if (captured.code === 0) break;
      // A missing record can also indicate changed code; retries never bypass validation.
      const missingRecord =
        operation === 'staple' &&
        captured.code === 65 &&
        /record not found/iu.test(`${captured.stdout}\n${captured.stderr}`);
      if (
        retry === backoffs.length ||
        (!missingRecord && ![1, 68, 75].includes(captured.code))
      )
        fail(operation, captured.code);
      await pause(backoffs[retry]);
    }
  }
}
