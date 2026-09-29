import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import {
  CanvasAutocompleteCompleteRequestSchema,
  CanvasAutocompleteCompleteResponseSchema,
  type CanvasAutocompleteCompleteRequest,
} from '../../packages/server/api-contracts/src/index';
import { parse } from '../../packages/crystal-format/src/index';
import type {
  CompletionVerdict,
  RejectionReason,
} from '../../packages/client/product/src/features/canvas-autocomplete/types';
import { validateCompletion } from '../../packages/client/product/src/features/canvas-autocomplete/validation/validateCompletion';
import { selectWinner } from '../../packages/client/product/src/features/canvas-autocomplete/voting/selectWinner';
import {
  CHARS_PER_TOKEN,
  windowMaxChars,
} from '../../packages/client/product/src/features/canvas-autocomplete/window/budget';
import {
  buildEditRequest,
  type EditRequest,
} from '../../packages/client/product/src/features/canvas-autocomplete/window/buildEditRequest';
import {
  buildInsertRequest,
  type InsertRequest,
} from '../../packages/client/product/src/features/canvas-autocomplete/window/buildInsertRequest';
import {
  composeEditText,
  composeInsertText,
} from '../../packages/client/product/src/features/canvas-autocomplete/window/composeCandidateText';

export type Shape = 'insert' | 'edit';

export interface Case {
  readonly scene: string;
  /** The window the model sees, estimated at `CHARS_PER_TOKEN`. */
  readonly tokens: number;
  readonly request: InsertRequest | EditRequest;
}

export interface Sample {
  readonly totalMs: number;
  readonly providerMs: number;
  /** `'patch'` or the rejection reason, one per returned completion. */
  readonly verdicts: readonly string[];
  /** The winner's vote count, or why there is none. */
  readonly winner: number | 'no-consensus' | 'none-valid';
}

export const SCENES = ['small', 'medium', 'large'] as const;
export const SHAPES: readonly Shape[] = ['insert', 'edit'];

/** The window budget the measurement asks for — large enough that the `large` scene fits whole. */
const MEASURE_WINDOW_TOKENS = 12_000;
/** Mirrors the session's `K` (runtime/session.ts): three insert samples voted, one edit sample. */
const K: Record<Shape, number> = { insert: 3, edit: 1 };
const EDIT_HISTORY = [
  '--- design.crystal\n+++ design.crystal\n@@ -1 +1 @@\n-<Rect radius={8}\n+<Rect radius={12}',
];

export async function buildCases(
  scenes: readonly string[],
  shapes: readonly Shape[],
): Promise<Case[]> {
  const cases: Case[] = [];
  const maxChars = windowMaxChars(MEASURE_WINDOW_TOKENS);
  for (const scene of scenes) {
    const text = await readFile(
      new URL(`./scenes/${scene}.crystal`, import.meta.url),
      'utf8',
    );
    const parsed = parse(text, { mode: 'strict' });
    if (!parsed.ok)
      throw new Error(
        `scene ${scene} does not parse: ${parsed.diagnostics[0]?.message ?? 'unknown diagnostic'}`,
      );
    const doc = parsed.doc;
    const page = doc.pages[0];
    if (!page) throw new Error(`scene ${scene} has no page`);
    const roots = [...(doc.childOrder.get(`page:${page.id}`) ?? [])];
    const firstFrameChildren = doc.childOrder.get(`node:${roots[0]}`) ?? [];
    const focus = firstFrameChildren[0] ?? roots[0];
    if (focus === undefined) throw new Error(`scene ${scene} has no nodes`);
    for (const shape of shapes) {
      const request =
        shape === 'insert'
          ? buildInsertRequest(doc, {
              pageId: page.id,
              focusIds: [focus],
              maxChars,
            })
          : buildEditRequest(doc, {
              pageId: page.id,
              focusIds: [focus],
              editHistory: EDIT_HISTORY,
              cursorAfterId: focus,
              maxChars,
            });
      if (!request) throw new Error(`no request for ${scene}/${shape}`);
      cases.push({
        scene,
        tokens: Math.round(request.window.text.length / CHARS_PER_TOKEN),
        request,
      });
    }
  }
  return cases;
}

const percentile = (values: readonly number[], p: number): number => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  // Linear interpolation between closest ranks, so an even count's p50 is the midpoint.
  const rank = (p / 100) * (sorted.length - 1);
  const low = Math.floor(rank);
  const high = Math.ceil(rank);
  return sorted[low]! + (sorted[high]! - sorted[low]!) * (rank - low);
};

export interface Summary {
  readonly requests: number;
  readonly p50TotalMs: number;
  readonly p95TotalMs: number;
  readonly p50ProviderMs: number;
  readonly p95ProviderMs: number;
  /** Share of the slots the model ANSWERED that did not parse — the rate that gates propagation. */
  readonly unparseableRate: number;
  /** Slots the provider failed to fill: counted apart, so a vendor outage cannot read as bad output. */
  readonly providerErrors: number;
  readonly providerErrorRate: number;
  readonly noWinnerRate: number;
  readonly noConsensusRate: number;
  /** The model's rejections by reason; provider errors are not among them. */
  readonly rejections: Record<string, number>;
}

