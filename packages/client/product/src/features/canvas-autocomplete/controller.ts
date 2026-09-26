import type {
  CanvasAutocompleteLegacyDecision,
  CanvasAutocompleteRequest,
} from '@repo/api-contracts';
import type { CanvasComposition } from './actionSpace';
import type { CanvasInsertion, CanvasSuggestion } from './continuation';
import { compatibleSuggestions } from './suggestionQueue';

export type CanvasAutocompleteMode = 'off' | 'local' | 'jev';
export type CanvasAutocompleteStatus =
  | 'off'
  | 'idle'
  | 'debouncing'
  | 'selecting'
  | 'ready'
  | 'accepting'
  | 'abstained'
  | 'unavailable'
  | 'timeout'
  | 'error';

export interface CanvasAutocompleteSnapshot {
  readonly mode: CanvasAutocompleteMode;
  readonly status: CanvasAutocompleteStatus;
  readonly suggestion: CanvasSuggestion | null;
  readonly suggestions: readonly CanvasSuggestion[];
  readonly decision: CanvasAutocompleteLegacyDecision | null;
  readonly continuing: boolean;
}

export interface CanvasAutocompleteControllerOptions {
  readonly workspaceId: string;
  readonly prepareQueue?: (
    candidates: readonly CanvasSuggestion[],
  ) => readonly CanvasSuggestion[];
  readonly select: (
    request: CanvasAutocompleteRequest,
    signal: AbortSignal,
  ) => Promise<CanvasAutocompleteLegacyDecision>;
  readonly apply: (
    candidate: CanvasSuggestion,
    isCurrent: () => boolean,
  ) => Promise<boolean>;
  readonly applyAll?: (
    candidates: readonly CanvasSuggestion[],
    isCurrent: () => boolean,
  ) => Promise<boolean>;
  readonly rebaseQueue?: (
    remaining: readonly CanvasSuggestion[],
    accepted: readonly CanvasSuggestion[],
  ) => readonly CanvasSuggestion[];
  /** Revalidate and extend an accepted series; no new semantic decision is implied. */
  readonly nextInSeries?: (accepted: CanvasInsertion) => CanvasInsertion | null;
  /** Rebuild from the committed document; Jev must evaluate these afresh. */
  readonly nextComposition?: (
    accepted: CanvasSuggestion,
  ) => CanvasComposition | null;
  readonly nextCandidates?: (
    accepted: CanvasSuggestion,
  ) => readonly CanvasSuggestion[];
}

function decisionStatus(
  decision: CanvasAutocompleteLegacyDecision,
): CanvasAutocompleteStatus {
  if (decision.kind !== 'none') return 'abstained';
  if (decision.reason === 'unavailable' || decision.reason === 'rate-limited')
    return 'unavailable';
  if (decision.reason === 'timeout') return 'timeout';
  if (
    decision.reason === 'provider-error' ||
    decision.reason === 'invalid-response'
  )
    return 'error';
  return 'abstained';
}

