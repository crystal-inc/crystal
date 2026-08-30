import {
  defineCommand,
  renderUsage,
  type ArgsDef,
  type BooleanArgDef,
  type CommandDef,
  type EnumArgDef,
  type StringArgDef,
} from 'citty';

import { SUITE_NAMES, type SuiteName } from '../config/suites.ts';
import type { E2ECliOptions } from './options.ts';

export const PROFILE_NAMES = ['embedded', 'mac2'] as const;
export type ProfileName = (typeof PROFILE_NAMES)[number];

const COMMON_ARGUMENTS = {
  suite: {
    type: 'enum',
    options: [...SUITE_NAMES] as SuiteName[],
    description:
      'Run one named suite; omit the value to choose suites interactively',
  },
  spec: {
    type: 'string',
    valueHint: 'path',
    description: 'Run one spec path under specs/',
  },
  grep: {
    type: 'string',
    valueHint: 'pattern',
    description: 'Narrow Mocha tests by title',
  },
  build: {
    type: 'boolean',
    default: true,
    negativeDescription: 'Reuse the existing E2E artifact',
    description: 'Build the E2E artifact before running',
  },
  'update-visual-baseline': {
    type: 'boolean',
    default: false,
    description: 'Write reviewed visual baselines for the selected tests',
  },
} satisfies ArgsDef;

const MACOS_ARGUMENTS = {
  ...COMMON_ARGUMENTS,
  profile: {
    type: 'enum',
    options: [...PROFILE_NAMES] as ProfileName[],
    description: 'Force one macOS automation profile',
  },
} satisfies ArgsDef;

export interface ParsedE2ECittyOptions {
  readonly suite?: SuiteName;
  readonly spec?: string;
  readonly grep?: string;
  readonly build: boolean;
  readonly updateVisualBaseline?: true;
  readonly profile?: ProfileName;
}

export type ParsedOptionsReceiver = (options: ParsedE2ECittyOptions) => void;

export type E2EPublicArgumentDefinition =
  | BooleanArgDef
  | StringArgDef
  | EnumArgDef;

function commonValues(
  args: Readonly<{
    suite?: SuiteName;
    spec?: string;
    grep?: string;
    build: boolean;
    'update-visual-baseline': boolean;
  }>,
): ParsedE2ECittyOptions {
  return {
    ...(args.suite === undefined ? {} : { suite: args.suite }),
    ...(args.spec === undefined ? {} : { spec: args.spec }),
    ...(args.grep === undefined ? {} : { grep: args.grep }),
    build: args.build,
    ...(args['update-visual-baseline']
      ? { updateVisualBaseline: true as const }
      : {}),
  };
}

export function createE2ECommand(
  target: 'web',
  receive: ParsedOptionsReceiver,
): CommandDef<typeof COMMON_ARGUMENTS>;
export function createE2ECommand(
  target: 'macos',
  receive: ParsedOptionsReceiver,
): CommandDef<typeof MACOS_ARGUMENTS>;
export function createE2ECommand(
  target: E2ECliOptions['target'],
  receive: ParsedOptionsReceiver,
): CommandDef<typeof COMMON_ARGUMENTS> | CommandDef<typeof MACOS_ARGUMENTS> {
  const meta = {
    name: `pnpm e2e:${target}`,
    description: `Run ${target} end-to-end tests`,
  };

  if (target === 'web') {
    return defineCommand({
      meta,
      args: COMMON_ARGUMENTS,
      run({ args }) {
        receive(commonValues(args));
      },
    });
  }

  return defineCommand({
    meta,
    args: MACOS_ARGUMENTS,
    run({ args }) {
      receive({
        ...commonValues(args),
        ...(args.profile === undefined ? {} : { profile: args.profile }),
      });
    },
  });
}

export function e2eArgumentDefinitions(
  target: E2ECliOptions['target'],
): Readonly<Record<string, E2EPublicArgumentDefinition>> {
  return target === 'web' ? COMMON_ARGUMENTS : MACOS_ARGUMENTS;
}

export async function renderE2EHelp(
  target: E2ECliOptions['target'],
): Promise<string> {
  let usage =
    target === 'web'
      ? await renderUsage(createE2ECommand('web', () => undefined))
      : await renderUsage(createE2ECommand('macos', () => undefined));
  for (const [name, definition] of Object.entries(
    e2eArgumentDefinitions(target),
  )) {
    if (definition.type !== 'string' && definition.type !== 'enum') {
      continue;
    }
    usage = usage.replaceAll(`--${name}=<`, `--${name} <`);
  }
  const suiteValues = SUITE_NAMES.join('|');
  usage = usage.replaceAll(
    `--suite <${suiteValues}>`,
    `--suite [<${suiteValues}>]`,
  );
  return `${usage}\n`;
}
