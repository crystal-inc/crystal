import {
  SUITE_NAMES,
  type SpecSelection,
  type SuiteName,
} from '../config/suites.ts';
import { createE2ECommand, type ParsedE2EOptions } from './definition.ts';

export interface E2ECliOptions {
  readonly target: 'web' | 'macos';
  readonly selection: SpecSelection;
  readonly grep?: string;
  readonly build: boolean;
  readonly updateVisualBaseline?: true;
  readonly profile:
    | Readonly<{ mode: 'auto' }>
    | Readonly<{
        mode: 'forced';
        id: 'macos-embedded' | 'macos-mac2';
      }>;
}

export type SuiteSelector = (
  target: E2ECliOptions['target'],
) => Promise<readonly SuiteName[]>;

export interface ParseE2ECliOptionsRuntime {
  readonly selectSuites?: SuiteSelector;
}

export function e2eCliUsage(target: E2ECliOptions['target']): string {
  if (target === 'web') {
    return 'pnpm e2e:web [--suite [name] | --spec <path>] [--grep <pattern>] [--no-build] [--update-visual-baseline]';
  }
  return 'pnpm e2e:macos [--suite [name] | --spec <path>] [--grep <pattern>] [--no-build] [--update-visual-baseline] [--profile <embedded|mac2>]';
}

export class E2ECliError extends Error {
  readonly target: E2ECliOptions['target'];
  readonly usage: string;
  readonly reason: string;

  constructor(target: E2ECliOptions['target'], reason: string) {
    const usage = e2eCliUsage(target);
    super(`${reason}\n\nUsage: ${usage}`);
    this.name = 'E2ECliError';
    this.target = target;
    this.usage = usage;
    this.reason = reason;
  }
}

function fail(target: E2ECliOptions['target'], reason: string): never {
  throw new E2ECliError(target, reason);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isSuiteName(value: string): value is SuiteName {
  return (SUITE_NAMES as readonly string[]).includes(value);
}

function nonEmptySuites(
  target: E2ECliOptions['target'],
  values: readonly SuiteName[],
): readonly [SuiteName, ...SuiteName[]] {
  const [first, ...rest] = values;
  if (first === undefined) {
    fail(target, 'Interactive selection requires at least one suite');
  }
  for (const value of values) {
    if (!isSuiteName(value)) {
      fail(target, `Unknown E2E suite ${JSON.stringify(value)}`);
    }
  }
  return [first, ...rest];
}

function assertSafeSpecPath(
  target: E2ECliOptions['target'],
  path: string,
): void {
  const segments = path.split('/');
  if (
    path.trim() !== path ||
    segments[0] !== 'specs' ||
    segments.length < 2 ||
    segments.some(
      (segment) =>
        segment.length === 0 ||
        segment === '.' ||
        segment === '..' ||
        segment.includes('\\') ||
        segment.includes('\0'),
    )
  ) {
    fail(
      target,
      `Unsafe --spec path ${JSON.stringify(path)}; paths must be relative files under "specs/" with no traversal or escape segments`,
    );
  }
}

async function resolveSelection(
  target: E2ECliOptions['target'],
  parsed: ParsedE2EOptions,
  selectSuites: SuiteSelector | undefined,
): Promise<SpecSelection> {
  if (parsed.spec !== undefined) {
    assertSafeSpecPath(target, parsed.spec);
    return { kind: 'spec', path: parsed.spec };
  }
  if (parsed.suite === true) {
    if (selectSuites === undefined) {
      fail(
        target,
        'Interactive --suite selection requires an interactive terminal',
      );
    }
    return {
      kind: 'suites',
      names: nonEmptySuites(target, await selectSuites(target)),
    };
  }
  return {
    kind: 'suites',
    names: [parsed.suite ?? 'full'],
  };
}

export async function parseE2ECliOptions(
  target: E2ECliOptions['target'],
  argv: readonly string[],
  { selectSuites }: ParseE2ECliOptionsRuntime = {},
): Promise<E2ECliOptions> {
  const args = argv[0] === '--' ? argv.slice(1) : [...argv];
  if (args.includes('--')) {
    fail(
      target,
      'The pnpm forwarding separator "--" is allowed only once and only as the leading argument',
    );
  }
  const joinedOption = args.find(
    (arg) => arg.startsWith('-') && arg.includes('='),
  );
  if (joinedOption !== undefined) {
    fail(
      target,
      `Unknown option ${JSON.stringify(joinedOption)}; use a separate value`,
    );
  }

  let parsed: ParsedE2EOptions;
  try {
    parsed = createE2ECommand(target)
      .parse(args, { from: 'user' })
      .opts<ParsedE2EOptions>();
  } catch (error) {
    fail(target, errorMessage(error));
  }

  if (parsed.grep !== undefined && parsed.grep.trim().length === 0) {
    fail(target, '--grep pattern cannot be blank');
  }

  const selection = await resolveSelection(target, parsed, selectSuites);
  return {
    target,
    selection,
    ...(parsed.grep === undefined ? {} : { grep: parsed.grep }),
    build: parsed.build,
    ...(parsed.updateVisualBaseline === true
      ? { updateVisualBaseline: true as const }
      : {}),
    profile:
      parsed.profile === undefined
        ? { mode: 'auto' }
        : {
            mode: 'forced',
            id: parsed.profile === 'embedded' ? 'macos-embedded' : 'macos-mac2',
          },
  };
}
