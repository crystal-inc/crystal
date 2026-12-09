import {
  CanvasAutocompleteRejectionReasonSchema,
  MAX_COMPLETE_REQUEST_BYTES,
  type CanvasAutocompleteCompleteRequest,
  type CanvasAutocompleteDecision,
  type CanvasAutocompleteRejectionDetail,
  type CanvasAutocompleteRejectionReason,
} from '@repo/api-contracts';
import type { CrystalProjection } from '@repo/crystal-format';
import { devTrace, generateId } from '@repo/shared';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  acceptSuggestions,
  type AcceptOutcome,
} from '../accept/acceptSuggestion';
import type { Dismissals } from '../accept/dismissals';
import type { EditHistoryBuffer } from '../editHistory/editHistoryBuffer';
import type { PatchPreview } from '../preview/patchPreview';
import type {
  AutocompleteShape,
  CompletionVerdict,
  RejectedCompletion,
  RejectionReason,
  Suggestion,
} from '../types';
import { admitCompletion } from '../validation/admitCompletion';
import { geometricFallback } from '../validation/geometricFallback';
import { canonicalPatchKey } from '../voting/canonicalPatchKey';
import { selectWinner } from '../voting/selectWinner';
import { windowMaxChars } from '../window/budget';
import { buildEditRequest, type EditRequest } from '../window/buildEditRequest';
import {
  buildInsertRequest,
  type InsertRequest,
} from '../window/buildInsertRequest';
import { focusParent } from '../window/windowDocument';
import type { AutocompleteTransport } from './transport';

export type SessionStatus = 'idle' | 'requesting' | 'ready' | 'accepting';

export interface SessionSnapshot {
  readonly status: SessionStatus;
  readonly suggestion: Suggestion | null;
  readonly lastRejection: RejectionReason | null;
}

export type SessionTrigger =
  | { kind: 'action' }
  | { kind: 'selection' }
  | { kind: 'accepted'; focusIds: readonly string[] };

export interface SessionDeps {
  doc: WorkspaceDoc;
  projection: CrystalProjection;
  transport: AutocompleteTransport;
  editHistory: EditHistoryBuffer;
  preview: PatchPreview;
  dismissals: Dismissals;
  getPageId(): string | null;
  getFocusIds(): readonly string[];
  canSuggest(): boolean;
  propagationEnabled(): boolean;
  /** Called after a suggestion landed, with the ids it created; the installer moves the selection there. */
  onApplied?(createdIds: readonly string[]): void;
  now?(): number;
  debounceMs?: number;
  requestId?(): string;
}

export interface AutocompleteSession {
  getSnapshot(): SessionSnapshot;
  subscribe(listener: () => void): () => void;
  schedule(trigger: SessionTrigger): void;
  invalidate(): void;
  dismiss(): void;
  accept(): Promise<void>;
  acceptAll(): Promise<void>;
  dispose(): void;
}

const K: Record<AutocompleteShape, number> = { insert: 3, edit: 1 };
const DEFAULT_DEBOUNCE_MS = 150;
/** The API's per-account limiter resets within one minute. */
const RATE_LIMIT_COOLDOWN_MS = 60_000;

/**
 * A rejection is reported only when its reason is one the contract's CLOSED set names; anything
 * else — an apply reason the set does not carry, the client-only `provider-error` — is a bare
 * `rejected`.
 */
function reportableRejection(
  reason: string | undefined,
): CanvasAutocompleteRejectionReason | undefined {
  const parsed = CanvasAutocompleteRejectionReasonSchema.safeParse(reason);
  return parsed.success ? parsed.data : undefined;
}

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const encoder = new TextEncoder();

/** The UTF-8 size of the text fields the contract bounds together — the same sum the server checks. */
function requestTextBytes(request: InsertRequest | EditRequest): number {
  const fields =
    request.shape === 'insert'
      ? [request.prompt, request.suffix]
      : [request.prompt, request.region, ...request.editHistory];
  return fields.reduce(
    (sum, field) => sum + encoder.encode(field).byteLength,
    0,
  );
}

/**
 * One suggestion at a time for one document: debounce a trigger, ask the model, validate and vote
 * the replies, show the winner as a ghost, and settle what the user did with it. Every outcome is
 * reported with the request id and a decision only — never design content.
 */