/** Owns transient suggestions; document edits remain behind the injected apply boundary. */
export function createCanvasAutocompleteController(
  options: CanvasAutocompleteControllerOptions,
) {
  let snapshot: CanvasAutocompleteSnapshot = {
    mode: 'off',
    status: 'off',
    suggestion: null,
    suggestions: [],
    decision: null,
    continuing: false,
  };
  const listeners = new Set<() => void>();
  let debounce: ReturnType<typeof setTimeout> | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  let requestAbort: AbortController | undefined;
  let accepting = false;
  let disposed = false;
  function publish(next: CanvasAutocompleteSnapshot) {
    snapshot = Object.freeze({
      ...next,
      suggestions: !next.suggestion
        ? []
        : next.suggestions[0] === next.suggestion
          ? next.suggestions
          : [next.suggestion],
    });
    for (const listener of listeners) listener();
  }
  function invalidate() {
    if (disposed) return;
    generation++;
    clearTimeout(debounce);
    clearTimeout(deadline);
    requestAbort?.abort();
    requestAbort = undefined;
    publish({
      mode: snapshot.mode,
      status: snapshot.mode === 'off' ? 'off' : 'idle',
      suggestion: null,
      suggestions: [],
      decision: null,
      continuing: false,
    });
  }
  async function select(
    candidates: readonly CanvasSuggestion[],
    currentGeneration: number,
    composition?: CanvasComposition,
  ) {
    const abort = new AbortController();
    requestAbort = abort;
    const deadlineMs = composition ? 3500 : 1800;
    publish({ ...snapshot, status: 'selecting' });
    if (generation !== currentGeneration) return;
    deadline = setTimeout(() => {
      if (generation !== currentGeneration) return;
      generation++;
      abort.abort();
      requestAbort = undefined;
      publish({
        ...snapshot,
        status: 'timeout',
        suggestion: null,
        decision: {
          kind: 'none',
          reason: 'timeout',
          model: null,
          inputTokens: 0,
          elapsedMs: deadlineMs,
        },
      });
    }, deadlineMs);
    try {
      const decision = await options.select(
        {
          workspaceId: options.workspaceId,
          requestId: crypto.randomUUID(),
          context: composition?.context ?? candidates[0]!.context,
          candidates: candidates.map((candidate) => ({
            id: candidate.id,
            description: candidate.description ?? candidate.label,
          })),
          contextual:
            !!composition ||
            candidates[0]?.selectionMode === 'contextual' ||
            undefined,
          ...(composition
            ? { composition: { questions: [...composition.questions] } }
            : {}),
        },
        abort.signal,
      );
      if (generation !== currentGeneration) return;
      if (composition) {
        const compiled =
          decision.kind === 'composed'
            ? composition.compile(
                // Probabilities from different option sets are not comparable;
                // the catalogue already orders questions by evidence strength.
                composition.questions.flatMap((question) =>
                  decision.choices.filter(
                    (choice) => choice.questionId === question.id,
                  ),
                ),
              )
            : [];
        const queue = (options.prepareQueue ?? compatibleSuggestions)(compiled);
        publish({
          ...snapshot,
          status: queue.length ? 'ready' : decisionStatus(decision),
          suggestion: queue[0] ?? null,
          suggestions: queue,
          decision,
        });
        return;
      }
      const candidate =
        decision.kind === 'selected'
          ? candidates.find(
              (candidate) => candidate.id === decision.candidateId,
            )
          : undefined;
      // The server owns contextual ranking and per-candidate suitability policy.
      // Validate its selected result here without reintroducing a majority cutoff.
      const accepted =
        decision.kind === 'selected' &&
        candidate !== undefined &&
        Number.isFinite(decision.probability) &&
        decision.probability >=
          (candidate.selectionMode === 'contextual' ? 0 : 0.8) &&
        decision.probability <= 1 &&
        Number.isFinite(decision.margin) &&
        decision.margin >=
          (candidate.selectionMode === 'contextual' ? 0 : 0.15) &&
        decision.margin <= 1 &&
        (candidate.selectionMode !== 'contextual' ||
          (typeof decision.suitability === 'number' &&
            decision.suitability >= 0 &&
            decision.suitability <= 1));
      const status: CanvasAutocompleteStatus = accepted
        ? 'ready'
        : decisionStatus(decision);
      const ranked = accepted && candidate ? [candidate] : [];
      if (
        accepted &&
        candidate?.selectionMode === 'contextual' &&
        decision.kind === 'selected'
      ) {
        for (const item of decision.ranking ?? []) {
          if (
            item.candidateId === candidate.id ||
            item.suitability < 0.7 ||
            item.probability <= (decision.noneProbability ?? 1)
          )
            continue;
          const additional = candidates.find((c) => c.id === item.candidateId);
          if (additional) ranked.push(additional);
        }
      }
      const queue = (options.prepareQueue ?? compatibleSuggestions)(ranked);
      publish({
        ...snapshot,
        status,
        suggestion: queue[0] ?? null,
        suggestions: queue,
        decision,
      });
    } catch {
      if (generation === currentGeneration)
        publish({ ...snapshot, status: 'error' });
    } finally {
      if (requestAbort === abort) {
        clearTimeout(deadline);
        requestAbort = undefined;
      }
    }
  }
  function publishReady(candidates: readonly CanvasSuggestion[]) {
    const queue = (options.prepareQueue ?? compatibleSuggestions)(candidates);
    publish({
      ...snapshot,
      status: queue.length ? 'ready' : 'idle',
      suggestion: queue[0] ?? null,
      suggestions: queue,
    });
  }
  async function accept(all: boolean) {
    const queue = snapshot.suggestions;
    const accepted = all ? queue : queue.slice(0, 1);
    const candidate = accepted[0];
    if (disposed || accepting || snapshot.status !== 'ready' || !candidate)
      return false;
    accepting = true;
    const currentGeneration = generation;
    const isCurrent = () => currentGeneration === generation;
    publish({ ...snapshot, status: 'accepting', suggestion: null });
    try {
      if (!isCurrent()) return false;
      const applied =
        accepted.length === 1
          ? await options.apply(candidate, isCurrent)
          : ((await options.applyAll?.(accepted, isCurrent)) ?? false);
      if (!isCurrent()) return applied;
      if (!applied) {
        invalidate();
        return false;
      }
      const remaining =
        options.rebaseQueue?.(queue.slice(accepted.length), accepted) ?? [];
      if (!isCurrent()) return applied;
      if (remaining.length) {
        generation++;
        snapshot = { ...snapshot, continuing: true };
        publishReady(remaining);
        return true;
      }
      // Apply-all completes the visible batch; it never commits unseen future suggestions.
      const last = accepted[accepted.length - 1]!;
      const next =
        !all && last.kind === 'insert' && last.seriesAxis
          ? options.nextInSeries?.(last)
          : null;
      if (!isCurrent()) return applied;
      if (next) {
        generation++;
        snapshot = { ...snapshot, continuing: true, decision: null };
        publishReady([next]);
      } else if (!(last.kind === 'insert' && last.seriesAxis)) {
        if (snapshot.mode === 'jev' && options.nextComposition) {
          const composition = options.nextComposition(last);
          if (!isCurrent()) return applied;
          if (composition) {
            generation++;
            snapshot = { ...snapshot, continuing: true, decision: null };
            void select([], generation, composition);
          } else invalidate();
          return true;
        }
        const candidates = options.nextCandidates?.(last) ?? [];
        if (!isCurrent()) return applied;
        if (candidates.length) {
          generation++;
          snapshot = { ...snapshot, continuing: true, decision: null };
          if (snapshot.mode === 'local') publishReady(candidates);
          else void select(candidates, generation);
        } else invalidate();
      } else invalidate();
      return applied;
    } catch {
      if (isCurrent())
        publish({ ...snapshot, status: 'error', suggestion: null });
      return false;
    } finally {
      accepting = false;
    }
  }
  function schedule(
    candidates: readonly CanvasSuggestion[],
    composition?: CanvasComposition,
  ) {
    // Recorder notifications during an accepted transaction must not revoke it.
    if (disposed || accepting) return;
    invalidate();
    if ((!candidates.length && !composition) || snapshot.mode === 'off') return;
    const currentGeneration = generation;
    publish({ ...snapshot, status: 'debouncing' });
    if (generation !== currentGeneration) return;
    // Composition is offered after editor gesture settlement. Coalesce this
    // turn without adding the legacy second 150 ms idle delay.
    debounce = setTimeout(
      () => {
        if (generation !== currentGeneration) return;
        if (snapshot.mode === 'local') publishReady(candidates);
        else void select(candidates, currentGeneration, composition);
      },
      composition ? 0 : 150,
    );
  }
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      if (!disposed) listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setMode(mode: CanvasAutocompleteMode) {
      if (disposed) return;
      snapshot = { ...snapshot, mode };
      invalidate();
    },
    offer(value: CanvasSuggestion | readonly CanvasSuggestion[] | null) {
      if (disposed) return;
      const candidates = value === null ? [] : 'id' in value ? [value] : value;
      schedule(candidates);
    },
    offerComposition(composition: CanvasComposition | null) {
      schedule([], composition ?? undefined);
    },
    invalidate,
    accept: () => accept(false),
    acceptAll: () => accept(true),
    dismiss: invalidate,
    dispose() {
      listeners.clear();
      invalidate();
      disposed = true;
    },
  };
}

export type CanvasAutocompleteController = ReturnType<
  typeof createCanvasAutocompleteController
>;
