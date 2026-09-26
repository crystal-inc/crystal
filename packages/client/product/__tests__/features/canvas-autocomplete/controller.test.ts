import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  CanvasAutocompleteLegacyDecision,
  CanvasAutocompleteRequest,
} from '@repo/api-contracts';
import type { CanvasComposition } from '@/features/canvas-autocomplete/actionSpace';
import type { CanvasContinuation } from '@/features/canvas-autocomplete/continuation';
import {
  createCanvasAutocompleteController,
  type CanvasAutocompleteControllerOptions,
} from '@/features/canvas-autocomplete/controller';

const candidate: CanvasContinuation = {
  id: 'repeat_property',
  pageId: 'page',
  revision: 'revision-a',
  property: 'opacity',
  before: 1,
  after: 0.5,
  targetIds: ['remaining'],
  targets: [],
  evidenceIds: ['first', 'second'],
  label: 'Set opacity to 0.5 on 1 matching element',
  context: 'Two matching opacity edits.',
};
const selected: CanvasAutocompleteLegacyDecision = {
  kind: 'selected',
  candidateId: 'repeat_property',
  probability: 0.95,
  margin: 0.9,
  model: 'jev-1.13.0',
  inputTokens: 80,
  elapsedMs: 40,
};
const cleanup: (() => void)[] = [];
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  for (const dispose of cleanup.splice(0)) dispose();
  vi.useRealTimers();
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function fixture(overrides: Partial<CanvasAutocompleteControllerOptions> = {}) {
  const requests: CanvasAutocompleteRequest[] = [];
  const controller = createCanvasAutocompleteController({
    workspaceId: 'workspace',
    select: async (request) => {
      requests.push(request);
      return selected;
    },
    apply: async () => true,
    ...overrides,
  });
  cleanup.push(controller.dispose);
  return { controller, requests };
}

