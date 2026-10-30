import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Command, Option } from 'commander';
import {
  distributeMacos,
  packagingOptionsSchema,
  type PackagingOptions,
} from './distributeMacos.ts';

export function createReleaseCommand(actions = { package: distributeMacos }) {
  const defaults = packagingOptionsSchema.parse({});
  const command = new Command('crystal-release').description(
    'Build Crystal distribution artifacts',
  );

  command
    .command('package')
    .description('Build a macOS installer and optional signed updater')
    .addOption(
      new Option('--app-signing <mode>', 'Apple application signing mode')
        .choices(
          packagingOptionsSchema.shape.appSigning.removeDefault().options,
        )
        .default(defaults.appSigning),
    )
    .addOption(
      new Option('--updater-signing <mode>', 'Authenticate the updater archive')
        .choices(
          packagingOptionsSchema.shape.updaterSigning.removeDefault().options,
        )
        .default(defaults.updaterSigning),
    )
    .action((options: PackagingOptions) =>
      actions.package(packagingOptionsSchema.parse(options)),
    );

  return command;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  await createReleaseCommand()
    .parseAsync()
    .catch((error: unknown) => {
      console.error(
        error instanceof Error ? error.message : 'Release command failed',
      );
      process.exitCode = 1;
    });
}
