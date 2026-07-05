import { analyzeSource } from './analyze';
import { buildReports, formatReports, isBlockedEverywhere } from './report';

export interface CheckIO {
  readFile(path: string): string;
  write(line: string): void;
  writeJson(path: string, data: unknown): void;
}

export function runCheck(args: readonly string[], io: CheckIO): number {
  const positional = args.filter((a) => !a.startsWith('--'));
  const file = positional[0];
  if (!file) {
    io.write('Usage: uplug check <plugin-file> [--strict] [--json <path>]');
    return 2;
  }
  const strict = args.includes('--strict');
  const jsonIdx = args.indexOf('--json');
  const jsonPath = jsonIdx >= 0 ? args[jsonIdx + 1] : undefined;

  const { methods, unknown } = analyzeSource(io.readFile(file));
  const reports = buildReports(methods);

  io.write(formatReports(reports));
  if (unknown.size > 0) io.write(`\nunmapped API-shaped calls (no registry entry): ${[...unknown].join(', ')}`);

  if (jsonPath) io.writeJson(jsonPath, { methods: [...methods], reports });

  const blocked = isBlockedEverywhere(reports);
  if (blocked.length > 0) {
    io.write(`\nblocked on every host: ${blocked.join(', ')}`);
    if (strict) return 1;
  }
  return 0;
}
