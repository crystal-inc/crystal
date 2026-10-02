import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { distributeMacos, packagingOptionsSchema } from './distributeMacos.ts';
import { publishRelease } from '../ci/publishRelease.ts';

export async function runReleaseCli(args: readonly string[]): Promise<void> {
  const { positionals, values } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: {
      'app-signing': { type: 'string' },
      'updater-signing': { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    console.log(
      'Crystal release tooling: package [--app-signing adhoc|developer-id] [--updater-signing unsigned|signed] | draft',
    );
    return;
  }
  if (positionals.length !== 1)
    throw new Error('Expected one release command: package or draft');
  switch (positionals[0]) {
    case 'package': {
      const options = packagingOptionsSchema.safeParse({
        appSigning: values['app-signing'],
        updaterSigning: values['updater-signing'],
      });
      if (!options.success)
        throw new Error('Invalid packaging signing options');
      await distributeMacos(options.data);
      return;
    }
    case 'draft':
      if (values['app-signing'] || values['updater-signing'])
        throw new Error('Signing options apply only to package');
      await publishRelease();
      return;
    default:
      throw new Error('Unknown release command; use --help');
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  runReleaseCli(process.argv.slice(2)).catch((error: unknown) => {
    console.error(
      error instanceof Error ? error.message : 'Release command failed',
    );
    process.exitCode = 1;
  });
}