describe('canvas autocomplete controller', () => {
  it('queues independently suitable Jev choices and excludes conflicting or weak alternatives', async () => {
    const first = { ...candidate, selectionMode: 'contextual' as const };
    const second = { ...first, id: 'second', targetIds: ['another'] };
    const alternative = { ...first, id: 'alternative', after: 0.3 };
    const weak = { ...first, id: 'weak', targetIds: ['weak-target'] };
    const { controller } = fixture({
      select: async () => ({
        ...selected,
        probability: 0.4,
        suitability: 0.9,
        noneProbability: 0.05,
        ranking: [
          { candidateId: first.id, probability: 0.4, suitability: 0.9 },
          { candidateId: second.id, probability: 0.3, suitability: 0.85 },
          { candidateId: alternative.id, probability: 0.15, suitability: 0.8 },
          { candidateId: weak.id, probability: 0.1, suitability: 0.2 },
        ],
      }),
    });
    controller.setMode('jev');
    controller.offer([first, second, alternative, weak]);
    await vi.advanceTimersByTimeAsync(150);
    expect(controller.getSnapshot().suggestions).toEqual([first, second]);
  });
  it('cancels a pending follow-up without reviving it when Jev responds late', async () => {
    const response = deferred<CanvasAutocompleteLegacyDecision>();
    const next = { ...candidate, id: 'next', revision: 'revision-b' };
    const select = vi
      .fn()
      .mockResolvedValueOnce(selected)
      .mockImplementationOnce(() => response.promise);
    const { controller } = fixture({ select, nextCandidates: () => [next] });
    controller.setMode('jev');
    controller.offer(candidate);
    await vi.advanceTimersByTimeAsync(150);
    await controller.accept();
    expect(controller.getSnapshot()).toMatchObject({
      status: 'selecting',
      continuing: true,
    });
    controller.dismiss();
    response.resolve({ ...selected, candidateId: 'next' });
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.getSnapshot()).toMatchObject({
      status: 'idle',
      suggestion: null,
      continuing: false,
    });
    expect(select).toHaveBeenCalledTimes(2);
  });
  it('asks Jev again after accepting a property and respects abstention on the next step', async () => {
    const next = {
      ...candidate,
      id: 'next',
      revision: 'revision-b',
      context: 'Updated document',
    };
    const select = vi
      .fn()
      .mockResolvedValueOnce(selected)
      .mockResolvedValueOnce({
        kind: 'none',
        reason: 'abstained',
        model: 'jev-1.13.0',
        inputTokens: 80,
        elapsedMs: 40,
      });
    const nextCandidates = vi.fn(() => [next]);
    const { controller } = fixture({ select, nextCandidates });
    controller.setMode('jev');
    controller.offer(candidate);
    await vi.advanceTimersByTimeAsync(150);
    await controller.accept();
    await vi.advanceTimersByTimeAsync(0);
    expect(nextCandidates).toHaveBeenCalledWith(candidate);
    expect(select).toHaveBeenCalledTimes(2);
    expect(select.mock.calls[1]?.[0]).toMatchObject({
      context: 'Updated document',
      candidates: [{ id: 'next' }],
    });
    expect(controller.getSnapshot()).toMatchObject({
      status: 'abstained',
      suggestion: null,
    });
  });
  it('sends competing contextual edits and previews the candidate selected by Jev', async () => {
    const second: CanvasContinuation = {
      ...candidate,
      id: 'second',
      selectionMode: 'contextual',
      property: 'cornerRadius',
      after: 16,
    };
    const { controller, requests } = fixture({
      select: async (request) => {
        requests.push(request);
        return {
          ...selected,
          candidateId: 'second',
          probability: 0.35,
          margin: 0.01,
          suitability: 0.9,
        };
      },
    });
    controller.setMode('jev');
    controller.offer([{ ...second, id: 'first', after: 24 }, second]);
    await vi.advanceTimersByTimeAsync(150);
    expect(requests[0]?.candidates.map((c) => c.id)).toEqual([
      'first',
      'second',
    ]);
    expect(requests[0]?.contextual).toBe(true);
    expect(controller.getSnapshot().suggestion).toEqual(second);
  });
  it.each(['invalidate', 'dismiss', 'off', 'clear', 'dispose'] as const)(
    'does not restore a suggestion after %s cancels a pending request',
    async (action) => {
      const response = deferred<CanvasAutocompleteLegacyDecision>();
      const { controller } = fixture({ select: () => response.promise });
      controller.setMode('jev');
      controller.offer(candidate);
      await vi.advanceTimersByTimeAsync(150);
      expect(controller.getSnapshot().status).toBe('selecting');
      if (action === 'off') controller.setMode('off');
      else if (action === 'clear') controller.offer(null);
      else controller[action]();
      response.resolve(selected);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(controller.getSnapshot().suggestion).toBeNull();
    },
  );

  it('cannot be restarted after disposal', async () => {
    const { controller, requests } = fixture();
    controller.dispose();
    controller.setMode('jev');
    controller.offer(candidate);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(requests).toEqual([]);
    expect(controller.getSnapshot().suggestion).toBeNull();
  });

  it('honors synchronous invalidation from a subscriber before requesting a selection', async () => {
    const { controller, requests } = fixture();
    controller.subscribe(() => {
      if (controller.getSnapshot().status === 'selecting')
        controller.invalidate();
    });
    controller.setMode('jev');
    controller.offer(candidate);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(requests).toEqual([]);
    expect(controller.getSnapshot().suggestion).toBeNull();
  });

  it('accepts once while preserving write authority across its own recorder reset', async () => {
    const finish = deferred<boolean>();
    const writes: string[] = [];
    let current: (() => boolean) | undefined;
    const { controller } = fixture({
      apply: async (suggestion, isCurrent) => {
        current = isCurrent;
        if (!(await finish.promise) || !isCurrent()) return false;
        writes.push(...suggestion.targetIds);
        return true;
      },
    });
    controller.setMode('local');
    controller.offer(candidate);
    await vi.advanceTimersByTimeAsync(150);
    const first = controller.accept();
    expect(controller.getSnapshot().status).toBe('accepting');
    controller.offer(null);
    expect(current?.()).toBe(true);
    expect(await controller.accept()).toBe(false);
    finish.resolve(true);
    expect(await first).toBe(true);
    expect(writes).toEqual(['remaining']);
    expect(controller.getSnapshot()).toMatchObject({
      status: 'idle',
      suggestion: null,
    });
  });

  it('revokes pending acceptance when the editor explicitly invalidates its context', async () => {
    const finish = deferred<boolean>();
    const writes: string[] = [];
    const { controller } = fixture({
      apply: async (suggestion, isCurrent) => {
        await finish.promise;
        if (!isCurrent()) return false;
        writes.push(...suggestion.targetIds);
        return true;
      },
    });
    controller.setMode('local');
    controller.offer(candidate);
    await vi.advanceTimersByTimeAsync(150);
    const pending = controller.accept();
    expect(controller.getSnapshot().status).toBe('accepting');
    controller.invalidate();
    finish.resolve(true);
    expect(await pending).toBe(false);
    expect(writes).toEqual([]);
    expect(controller.getSnapshot().suggestion).toBeNull();
  });

  it.each([
    { ...selected, candidateId: 'not_offered' },
    { ...selected, probability: 0.79 },
    { ...selected, margin: 0.14 },
    { ...selected, probability: Number.NaN },
  ])(
    'withholds unrecognized or weak selections ($candidateId, $probability, $margin)',
    async (decision) => {
      const { controller } = fixture({ select: async () => decision });
      controller.setMode('jev');
      controller.offer(candidate);
      await vi.advanceTimersByTimeAsync(150);
      expect(controller.getSnapshot()).toMatchObject({
        status: 'abstained',
        suggestion: null,
      });
      expect(await controller.accept()).toBe(false);
    },
  );

  it('reports an unconfigured selector without silently choosing the local baseline', async () => {
    const { controller } = fixture({
      select: async () => ({
        kind: 'none',
        reason: 'unavailable',
        model: null,
        inputTokens: 0,
        elapsedMs: 0,
      }),
    });
    controller.setMode('jev');
    controller.offer(candidate);
    await vi.advanceTimersByTimeAsync(150);
    expect(controller.getSnapshot()).toMatchObject({
      status: 'unavailable',
      suggestion: null,
      decision: { kind: 'none', reason: 'unavailable' },
    });
  });

  it('stops waiting after the deadline without retrying or accepting a late result', async () => {
    const response = deferred<CanvasAutocompleteLegacyDecision>();
    const signals: AbortSignal[] = [];
    const { controller } = fixture({
      select: (_request, signal) => {
        signals.push(signal);
        return response.promise;
      },
    });
    controller.setMode('jev');
    controller.offer(candidate);
    await vi.advanceTimersByTimeAsync(1950);
    expect(controller.getSnapshot()).toMatchObject({
      status: 'timeout',
      suggestion: null,
      decision: { kind: 'none', reason: 'timeout' },
    });
    expect(signals[0]?.aborted).toBe(true);
    response.resolve(selected);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(controller.getSnapshot().suggestion).toBeNull();
    expect(signals).toHaveLength(1);
  });

  it('publishes only the latest response even when a cancelled transport still resolves', async () => {
    const first = deferred<CanvasAutocompleteLegacyDecision>();
    const second = deferred<CanvasAutocompleteLegacyDecision>();
    const signals: AbortSignal[] = [];
    const { controller } = fixture({
      select: (_request, signal) => {
        signals.push(signal);
        return signals.length === 1 ? first.promise : second.promise;
      },
    });
    controller.setMode('jev');
    controller.offer(candidate);
    await vi.advanceTimersByTimeAsync(150);
    expect(controller.getSnapshot().status).toBe('selecting');
    const next = { ...candidate, revision: 'revision-b', after: 0.25 };
    controller.offer(next);
    expect(signals[0]?.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(150);
    second.resolve(selected);
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.getSnapshot().suggestion).toBe(next);
    first.resolve(selected);
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.getSnapshot().suggestion).toBe(next);
  });
  it('keeps the experiment off until opted in and debounces the local baseline without network calls', async () => {
    const { controller, requests } = fixture();
    controller.offer(candidate);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(controller.getSnapshot()).toMatchObject({
      mode: 'off',
      status: 'off',
      suggestion: null,
    });
    expect(requests).toEqual([]);

    controller.setMode('local');
    controller.offer(candidate);
    expect(controller.getSnapshot().suggestion).toBeNull();
    await vi.advanceTimersByTimeAsync(150);
    expect(controller.getSnapshot()).toMatchObject({
      mode: 'local',
      status: 'ready',
      suggestion: candidate,
    });
    expect(requests).toEqual([]);
  });
});

