// @vitest-environment node
/** What a fork's run may say in a comment written with this repository's token: numbers only. */
import { describe, expect, it } from 'vitest';

import { serializeBaseline } from '../../src/ci/baselineStore';
import { COMMENT_MARKER, extractEmbeddedResults } from '../../src/ci/comment';
import {
  findMeasuredPullRequest,
  reportForkRun,
  type FinishedRun,
  type ForkReport,
  type ForkReportSources,
  type OpenPullRequest,
} from '../../src/ci/forkReport';
import { TIMING_MARKER } from '../../src/ci/timingComment';
import { MAX_RESULT_BYTES } from '../../src/ci/untrustedResults';
import { METRIC_LABELS } from '../../src/metrics/labels';
import type { MeasuredPerfResult } from '../../src/metrics/result';
import { PERF_HARNESS_VERSION } from '../../src/version';

const sha = (digit: string) => digit.repeat(40);
const HEAD = sha('a');
const FORK_ID = 77;
/** Newest first. The run was merged with the second, the third has a baseline. */
const HISTORY = [sha('1'), sha('2'), sha('3'), sha('4')];

const RUN: FinishedRun = {
  event: 'pull_request',
  path: '.github/workflows/perf-pr.yml',
  headSha: HEAD,
  headBranch: 'faster-pan',
  headRepository: { id: FORK_ID, owner: 'someone' },
};
const PR: OpenPullRequest = {
  number: 12,
  headSha: HEAD,
  headRepositoryId: FORK_ID,
  baseRef: 'main',
};

const record = (over: object = {}): MeasuredPerfResult => ({
  target: 'node-headless',
  scene: 'mixed-1506',
  script: 'marquee',
  phase: 'cold',
  metric: 'deltaBytes',
  label: METRIC_LABELS.deltaBytes,
  value: 100,
  unit: 'bytes',
  lowerIsBetter: true,
  unavailable: false,
  ...over,
});
const output = (results: unknown, over: object = {}) =>
  JSON.stringify({
    target: 'node-headless',
    harnessVersion: PERF_HARNESS_VERSION,
    results,
    ...over,
  });

type Files = Record<string, string>;

function sources(
  artifacts: Record<string, Files>,
  over: Partial<ForkReportSources> = {},
): ForkReportSources {
  return {
    run: () => RUN,
    openPullRequestsFrom: () => [PR],
    artifact: (name) => {
      const files = artifacts[name];
      return files ? (file) => files[file] ?? null : null;
    },
    history: () => HISTORY,
    hasBaseline: (commit) => commit === HISTORY[2],
    baseline: () =>
      serializeBaseline({
        sha: HISTORY[2]!,
        harnessVersion: PERF_HARNESS_VERSION,
        results: [record({ value: 80 })],
      }),
    ...over,
  };
}

const counters = (head: string, base = `${HISTORY[1]}\n`) => ({
  'perf-results': { 'head.json': head, 'measured-base.txt': base },
});

function commentOf(report: ForkReport): string {
  if (report.kind !== 'report') throw new Error(report.reason);
  expect(report.comments).toHaveLength(1);
  return report.comments[0]!.markdown;
}

const counterComment = (head: string, base?: string) =>
  commentOf(reportForkRun(sources(counters(head, base)), () => {}));

describe('a normal run', () => {
  it('gets the comment a team pull request gets', () => {
    const report = reportForkRun(sources(counters(output([record()]))));
    expect(report).toMatchObject({
      kind: 'report',
      pullRequest: 12,
      headSha: HEAD,
    });
    const markdown = commentOf(report);
    expect(markdown.startsWith(`${COMMENT_MARKER}\n`)).toBe(true);
    expect(markdown).toContain('**1 action got more expensive.**');
    expect(markdown).toContain('cold 80 → 100 +25.0%');
    expect(markdown).toContain(`Baseline \`${HISTORY[2]}\` is 1 commit back`);
    expect(extractEmbeddedResults(markdown)).toEqual([record()]);
  });

  it('renders the paired timing under its own marker', () => {
    const timing = (meanMs: number) =>
      output([], {
        timing: [
          {
            script: 'hover',
            scene: 'mixed-1506',
            iterations: 200,
            totalMs: 1,
            meanMs,
          },
        ],
      });
    const release = (elapsedMs: number) =>
      output([], {
        releaseTiming: [
          {
            script: 'drag-all',
            scene: 'mixed-15006',
            phase: 'cold',
            selectedCount: 10005,
            elapsedMs,
          },
        ],
      });
    const markdown = commentOf(
      reportForkRun(
        sources({
          'perf-timing-results': {
            'perf-timing-base.json': timing(1.23456),
            'perf-timing-head.json': timing(2),
            'perf-release-base.json': release(300.5),
            'perf-release-head.json': release(310),
          },
        }),
      ),
    );
    expect(markdown.startsWith(`${TIMING_MARKER}\n`)).toBe(true);
    expect(markdown).toContain('| hover · mixed-1506 | 1.235 | 2 |');
    expect(markdown).toContain('| mixed-15006 · cold | 10005 | 300.5 | 310 |');
    expect(markdown).toContain('Timing (200 runs per script and revision)');
  });
});

