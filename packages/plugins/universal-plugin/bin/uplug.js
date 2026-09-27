#!/usr/bin/env node
// The package is consumed from source in this monorepo (exports "." → ./src/index.ts),
// so the CLI entry `src/cli/main.ts` is TypeScript. Plain node can't import a .ts file,
// so we load it through tsx's programmatic loader (`tsImport`). `tsx` is a devDependency.
import { writeFileSync, readFileSync } from 'node:fs';
import process from 'node:process';
import console from 'node:console';
import { tsImport } from 'tsx/esm/api';

const { runCheck } = await tsImport('../src/cli/main.ts', import.meta.url);

const [cmd, ...rest] = process.argv.slice(2);
if (cmd !== 'check') {
  console.log('Usage: uplug check <plugin-file> [--strict] [--json <path>]');
  process.exit(2);
}
const code = runCheck(rest, {
  readFile: (p) => readFileSync(p, 'utf8'),
  write: (l) => console.log(l),
  writeJson: (p, d) => writeFileSync(p, JSON.stringify(d, null, 2)),
});
process.exit(code);
