/** Pure argv parser for `cli/renderTiming.ts`. */
import { runParseArgs } from './args';
import { renderUsage, type CliOptionSpec } from './renderUsage';

const side = (what: string) =>
  ({
    type: 'string',
    valueHint: '<path>',
    description: `${what} Required.`,
  }) as const satisfies CliOptionSpec;

export const OPTIONS = {
  base: side("The base revision's --repeat run."),
  head: side("The head revision's --repeat run."),
  'base-release': side("The base revision's drag-all run."),
  'head-release': side("The head revision's drag-all run."),
  out: side('Where to write the rendered markdown.'),
  help: { type: 'boolean', short: 'h', description: 'Show this help.' },
} as const satisfies Record<string, CliOptionSpec>;

export const USAGE = renderUsage({
  command: 'pnpm --filter @repo/perf exec tsx cli/renderTiming.ts [options]',
  description:
    'Renders the comment of the paired timing run out of the four files the\n' +
    "harness's --json wrote.",
  options: OPTIONS,
});

export function parseRenderTimingArgs(argv: string[]) {
  return runParseArgs({ args: argv, strict: true, options: OPTIONS }).values;
}
