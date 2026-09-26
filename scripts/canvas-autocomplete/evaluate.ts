import { writeFile } from 'node:fs/promises';
import { buildCheckpoints } from './fixtures';
import { summarize, type EvaluationRow } from './metrics';
import type {
  CanvasAutocompleteLegacyDecision,
  CanvasAutocompleteRequest,
} from '../../packages/server/api-contracts/src/canvas-autocomplete/contract';

async function main() {
  const args = process.argv.slice(2);
  let live = false;
  let output: string | undefined;
  for (let index = 0; index < args.length; index++) {
    if (args[index] === '--live') live = true;
    else if (
      args[index] === '--output' &&
      args[index + 1] &&
      !args[index + 1]!.startsWith('--')
    )
      output = args[++index];
    else
      throw new Error(
        'Usage: node --import tsx scripts/canvas-autocomplete/evaluate.ts [--live] [--output metrics.json]',
      );
  }

  let select:
    | ((
        request: CanvasAutocompleteRequest,
        signal: AbortSignal,
      ) => Promise<CanvasAutocompleteLegacyDecision>)
    | undefined;
  if (live) {
    const key = process.env.TYPESAFE_API_KEY?.trim();
    if (!key)
      throw new Error(
        '--live requires TYPESAFE_API_KEY in this server-side process environment. No provider request was made.',
      );
    const { createJevCanvasAutocompleteSelector } =
      await import('../../apps/server/src/features/canvas-autocomplete/adapters/outbound/jev-canvas-autocomplete-selector.adapter');
    select = createJevCanvasAutocompleteSelector({
      secrets: {
        get: (name) => (name === 'TYPESAFE_API_KEY' ? key : undefined),
        require: (name) => {
          if (name !== 'TYPESAFE_API_KEY')
            throw new Error('Unavailable evaluation secret');
          return key;
        },
      },
    }).select;
  }

  const checkpoints = buildCheckpoints();
  const local: EvaluationRow[] = [];
  const jev: EvaluationRow[] = [];
  for (const checkpoint of checkpoints) {
    const base = {
      fixture: checkpoint.id,
      useful: checkpoint.useful,
      candidate: Boolean(checkpoint.candidate),
    };
    local.push({
      ...base,
      selected: Boolean(checkpoint.candidate),
      reason: checkpoint.candidate ? 'selected' : 'no-candidate',
      elapsedMs: checkpoint.proposerMs,
      inputTokens: 0,
      providerCalled: false,
    });
    if (!select) continue;
    if (!checkpoint.candidate) {
      jev.push({
        ...base,
        selected: false,
        reason: 'no-candidate',
        elapsedMs: checkpoint.proposerMs,
        inputTokens: 0,
        providerCalled: false,
      });
      continue;
    }
    const candidate = checkpoint.candidate;
    const started = performance.now();
    let decision: CanvasAutocompleteLegacyDecision;
    try {
      decision = await select(
        {
          workspaceId: 'synthetic-evaluation',
          requestId: checkpoint.id,
          context: candidate.context,
          candidates: [{ id: candidate.id, description: candidate.label }],
        },
        new AbortController().signal,
      );
    } catch {
      decision = {
        kind: 'none',
        reason: 'provider-error',
        model: null,
        inputTokens: 0,
        elapsedMs: performance.now() - started,
      };
    }
    jev.push({
      ...base,
      selected:
        decision.kind === 'selected' && decision.candidateId === candidate.id,
      reason: decision.kind === 'none' ? decision.reason : decision.kind,
      elapsedMs: performance.now() - started,
      inputTokens: decision.inputTokens,
      providerCalled: true,
      model: decision.model,
    });
  }
  const report = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    corpus: 'synthetic-repeated-scalars-v1',
    mode: live ? 'local-and-live-jev' : 'local-only-no-network',
    notes: [
      'Hand-authored labels; this small corpus is not evidence of real-user prediction quality.',
      'Local latency covers graph checkpoint edits/capture/detection/proposal; live latency covers the actual server selector call including failures.',
      'Live timing excludes browser/backend routing, debounce, and preview rendering; this is not end-to-end UI latency.',
      'Known token cost uses $0.042 per million input tokens; failed calls without usage may incur unreported cost.',
      'No document content, contexts, candidate descriptions, credentials, or raw provider responses are included.',
    ],
    local: { summary: summarize(local), rows: local },
    jev: select ? { summary: summarize(jev), rows: jev } : null,
  };
  const json = `${JSON.stringify(report, null, 2)}\n`;
  if (output) await writeFile(output, json, { mode: 0o600 });
  process.stdout.write(json);
}

main().catch((error: unknown) => {
  // Never echo an unexpected exception: an adapter or runtime may include request data.
  const safe =
    error instanceof Error &&
    (error.message.startsWith('Usage:') ||
      error.message.startsWith('--live requires'));
  process.stderr.write(
    `${safe ? error.message : 'Evaluation failed. Check fixture assertions, workspace dependencies, and the server submodule; no request data was logged.'}\n`,
  );
  process.exitCode = 1;
});