export function createAutocompleteSession(
  deps: SessionDeps,
): AutocompleteSession {
  const now = deps.now ?? (() => Date.now());
  const debounceMs = deps.debounceMs ?? DEFAULT_DEBOUNCE_MS;
  const nextRequestId = deps.requestId ?? (() => `ac-${generateId()}`);
  const listeners = new Set<() => void>();
  let snapshot: SessionSnapshot = {
    status: 'idle',
    suggestion: null,
    lastRejection: null,
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let inflight: { controller: AbortController; requestId: string } | null =
    null;
  let pendingFocus: readonly string[] | null = null;
  let disposed = false;
  let retryNotBefore = 0;

  const emit = (next: Partial<SessionSnapshot>): void => {
    snapshot = { ...snapshot, ...next };
    for (const listener of listeners) listener();
  };

  const report = (
    requestId: string,
    decision: CanvasAutocompleteDecision,
    rejection?: RejectionReason,
    diagnostic?: CanvasAutocompleteRejectionDetail,
  ): void => {
    const input = { workspaceId: deps.doc.id, requestId, decision };
    const reason =
      decision === 'rejected' ? reportableRejection(rejection) : undefined;
    const reportInput =
      reason !== undefined
        ? {
            ...input,
            rejection: reason,
            ...(reason === 'invalid-attrs' && diagnostic !== undefined
              ? { rejectionDetail: diagnostic }
              : {}),
          }
        : input;
    void deps.transport.report(reportInput).catch(() => undefined);
  };

  const abortInflight = (): void => {
    if (!inflight) return;
    inflight.controller.abort();
    report(inflight.requestId, 'superseded');
    inflight = null;
  };

  /** Drops the in-flight request and the visible suggestion; `decision` is what the latter is reported as. */
  const cancel = (decision: 'superseded' | null): void => {
    abortInflight();
    const current = snapshot.suggestion;
    deps.preview.clear();
    if (current && decision) report(current.requestId, decision);
    if (current || snapshot.status !== 'idle')
      emit({ status: 'idle', suggestion: null });
  };

  const pickRequest = (
    pageId: string,
    focusIds: readonly string[],
    maxChars: number,
  ): InsertRequest | EditRequest | null => {
    const doc = deps.projection.current();
    const recent = deps.editHistory
      .recent(now())
      .filter((entry) => entry.pageId === pageId);
    const last = recent[recent.length - 1];
    const focus = focusParent(doc, focusIds);
    const sameScope = (entry: typeof last): boolean =>
      entry !== undefined &&
      focus !== null &&
      entry.nodeIds.length > 0 &&
      entry.nodeIds.every((id) => {
        const node = doc.nodes.get(id);
        return (
          node?.pageId === focus.pageId && node.parentId === focus.parentId
        );
      });
    if (deps.propagationEnabled() && sameScope(last)) {
      const edit = buildEditRequest(doc, {
        pageId,
        focusIds,
        editHistory: recent.filter(sameScope).map((entry) => entry.unidiff),
        cursorAfterId: focus!.afterId,
        maxChars,
        intent: last?.changes.length === 1 ? last.changes[0] : undefined,
      });
      if (edit) return edit;
    }
    return buildInsertRequest(doc, { pageId, focusIds, maxChars });
  };

  /**
   * The window always expands the focus subtree in full, so a large artboard can print past the
   * token budget — or past the contract's byte ceiling, which the server would refuse. Neither is
   * worth asking: the request is skipped here, where the size is known, rather than failing there.
   */
  const buildRequest = (
    pageId: string,
    focusIds: readonly string[],
  ): InsertRequest | EditRequest | null => {
    const maxChars = windowMaxChars();
    const request = pickRequest(pageId, focusIds, maxChars);
    if (!request) return null;
    const windowChars = request.window.text.length;
    const bytes = requestTextBytes(request);
    if (windowChars > maxChars || bytes > MAX_COMPLETE_REQUEST_BYTES) {
      devTrace('autocomplete.window-too-large', () => ({
        shape: request.shape,
        windowChars,
        maxChars,
        bytes,
        maxBytes: MAX_COMPLETE_REQUEST_BYTES,
      }));
      return null;
    }
    return request;
  };

  const wireRequest = (
    request: InsertRequest | EditRequest,
    requestId: string,
  ): CanvasAutocompleteCompleteRequest => {
    const base = {
      workspaceId: deps.doc.id,
      requestId,
      prompt: request.prompt,
      k: K[request.shape],
    };
    // The contract refuses an insert request that carries a region or an edit history.
    return request.shape === 'insert'
      ? { ...base, shape: 'insert', suffix: request.suffix }
      : {
          ...base,
          shape: 'edit',
          region: request.region,
          editHistory: [...request.editHistory],
        };
  };

  const verdictsOf = (
    request: InsertRequest | EditRequest,
    completions: readonly {
      text: string;
      finishReason: 'stop' | 'length' | 'error';
    }[],
    authored: ReadonlySet<string>,
  ): CompletionVerdict[] =>
    completions.map((completion) =>
      admitCompletion(request, completion, authored),
    );

  const run = async (): Promise<void> => {
    if (disposed || !deps.canSuggest()) return;
    const pageId = deps.getPageId();
    const focusIds = pendingFocus ?? deps.getFocusIds();
    pendingFocus = null;
    if (!pageId || focusIds.length === 0) return;
    let request: InsertRequest | EditRequest | null;
    try {
      request = buildRequest(pageId, focusIds);
    } catch (error) {
      // The window re-parses its own printed text strictly; a drift there is a failed request, not a crash.
      devTrace('autocomplete.request-failed', () => ({
        stage: 'window',
        error: errorMessage(error),
      }));
      return;
    }
    if (!request) return;
    abortInflight();
    const controller = new AbortController();
    const requestId = nextRequestId();
    const revision = deps.projection.revision;
    const shape = request.shape;
    const k = K[shape];
    const startedAt = now();
    inflight = { controller, requestId };
    emit({ status: 'requesting' });
    try {
      const response = await deps.transport.complete(
        wireRequest(request, requestId),
        controller.signal,
      );
      if (controller.signal.aborted || inflight?.requestId !== requestId)
        return;
      inflight = null;
      const verdicts = verdictsOf(
        request,
        response.completions,
        deps.editHistory.authoredKeys(pageId),
      );
      const voted = selectWinner(verdicts, k);
      let local: {
        completion: Extract<CompletionVerdict, { kind: 'patch' }>;
        key: string;
        votes: number;
      } | null = null;
      if (
        !('votes' in voted) &&
        request.shape === 'insert' &&
        verdicts.length > 0 &&
        verdicts.every(
          (verdict) =>
            verdict.kind === 'rejected' && verdict.reason !== 'provider-error',
        )
      ) {
        const completion = geometricFallback(
          request,
          deps.editHistory.authoredKeys(pageId),
        );
        if (completion)
          local = { completion, key: canonicalPatchKey(completion), votes: 0 };
      }
      const winner = local ?? voted;
      devTrace('autocomplete.request', () => ({
        requestId,
        shape,
        k,
        revision,
        elapsedMs: now() - startedAt,
        providerMs: response.timings.providerMs,
        verdicts: verdicts.map((v) =>
          v.kind === 'patch'
            ? 'patch'
            : v.diagnostic
              ? `${v.reason}:${v.diagnostic}`
              : v.reason,
        ),
        winner: local
          ? 'geometric-fallback'
          : 'votes' in winner
            ? winner.votes
            : winner.reason,
      }));
      if (!('votes' in winner)) {
        // The model's own failure explains the outcome better than a slot the provider never filled.
        const rejections = verdicts.filter(
          (v): v is RejectedCompletion => v.kind === 'rejected',
        );
        const firstRejection =
          rejections.find((v) => v.reason !== 'provider-error') ??
          rejections[0];
        const reason: RejectionReason =
          winner.reason === 'no-consensus'
            ? 'no-consensus'
            : (firstRejection?.reason ?? 'unparseable');
        report(requestId, 'rejected', reason, firstRejection?.diagnostic);
        emit({ status: 'idle', suggestion: null, lastRejection: reason });
        return;
      }
      if (deps.dismissals.has(pageId, winner.key)) {
        // "Dismissed before" has no name in the contract's closed set, so it goes out bare.
        report(requestId, 'rejected');
        emit({
          status: 'idle',
          suggestion: null,
          lastRejection: 'no-consensus',
        });
        return;
      }
      // The overlay cannot tell which page it belongs to: a reply for a page no longer active is stale.
      if (
        deps.projection.revision !== revision ||
        deps.getPageId() !== pageId ||
        !deps.canSuggest()
      ) {
        report(requestId, 'superseded');
        emit({ status: 'idle', suggestion: null });
        return;
      }
      const suggestion: Suggestion = {
        requestId,
        shape,
        pageId,
        revision,
        completion: winner.completion,
        key: winner.key,
        votes: winner.votes,
      };
      let shown: boolean;
      try {
        shown = deps.preview.show(winner.completion);
      } catch (error) {
        devTrace('autocomplete.request-failed', () => ({
          requestId,
          stage: 'preview',
          error: errorMessage(error),
        }));
        report(requestId, 'rejected');
        emit({ status: 'idle', suggestion: null });
        return;
      }
      if (!shown) {
        report(requestId, 'superseded');
        emit({ status: 'idle', suggestion: null });
        return;
      }
      emit({ status: 'ready', suggestion, lastRejection: null });
    } catch (error) {
      if (inflight?.requestId === requestId) inflight = null;
      if (controller.signal.aborted) return;
      if (
        typeof error === 'object' &&
        error !== null &&
        'status' in error &&
        error.status === 429
      )
        retryNotBefore = now() + RATE_LIMIT_COOLDOWN_MS;
      devTrace('autocomplete.request-failed', () => ({
        requestId,
        shape,
        stage: 'transport',
        error: errorMessage(error),
      }));
      emit({ status: 'idle', suggestion: null });
    }
  };

  const schedule = (trigger: SessionTrigger): void => {
    if (disposed) return;
    clearTimeout(timer);
    // A new trigger answers a newer state: whatever was asked or shown before is superseded.
    cancel(trigger.kind === 'accepted' ? null : 'superseded');
    pendingFocus = trigger.kind === 'accepted' ? trigger.focusIds : null;
    const cooldownMs = Math.max(0, retryNotBefore - now());
    if (trigger.kind === 'accepted' && cooldownMs === 0) {
      void run();
      return;
    }
    timer = setTimeout(() => void run(), Math.max(debounceMs, cooldownMs));
  };

  const acceptMany = async (
    suggestions: readonly Suggestion[],
  ): Promise<void> => {
    const [first] = suggestions;
    if (!first || snapshot.status === 'accepting' || disposed) return;
    deps.preview.clear();
    emit({ status: 'accepting' });
    let outcome: AcceptOutcome;
    try {
      outcome = await acceptSuggestions({
        doc: deps.doc,
        suggestions,
        currentRevision: () => deps.projection.revision,
      });
    } catch (error) {
      // An engine throw escapes the action as an `AtomicError`; the action rolled back.
      devTrace('autocomplete.request-failed', () => ({
        requestId: first.requestId,
        stage: 'accept',
        error: errorMessage(error),
      }));
      report(first.requestId, 'rejected');
      emit({ status: 'idle', suggestion: null });
      return;
    }
    if (outcome.kind === 'applied') {
      report(first.requestId, 'accepted');
      // What the user took is theirs now: a later suggestion may not overwrite it.
      for (const s of suggestions) {
        for (const op of s.completion.patch) {
          if (op.op === 'set') {
            for (const attr of [...Object.keys(op.attrs), ...op.unset])
              deps.editHistory.markAuthored(s.pageId, op.id, attr);
          } else if (op.op === 'text') {
            deps.editHistory.markAuthored(s.pageId, op.id, 'text');
          }
        }
      }
      emit({ status: 'idle', suggestion: null });
      if (outcome.createdIds.length > 0 && !disposed) {
        deps.onApplied?.(outcome.createdIds);
        schedule({ kind: 'accepted', focusIds: outcome.createdIds });
      }
      return;
    }
    if (outcome.kind === 'stale') report(first.requestId, 'superseded');
    else
      report(
        first.requestId,
        'rejected',
        reportableRejection(outcome.rejected[0]?.reason),
      );
    emit({ status: 'idle', suggestion: null });
  };

  const invalidate = (): void => {
    clearTimeout(timer);
    pendingFocus = null;
    cancel('superseded');
  };

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    schedule,
    invalidate,
    dismiss() {
      const current = snapshot.suggestion;
      if (!current) {
        invalidate();
        return;
      }
      clearTimeout(timer);
      deps.dismissals.add(current.pageId, current.key);
      deps.preview.clear();
      report(current.requestId, 'dismissed');
      emit({ status: 'idle', suggestion: null });
    },
    accept: () => acceptMany(snapshot.suggestion ? [snapshot.suggestion] : []),
    // v1 holds one suggestion at a time; the queue is the `accepted` follow-up chain. Shift+Tab keeps its own entry.
    acceptAll: () =>
      acceptMany(snapshot.suggestion ? [snapshot.suggestion] : []),
    dispose() {
      disposed = true;
      clearTimeout(timer);
      inflight?.controller.abort();
      inflight = null;
      deps.preview.clear();
      listeners.clear();
    },
  };
}
