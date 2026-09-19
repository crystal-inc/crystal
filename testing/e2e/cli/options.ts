import { runCommand } from 'citty';

import {
  SUITE_NAMES,
  type SpecSelection,
  type SuiteName,
} from '../config/suites.ts';
import {
  createE2ECommand,
  e2eArgumentDefinitions,
  type E2EPublicArgumentDefinition,
  type ParsedE2ECittyOptions,
} from './definition.ts';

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

function optionAliases(
  name: string,
  definition: E2EPublicArgumentDefinition,
): readonly string[] {
  const aliases =
    definition.alias === undefined
      ? []
      : Array.isArray(definition.alias)
        ? definition.alias
        : [definition.alias];
  const options = [
    `--${name}`,
    ...aliases.map((alias) =>
      alias.length === 1 ? `-${alias}` : `--${alias}`,
    ),
  ];
  if (
    definition.type === 'boolean' &&
    (definition.default === true ||
      definition.negativeDescription !== undefined) &&
    !name.startsWith('no-')
  ) {
    options.push(`--no-${name}`);
  }
  return options;
}

interface KnownOption {
  readonly name: string;
  readonly definition: E2EPublicArgumentDefinition;
}

function knownOptions(
  target: E2ECliOptions['target'],
): ReadonlyMap<string, KnownOption> {
  const options = new Map<string, KnownOption>();
  for (const [name, definition] of Object.entries(
    e2eArgumentDefinitions(target),
  )) {
    for (const alias of optionAliases(name, definition)) {
      options.set(alias, { name, definition });
    }
  }
  return options;
}

interface ValidatedArguments {
  readonly rawArgs: readonly string[];
  readonly interactiveSuite: boolean;
}

function validateRawArguments(
  target: E2ECliOptions['target'],
  argv: readonly string[],
): ValidatedArguments {
  const args = argv[0] === '--' ? argv.slice(1) : [...argv];
  if (args.includes('--')) {
    fail(
      target,
      'The pnpm forwarding separator "--" is allowed only once and only as the leading argument',
    );
  }

  const options = knownOptions(target);
  const seen = new Set<string>();
  const rawArgs: string[] = [];
  let interactiveSuite = false;
  let hasSuite = false;
  let hasSpec = false;

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === undefined) break;

    if (!argument.startsWith('-')) {
      fail(
        target,
        `Unexpected positional argument ${JSON.stringify(argument)}`,
      );
    }
    if (argument.includes('=')) {
      fail(target, `Unknown option ${JSON.stringify(argument)}`);
    }
    if (target === 'web' && argument === '--profile') {
      fail(target, '--profile is available only for the macOS E2E command');
    }

    const option = options.get(argument);
    if (option === undefined) {
      fail(target, `Unknown option ${JSON.stringify(argument)}`);
    }
    if (seen.has(option.name)) {
      fail(target, `${argument} may be provided only once`);
    }
    seen.add(option.name);
    hasSuite ||= option.name === 'suite';
    hasSpec ||= option.name === 'spec';

    const hasValue =
      option.definition.type === 'string' || option.definition.type === 'enum';
    if (!hasValue) {
      rawArgs.push(argument);
      continue;
    }

    const value = args[index + 1];
    if (value === undefined || value.startsWith('-')) {
      if (option.name === 'suite') {
        interactiveSuite = true;
        continue;
      }
      fail(target, `--${option.name} requires one separate value`);
    }

    rawArgs.push(argument, value);
    index += 1;
  }

  if (hasSuite && hasSpec) {
    fail(target, '--suite and --spec cannot be combined');
  }
  return { rawArgs, interactiveSuite };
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
  parsed: ParsedE2ECittyOptions,
  interactiveSuite: boolean,
  selectSuites: SuiteSelector | undefined,
): Promise<SpecSelection> {
  if (parsed.spec !== undefined) {
    assertSafeSpecPath(target, parsed.spec);
    return { kind: 'spec', path: parsed.spec };
  }
  if (interactiveSuite) {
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
  const validated = validateRawArguments(target, argv);
  let parsed: ParsedE2ECittyOptions | undefined;
  try {
    const receive = (options: ParsedE2ECittyOptions): void => {
      parsed = options;
    };
    if (target === 'web') {
      await runCommand(createE2ECommand('web', receive), {
        rawArgs: [...validated.rawArgs],
      });
    } else {
      await runCommand(createE2ECommand('macos', receive), {
        rawArgs: [...validated.rawArgs],
      });
    }
  } catch (error) {
    if (error instanceof E2ECliError) throw error;
    fail(target, errorMessage(error));
  }

  if (parsed === undefined) {
    fail(target, 'Citty did not produce parsed E2E options');
  }
  if (parsed.grep !== undefined && parsed.grep.trim().length === 0) {
    fail(target, '--grep pattern cannot be blank');
  }
  if (target === 'web' && parsed.profile !== undefined) {
    fail(target, '--profile is available only for the macOS E2E command');
  }

  const selection = await resolveSelection(
    target,
    parsed,
    validated.interactiveSuite,
    selectSuites,
  );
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