const composed: CanvasAutocompleteLegacyDecision = {
  kind: 'composed',
  model: 'jev-1.13.0',
  inputTokens: 120,
  elapsedMs: 80,
  choices: [
    {
      questionId: 'radius',
      optionId: 'reference',
      probability: 0.6,
      suitability: 0.9,
      confidence: 0.5,
      noneProbability: 0.05,
    },
  ],
};
function compositionFixture(
  compile = vi.fn(() => [candidate]),
): CanvasComposition {
  return {
    context: 'Selected element and broad workspace references',
    questions: [
      {
        id: 'radius',
        targetId: 'remaining',
        operation: 'Match radius',
        options: [
          {
            id: 'reference',
            description: 'Radius from the workspace reference',
          },
        ],
      },
    ],
    compile,
    rebase: (remaining) => remaining,
  };
}

it('starts settled composition on the next tick without a second idle delay', async () => {
  const requests: CanvasAutocompleteRequest[] = [];
  const composition = compositionFixture();
  const { controller } = fixture({
    select: async (request) => {
      requests.push(request);
      return composed;
    },
  });
  controller.setMode('jev');
  controller.offerComposition(composition);
  expect(requests).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(0);
  expect(requests[0]).toMatchObject({
    candidates: [],
    composition: { questions: composition.questions },
  });
  expect(composition.compile).toHaveBeenCalledWith(composed.choices);
  expect(controller.getSnapshot().suggestion).toEqual(candidate);
});