const PROVIDER_ERROR: RejectionReason = 'provider-error';

export function summarize(samples: readonly Sample[]): Summary {
  const verdicts = samples.flatMap((s) => s.verdicts);
  const answered = verdicts.filter((v) => v !== PROVIDER_ERROR);
  const providerErrors = verdicts.length - answered.length;
  const rejections: Record<string, number> = {};
  for (const v of answered)
    if (v !== 'patch') rejections[v] = (rejections[v] ?? 0) + 1;
  const rate = (count: number, of: number): number =>
    of === 0 ? 0 : count / of;
  return {
    requests: samples.length,
    p50TotalMs: percentile(
      samples.map((s) => s.totalMs),
      50,
    ),
    p95TotalMs: percentile(
      samples.map((s) => s.totalMs),
      95,
    ),
    p50ProviderMs: percentile(
      samples.map((s) => s.providerMs),
      50,
    ),
    p95ProviderMs: percentile(
      samples.map((s) => s.providerMs),
      95,
    ),
    unparseableRate: rate(
      answered.filter((v) => v === 'unparseable').length,
      answered.length,
    ),
    providerErrors,
    providerErrorRate: rate(providerErrors, verdicts.length),
    noWinnerRate: rate(
      samples.filter((s) => typeof s.winner !== 'number').length,
      samples.length,
    ),
    noConsensusRate: rate(
      samples.filter((s) => s.winner === 'no-consensus').length,
      samples.length,
    ),
    rejections,
  };
}

/** The exact wire request the session sends (runtime/session.ts `wireRequest`). */
function wireRequest(
  request: InsertRequest | EditRequest,
  requestId: string,
): CanvasAutocompleteCompleteRequest {
  const base = {
    workspaceId: 'development-workspace',
    requestId,
    prompt: request.prompt,
    k: K[request.shape],
  };
  return request.shape === 'insert'
    ? { ...base, shape: 'insert', suffix: request.suffix }
    : {
        ...base,
        shape: 'edit',
        region: request.region,
        editHistory: [...request.editHistory],
      };
}

/** Validates each reply exactly as the session does (runtime/session.ts `verdictsOf`), with nothing authored. */
function verdictsOf(
  request: InsertRequest | EditRequest,
  completions: readonly { text: string; finishReason: string }[],
): CompletionVerdict[] {
  const authored = new Set<string>();
  return completions.map((completion): CompletionVerdict => {
    if (completion.finishReason === 'error')
      return { kind: 'rejected', reason: PROVIDER_ERROR };
    if (completion.finishReason === 'length')
      return { kind: 'rejected', reason: 'budget' };
    return request.shape === 'insert'
      ? validateCompletion({
          shape: 'insert',
          window: request.window,
          candidateText: composeInsertText(request, completion.text),
          authored,
          parentId: request.parentId,
          afterId: request.afterId,
          beforeId: request.beforeId,
        })
      : validateCompletion({
          shape: 'edit',
          window: request.window,
          candidateText: composeEditText(request, completion.text),
          authored,
        });
  });
}

const USAGE = `Usage: pnpm exec tsx scripts/canvas-autocomplete/measure.ts [options]

Measures the canvas autocomplete request path over committed .crystal scenes
(scripts/canvas-autocomplete/scenes/). Never prints prompt or completion text.

Options:
  --dry-run            Build every request, check it against the complete contract
                       and print its window size; no network.
  --api <url>          Server base URL for a real run (default http://localhost:3011).
                       Run the loopback dev server with INCEPTION_API_KEY set; it
                       grants the 'development-workspace' principal.
  --scenes <list>      Comma-separated scenes (default small,medium,large).
  --shapes <list>      Comma-separated shapes (default insert,edit).
  --repeat <n>         Requests per (scene, shape) in a real run (default 5).
  --json <path>        Also write the results as JSON.
  -h, --help           Show this help.

Not measured: the vendor-default stop sequence comparison (--stop-default). It
needs a request field the complete contract does not carry, and none was added.`;

