// @vitest-environment node
/** Runs the real script against a `gh` that answers from files and notes every write. */
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = resolve(import.meta.dirname, '../../cli/postComment.sh');
const MARKER = '<!-- perf-bot -->';
const GH = `#!/usr/bin/env bash
case "$*" in
  *--method*) [ -e "$FAKE/refuse" ] && exit 1; echo "$*" >> "$FAKE/writes" ;;
  *issues/7/comments*) cat "$FAKE/comments" ;;
  *pulls/7*) cat "$FAKE/pull" ;;
  *) exit 1 ;;
esac
`;

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'perf-post-'));
  writeFileSync(join(dir, 'gh'), GH);
  chmodSync(join(dir, 'gh'), 0o755);
  writeFileSync(join(dir, 'comments'), '');
  writeFileSync(join(dir, 'pull'), 'open abc\n');
  writeFileSync(join(dir, 'comment.md'), `${MARKER}\n\n## Performance\n`);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function post(env: Record<string, string> = {}) {
  const { status, stdout } = spawnSync(
    'bash',
    [
      '-c',
      'PATH="$FAKE:$PATH" exec bash "$0" "$1"',
      SCRIPT,
      join(dir, 'comment.md'),
    ],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        FAKE: dir,
        REPO: 'o/r',
        PR: '7',
        ...env,
      },
    },
  );
  const writes = join(dir, 'writes');
  return {
    status,
    stdout,
    writes: existsSync(writes) ? readFileSync(writes, 'utf8') : '',
  };
}

const comment = (id: number, login: string, body: string) =>
  `${JSON.stringify({ id, user: { login }, body })}\n`;

describe('postComment.sh', () => {
  it('posts the first comment', () => {
    expect(post().writes).toContain(
      '--method POST repos/o/r/issues/7/comments',
    );
  });

  it('updates its own comment, not one that copied the marker', () => {
    writeFileSync(
      join(dir, 'comments'),
      comment(1, 'someone', MARKER) +
        comment(2, 'github-actions[bot]', '<!-- perf-timing-bot -->') +
        comment(3, 'github-actions[bot]', `${MARKER}\nold`),
    );
    const { writes } = post();
    expect(writes).toContain('--method PATCH repos/o/r/issues/comments/3');
    expect(writes).not.toContain('POST');
  });

  it('posts while the pull request is at the measured commit', () => {
    expect(post({ HEAD_SHA: 'abc' }).writes).toContain('POST');
  });

  it.each(['open def', 'closed abc'])(
    'writes nothing once it is %s',
    (pull) => {
      writeFileSync(join(dir, 'pull'), `${pull}\n`);
      expect(post({ HEAD_SHA: 'abc' })).toMatchObject({
        status: 0,
        writes: '',
      });
    },
  );

  it('fails with an error when GitHub refuses the comment', () => {
    writeFileSync(join(dir, 'refuse'), '');
    const { status, stdout } = post();
    expect(status).toBe(1);
    expect(stdout).toContain('::error title=perf comment not posted::');
  });
});
