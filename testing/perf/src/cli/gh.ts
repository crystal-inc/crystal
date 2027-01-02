/** The CLIs' one way to the GitHub API: `gh api`, with the credential `gh` finds itself. */
import { spawnSync } from 'node:child_process';

const MAX_RESPONSE_BYTES = 64 * 1024 * 1024;

/** `-f body=<markdown>` can be tens of KB, never let a failure message
 *  (which rides a `::warning::` annotation) inline the whole comment body. */
function redactArg(arg: string): string {
  return arg.startsWith('body=')
    ? `body=<${arg.length - 5} chars omitted>`
    : arg;
}

/** `spawnSync` (not `execFileSync`) so a failing `gh` call's stderr is
 *  captured for the thrown error rather than only its exit code. */
export function runGhBytes(args: string[]): Buffer {
  const result = spawnSync('gh', args, { maxBuffer: MAX_RESPONSE_BYTES });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const shown = args.map(redactArg).join(' ');
    throw new Error(
      `gh ${shown} exited ${result.status}: ${result.stderr.toString('utf8').trim()}`,
    );
  }
  return result.stdout;
}

export function runGh(args: string[]): string {
  return runGhBytes(args).toString('utf8');
}

/** `gh api --paginate` runs `--jq` once PER PAGE (R-2): a projecting filter
 *  like `.[].number` or `.[] | {id,body}` therefore already emits one JSON
 *  value per line across every page with no further slurping needed. */
export function ghApiLines(path: string, jqFilter: string): unknown[] {
  return runGh(['api', path, '--paginate', '--jq', jqFilter])
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as unknown);
}

export function repoSlug(): string {
  const repo = process.env.GITHUB_REPOSITORY;
  if (!repo)
    throw new Error(
      'GITHUB_REPOSITORY is not set: cannot address the GitHub API',
    );
  return repo;
}