describe('hostile results', () => {
  const EVIL = '[click](https://evil.example) @everyone <img src=x> | `x`';

  it('never repeats a text the run wrote, even in a record that is otherwise right', () => {
    const markdown = counterComment(
      output(
        [
          record({ label: EVIL, unit: EVIL, target: EVIL, note: EVIL }),
          record({
            metric: 'dirtyNodes',
            value: null,
            unavailable: true,
            reason: EVIL,
          }),
        ],
        { pullRequest: 1, timing: [{ script: EVIL, totalMs: 1 }] },
      ),
    );
    expect(markdown).toContain('cold 80 → 100');
    const everything =
      markdown + JSON.stringify(extractEmbeddedResults(markdown));
    for (const part of ['evil.example', '@everyone', '<img'])
      expect(everything).not.toContain(part);
  });

  it.each<[string, string]>([
    ['a made-up script', output([record({ script: EVIL })])],
    ['a made-up scene', output([record({ scene: EVIL })])],
    ['a made-up phase', output([record({ phase: EVIL })])],
    ['a made-up metric', output([record({ metric: EVIL })])],
    ['a name of Object', output([record({ metric: 'constructor' })])],
    ['a phase of another script', output([record({ phase: 'undo' })])],
    ['a huge value', output([record({ value: 1e300 })])],
    [
      'an infinite value',
      output([record()]).replace('"value":100', '"value":1e999'),
    ],
    ['a negative value', output([record({ value: -1 })])],
    ['a fraction', output([record({ value: 0.5 })])],
    ['a value as text', output([record({ value: EVIL })])],
    ['no value', output([record({ value: null })])],
    [
      'an unavailable record with a value',
      output([record({ unavailable: true })]),
    ],
    ['unavailable as text', output([record({ unavailable: 'false' })])],
    ['a repeated record', output([record(), record()])],
    ['no records', output([])],
    ['records that are no list', output({ length: 1 })],
    ['a record that is null', output([null])],
    ['another harness version', output([record()], { harnessVersion: EVIL })],
    ['a list', '[]'],
    ['no JSON', EVIL],
    ['endless nesting', '['.repeat(200_000)],
    ['a file that is too big', ' '.repeat(MAX_RESULT_BYTES + 1)],
  ])('answers %s with a fixed text', (_, head) => {
    const markdown = counterComment(head);
    expect(markdown).toMatch(
      /^<!-- perf-bot -->\n\n## Performance\n\n_The results of this run could not be read[^\n]*_\n$/,
    );
  });

  it.each([
    ['not in the history of the base branch', sha('9')],
    ['a path', '../../etc/passwd'],
    ['an option', '--upload-pack=x'],
    ['empty', ''],
  ])('takes no measured base that is %s', (_, base) => {
    const asked: string[] = [];
    const markdown = commentOf(
      reportForkRun(
        sources(counters(output([record()]), base), {
          hasBaseline: (commit) => (asked.push(commit), true),
        }),
        () => {},
      ),
    );
    expect(markdown).toContain('could not be read');
    expect(asked).toEqual([]);
  });

  it('answers an artifact without the files with a fixed text', () => {
    const markdown = commentOf(
      reportForkRun(sources({ 'perf-results': {} }), () => {}),
    );
    expect(markdown).toContain('could not be read');
  });

  it.each([
    [{ script: EVIL }],
    [{ iterations: EVIL }],
    [{ meanMs: 1e300 }],
    [{ meanMs: '1' }],
  ])('answers the timing row %o with a fixed text', (over) => {
    const row = {
      script: 'hover',
      scene: 'mixed-1506',
      iterations: 200,
      meanMs: 1,
    };
    const good = output([], { timing: [row] });
    const markdown = commentOf(
      reportForkRun(
        sources({
          'perf-timing-results': {
            'perf-timing-base.json': good,
            'perf-timing-head.json': output([], {
              timing: [{ ...row, ...over }],
            }),
            'perf-release-base.json': good,
            'perf-release-head.json': good,
          },
        }),
        () => {},
      ),
    );
    expect(markdown).toContain('could not be read');
    expect(markdown).not.toContain('evil');
  });
});

describe('which pull request a run belongs to', () => {
  it('is never read from the artifact', () => {
    const report = reportForkRun(
      sources(
        counters(output([record()], { pullRequest: 1, number: 1, pr: 1 })),
      ),
    );
    expect(report).toMatchObject({ pullRequest: 12 });
  });

  it.each<[string, Partial<OpenPullRequest>]>([
    ['a newer commit', { headSha: sha('b') }],
    ['a fork with the same branch name', { headRepositoryId: 78 }],
    ['a deleted fork', { headRepositoryId: null }],
  ])('is not one of %s', (_, over) => {
    expect(findMeasuredPullRequest(RUN, [{ ...PR, ...over }])).toBeNull();
  });

  it('skips a stale run without reading what it uploaded', () => {
    const report = reportForkRun(
      sources(
        {},
        {
          openPullRequestsFrom: () => [],
          artifact: () => {
            throw new Error('read');
          },
        },
      ),
    );
    expect(report.kind).toBe('skipped');
  });

  it('fails rather than guesses between two with one head', () => {
    expect(() =>
      findMeasuredPullRequest(RUN, [PR, { ...PR, number: 13 }]),
    ).toThrow('#12, #13');
  });

  it.each<[string, Partial<FinishedRun>]>([
    ['another event', { event: 'push' }],
    ['another workflow', { path: '.github/workflows/other.yml' }],
    ['a deleted fork', { headRepository: null }],
  ])('has nothing to post for a run of %s', (_, over) => {
    const report = reportForkRun(
      sources(counters(output([record()])), {
        run: () => ({ ...RUN, ...over }),
      }),
    );
    expect(report.kind).toBe('skipped');
  });
});

it('has nothing to post for a run that measured nothing', () => {
  expect(reportForkRun(sources({})).kind).toBe('skipped');
});

it('fails loudly when GitHub does, instead of blaming the results', () => {
  expect(() =>
    reportForkRun(
      sources(counters(output([record()])), {
        history: () => {
          throw new Error('git rev-list exited 128');
        },
      }),
    ),
  ).toThrow('exited 128');
});
