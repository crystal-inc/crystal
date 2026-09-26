import { readFileSync, statSync } from 'node:fs';
import {
  analyzeNativeFrameDiagnostics,
  summarizeNativeFrameDiagnostics,
} from '../packages/renderer/src/render-core/trace/analyzer/nativeFrameDiagnostics';

const MAX_FILE_BYTES = 128 * 1024 * 1024;
const args = process.argv.slice(2);
if (args[0] === '--') args.shift();
let inputPath: string | undefined;
let schemaOverride: string | undefined;
let summary = false;
let limit = 15;
for (let index = 0; index < args.length; index += 1) {
  const arg = args[index]!;
  if (arg === '--summary') {
    summary = true;
  } else if (arg === '--schema') {
    schemaOverride = args[++index];
    if (!schemaOverride) usage();
  } else if (arg === '--limit') {
    const raw = args[++index];
    limit = Number(raw);
    if (!raw || !Number.isSafeInteger(limit) || limit <= 0) usage();
  } else if (arg.startsWith('--') || inputPath) {
    usage();
  } else {
    inputPath = arg;
  }
}
if (!inputPath) usage();

let bytes: Buffer;
try {
  const size = statSync(inputPath).size;
  if (size > MAX_FILE_BYTES) {
    fail(
      65,
      'input-too-large',
      'Trace input exceeds the 128 MiB analysis limit.',
    );
  }
  bytes = readFileSync(inputPath);
} catch (error) {
  fail(66, 'input-unreadable', 'Could not read trace input.');
}

const records: unknown[] = [];
for (const [index, line] of bytes.toString('utf8').split('\n').entries()) {
  if (line.trim() === '') continue;
  try {
    records.push(JSON.parse(line));
  } catch {
    fail(65, 'malformed-line', `Trace line ${index + 1} is not valid JSON.`);
  }
}

const schemaPath =
  schemaOverride ??
  new URL(
    '../packages/render-core/schema/profiler-trace-v2.json',
    import.meta.url,
  );
const schema = JSON.parse(readFileSync(schemaPath, 'utf8')) as {
  diagnosticMetrics?: Record<
    string,
    Array<{ id: number; name: string; unit: string }>
  >;
};
const catalog = schema.diagnosticMetrics?.['rust.render.diagnostics'];
if (!catalog)
  fail(
    70,
    'schema-missing',
    'Native diagnostic metric catalog is unavailable.',
  );

const report = analyzeNativeFrameDiagnostics(records, catalog!);
const output = summary
  ? summarizeNativeFrameDiagnostics(report, limit)
  : report;
process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
if (report.incompleteFrameCount > 0 || report.issues.length > 0) {
  process.exitCode = 2;
}

function usage(): never {
  fail(
    64,
    'usage',
    'Usage: pnpm --silent profiler:analyze-deep -- <file> [--schema <schema.json>] [--summary] [--limit <n>]',
  );
}

function fail(status: number, code: string, message: string): never {
  process.stderr.write(
    `${JSON.stringify({ error: { code, message } }, null, 2)}\n`,
  );
  process.exit(status);
}
