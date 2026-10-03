import { Command, InvalidArgumentError, Option } from 'commander';

import { SUITE_NAMES, type SuiteName } from '../config/suites.ts';
import type { E2ECliOptions } from './options.ts';

const PROFILE_NAMES = ['embedded', 'mac2'] as const;
type ProfileName = (typeof PROFILE_NAMES)[number];

export interface ParsedE2EOptions {
  readonly suite?: SuiteName | true;
  readonly spec?: string;
  readonly grep?: string;
  readonly build: boolean;
  readonly updateVisualBaseline?: boolean;
  readonly profile?: ProfileName;
}

export function createE2ECommand(target: E2ECliOptions['target']): Command {
  const command = new Command(`pnpm e2e:${target}`)
    .description(`Run ${target} end-to-end tests`)
    .exitOverride()
    .showSuggestionAfterError(false)
    .configureOutput({ writeErr: () => undefined })
    .addOption(
      new Option(
        '--suite [name]',
        'Run one named suite; omit the value to choose suites interactively',
      )
        .choices([...SUITE_NAMES])
        .conflicts('spec'),
    )
    .addOption(
      new Option('--spec <path>', 'Run one spec path under specs/').conflicts(
        'suite',
      ),
    )
    .option('--grep <pattern>', 'Narrow Mocha tests by title')
    .option('--build', 'Build the E2E artifact before running', true)
    .option('--no-build', 'Reuse the existing E2E artifact')
    .option(
      '--update-visual-baseline',
      'Write reviewed visual baselines for the selected tests',
    );

  if (target === 'macos') {
    command.addOption(
      new Option(
        '--profile <name>',
        'Force one macOS automation profile',
      ).choices([...PROFILE_NAMES]),
    );
  }

  const seen = new Set<string>();
  for (const option of command.options) {
    command.on(`option:${option.name()}`, (value?: string | null) => {
      if (value?.startsWith('-')) {
        throw new InvalidArgumentError(
          `${option.flags} requires one separate value`,
        );
      }
      const name = option.attributeName();
      if (seen.has(name)) {
        throw new InvalidArgumentError(
          `${option.flags} may be provided only once`,
        );
      }
      seen.add(name);
    });
  }
  return command;
}

export function renderE2EHelp(target: E2ECliOptions['target']): string {
  return createE2ECommand(target).helpInformation();
}