const pct = (value: number): string => `${(value * 100).toFixed(1)}%`;
const ms = (value: number): string => value.toFixed(0);

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      'dry-run': { type: 'boolean', default: false },
      api: { type: 'string', default: 'http://localhost:3011' },
      scenes: { type: 'string', default: SCENES.join(',') },
      shapes: { type: 'string', default: SHAPES.join(',') },
      repeat: { type: 'string', default: '5' },
      json: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
    strict: true,
  });
  if (values.help) {
    console.log(USAGE);
    return;
  }
  const scenes = values.scenes
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const shapes = values.shapes
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const shape of shapes)
    if (shape !== 'insert' && shape !== 'edit')
      throw new Error(`unknown shape: ${shape}\n\n${USAGE}`);
  const repeat = Number(values.repeat);
  if (!Number.isInteger(repeat) || repeat < 1)
    throw new Error(`--repeat must be a positive integer\n\n${USAGE}`);

  const cases = await buildCases(scenes, shapes as Shape[]);

  if (values['dry-run']) {
    const rows = cases.map((c) => {
      // A dry run still proves the server's contract would accept every request it built.
      const wire = CanvasAutocompleteCompleteRequestSchema.safeParse(
        wireRequest(c.request, 'measure-dry-run'),
      );
      if (!wire.success)
        throw new Error(
          `${c.scene}/${c.request.shape} request violates the complete contract: ${wire.error.issues[0]?.message ?? 'unknown issue'}`,
        );
      const extra =
        c.request.shape === 'insert'
          ? c.request.suffix.length
          : c.request.region.length;
      return {
        scene: c.scene,
        shape: c.request.shape,
        tokens: c.tokens,
        promptChars: c.request.prompt.length,
        suffixOrRegionChars: extra,
        collapsedNodes: c.request.window.collapsedIds.size,
      };
    });
    console.log(
      '| scene | shape | window tokens | prompt chars | suffix/region chars | collapsed nodes |',
    );
    console.log('| --- | --- | ---: | ---: | ---: | ---: |');
    for (const r of rows)
      console.log(
        `| ${r.scene} | ${r.shape} | ${r.tokens} | ${r.promptChars} | ${r.suffixOrRegionChars} | ${r.collapsedNodes} |`,
      );
    if (values.json)
      await writeFile(
        values.json,
        `${JSON.stringify({ mode: 'dry-run', charsPerToken: CHARS_PER_TOKEN, rows }, null, 2)}\n`,
      );
    return;
  }

  const endpoint = `${values.api.replace(/\/$/, '')}/rpc/canvasAutocomplete/complete`;
  const results: {
    scene: string;
    shape: Shape;
    tokens: number;
    failures: number;
    summary: Summary;
    samples: Sample[];
  }[] = [];
  let sequence = 0;
  for (const c of cases) {
    const samples: Sample[] = [];
    let failures = 0;
    for (let attempt = 0; attempt < repeat; attempt++) {
      const requestId = `measure-${Date.now().toString(36)}-${sequence++}`;
      try {
        const http = await fetch(endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ json: wireRequest(c.request, requestId) }),
          signal: AbortSignal.timeout(15_000),
        });
        if (!http.ok) throw new Error(`HTTP ${http.status}`);
        const envelope: unknown = await http.json();
        if (!envelope || typeof envelope !== 'object' || !('json' in envelope))
          throw new Error('Unexpected RPC envelope');
        const response = CanvasAutocompleteCompleteResponseSchema.parse(
          envelope.json,
        );
        const verdicts = verdictsOf(c.request, response.completions);
        const winner = selectWinner(verdicts, K[c.request.shape]);
        samples.push({
          totalMs: response.timings.totalMs,
          providerMs: response.timings.providerMs,
          verdicts: verdicts.map((v) =>
            v.kind === 'patch' ? 'patch' : v.reason,
          ),
          winner: 'votes' in winner ? winner.votes : winner.reason,
        });
      } catch (error) {
        failures += 1;
        console.error(
          `${c.scene}/${c.request.shape} request ${requestId} failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    results.push({
      scene: c.scene,
      shape: c.request.shape,
      tokens: c.tokens,
      failures,
      summary: summarize(samples),
      samples,
    });
  }

  console.log(
    '| scene | shape | window tokens | requests | failed | p50 total ms | p95 total ms | p50 provider ms | p95 provider ms | unparseable | provider errors | no winner | no consensus | rejections |',
  );
  console.log(
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |',
  );
  for (const r of results) {
    const s = r.summary;
    const rejections =
      Object.entries(s.rejections)
        .map(([reason, count]) => `${reason} ${count}`)
        .join(', ') || '-';
    console.log(
      `| ${r.scene} | ${r.shape} | ${r.tokens} | ${s.requests} | ${r.failures} | ${ms(s.p50TotalMs)} | ${ms(s.p95TotalMs)} | ${ms(s.p50ProviderMs)} | ${ms(s.p95ProviderMs)} | ${pct(s.unparseableRate)} | ${s.providerErrors} (${pct(s.providerErrorRate)}) | ${pct(s.noWinnerRate)} | ${pct(s.noConsensusRate)} | ${rejections} |`,
    );
  }
  // A run in which nothing reached the server measured nothing; say so in the exit status.
  if (results.every((r) => r.summary.requests === 0)) process.exitCode = 1;
  if (values.json)
    await writeFile(
      values.json,
      `${JSON.stringify({ mode: 'real', api: values.api, repeat, charsPerToken: CHARS_PER_TOKEN, results }, null, 2)}\n`,
    );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