it('compiles composed choices in catalogue order, not by cross-question probability', async () => {
  const compile = vi.fn(() => [candidate]);
  const composition: CanvasComposition = {
    context: 'Two independent questions',
    questions: [
      {
        id: 'radius',
        targetId: 'remaining',
        operation: 'cornerRadius',
        options: [{ id: 'a', description: 'Radius 16' }],
      },
      {
        id: 'fade',
        targetId: 'remaining',
        operation: 'opacity',
        options: [{ id: 'b', description: 'Opacity 0.5' }],
      },
    ],
    compile,
    rebase: (remaining) => remaining,
  };
  const radius = {
    questionId: 'radius',
    optionId: 'a',
    probability: 0.55,
    confidence: 0.6,
    noneProbability: 0.45,
  };
  const fade = {
    questionId: 'fade',
    optionId: 'b',
    probability: 0.95,
    confidence: 0.9,
    noneProbability: 0.05,
  };
  const { controller } = fixture({
    select: async () => ({
      kind: 'composed',
      choices: [fade, radius],
      model: 'jev-test',
      inputTokens: 1,
      elapsedMs: 1,
    }),
  });
  controller.setMode('jev');
  controller.offerComposition(composition);
  await vi.advanceTimersByTimeAsync(0);
  expect(compile).toHaveBeenCalledWith([radius, fade]);
});

it('never compiles a composition response after the editor invalidates it', async () => {
  const response = deferred<CanvasAutocompleteLegacyDecision>();
  const composition = compositionFixture();
  const { controller } = fixture({ select: () => response.promise });
  controller.setMode('jev');
  controller.offerComposition(composition);
  await vi.advanceTimersByTimeAsync(150);
  controller.invalidate();
  response.resolve(composed);
  await vi.advanceTimersByTimeAsync(0);
  expect(composition.compile).not.toHaveBeenCalled();
  expect(controller.getSnapshot().suggestion).toBeNull();
});

it('allows the composition deadline but still cancels late responses', async () => {
  const response = deferred<CanvasAutocompleteLegacyDecision>();
  let requestSignal: AbortSignal | undefined;
  const composition = compositionFixture();
  const { controller } = fixture({
    select: (_request, signal) => {
      requestSignal = signal;
      return response.promise;
    },
  });
  controller.setMode('jev');
  controller.offerComposition(composition);
  await vi.advanceTimersByTimeAsync(2150);
  expect(controller.getSnapshot().status).toBe('selecting');
  expect(requestSignal?.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1500);
  expect(controller.getSnapshot().status).toBe('timeout');
  expect(requestSignal?.aborted).toBe(true);
  response.resolve(composed);
  await vi.advanceTimersByTimeAsync(0);
  expect(composition.compile).not.toHaveBeenCalled();
});

it('builds a fresh composition after Tab exhausts the queue', async () => {
  const next = compositionFixture(vi.fn(() => []));
  const nextComposition = vi.fn(() => next);
  const select = vi.fn(async () => composed);
  const { controller } = fixture({ select, nextComposition });
  controller.setMode('jev');
  controller.offerComposition(compositionFixture());
  await vi.advanceTimersByTimeAsync(150);
  await controller.accept();
  await vi.advanceTimersByTimeAsync(0);
  expect(nextComposition).toHaveBeenCalledWith(candidate);
  expect(select).toHaveBeenCalledTimes(2);
  expect(next.compile).toHaveBeenCalledWith(composed.choices);
  expect(controller.getSnapshot().status).toBe('abstained');
});
