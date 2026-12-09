import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createNode } from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import { installDevTrace, uniformValue } from '@repo/shared';
import type { CanvasAutocompleteCompleteResponse } from '@repo/api-contracts';
import insertFixture from '../__fixtures__/inception/insert-sibling.json';
import { acquireProjection } from '@/features/canvas-autocomplete/projection/docProjection';
import { createEditHistoryBuffer } from '@/features/canvas-autocomplete/editHistory/editHistoryBuffer';
import { createPatchPreview } from '@/features/canvas-autocomplete/preview/patchPreview';
import { createDismissals } from '@/features/canvas-autocomplete/accept/dismissals';
import { createAutocompleteSession } from '@/features/canvas-autocomplete/runtime/session';
import type { AutocompleteTransport } from '@/features/canvas-autocomplete/runtime/transport';
import { windowMaxChars } from '@/features/canvas-autocomplete/window/budget';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';

const fixture = insertFixture as CanvasAutocompleteCompleteResponse;
const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
  vi.useRealTimers();
});

async function setup(
  overrides: Partial<Parameters<typeof createAutocompleteSession>[0]> = {},
) {
  vi.useFakeTimers();
  const doc = await WorkspaceTesting.open({
    workspaceId: `session-${crypto.randomUUID()}`,
  });
  const page = doc.getPages()[0]!;
  page.sceneGraph.addNode(
    {
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 400, height: 100, rotation: 0 },
      }),
      id: 'f1',
    },
    null,
  );
  for (const [i, id] of ['a', 'b'].entries())
    page.sceneGraph.addNode(
      {
        ...createNode('rect', {
          transform: { x: i * 120, y: 0, width: 100, height: 80, rotation: 0 },
          cornerRadius: { cornerRadius: uniformValue(0) },
        }),
        id,
      },
      'f1',
    );
  const handle = acquireProjection(doc);
  const local = new LocalScene(page.sceneGraph);
  const transport: AutocompleteTransport = {
    complete: vi.fn(async () => fixture),
    report: vi.fn(async () => undefined),
  };
  const editHistory = createEditHistoryBuffer({
    doc,
    projection: handle.projection,
  });
  const session = createAutocompleteSession({
    doc,
    projection: handle.projection,
    transport,
    editHistory,
    preview: createPatchPreview(() => local),
    dismissals: createDismissals(),
    getPageId: () => page.id,
    getFocusIds: () => ['b'],
    canSuggest: () => true,
    propagationEnabled: () => false,
    debounceMs: 150,
    requestId: () => 'r1',
    ...overrides,
  });
  cleanups.push(() => {
    session.dispose();
    editHistory.dispose();
    handle.release();
  });
  return {
    doc,
    page,
    session,
    transport: overrides.transport ?? transport,
    local,
    projection: handle.projection,
  };
}

const completeMock = (transport: AutocompleteTransport) =>
  transport.complete as ReturnType<typeof vi.fn>;
function allSlots(
  text: string,
  finishReason: 'stop' | 'length' | 'error' = 'stop',
): CanvasAutocompleteCompleteResponse {
  return {
    completions: [0, 1, 2].map(() => ({ text, finishReason, latencyMs: 1 })),
    timings: { totalMs: 1, providerMs: 1 },
  };
}

describe('autocomplete session', () => {
  it('waits for the rate-limit window before requesting again after a 429', async () => {
    const complete = vi
      .fn<AutocompleteTransport['complete']>()
      .mockRejectedValueOnce(
        Object.assign(new Error('rate limited'), { status: 429 }),
      )
      .mockResolvedValue(fixture);
    const { session, local } = await setup({
      transport: {
        complete,
        report: vi.fn(async () => undefined),
      },
    });
    session.schedule({ kind: 'selection' });
    await vi.advanceTimersByTimeAsync(150);
    expect(complete).toHaveBeenCalledTimes(1);
    expect(local.isEmpty()).toBe(true);
    session.invalidate();
    session.schedule({ kind: 'selection' });
    await vi.advanceTimersByTimeAsync(150);
    expect(complete).toHaveBeenCalledTimes(1);
    session.schedule({ kind: 'action' });
    await vi.advanceTimersByTimeAsync(59_849);
    expect(complete).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(complete).toHaveBeenCalledTimes(2);
    expect(session.getSnapshot().status).toBe('ready');
  });

  it('debounces, votes across generated IDs and accepts the selected ghost', async () => {
    const onApplied = vi.fn();
    const { session, transport, page, local } = await setup({ onApplied });
    session.schedule({ kind: 'selection' });
    expect(session.getSnapshot().status).toBe('idle');
    await vi.advanceTimersByTimeAsync(150);
    expect(transport.complete).toHaveBeenCalledTimes(1);
    const [input] = completeMock(transport).mock.calls[0]!;
    expect(input.shape).toBe('insert');
    expect(input.k).toBe(3);
    // The contract refuses an insert request that carries an edit history.
    expect(input).not.toHaveProperty('editHistory');
    expect(input).not.toHaveProperty('region');
    await vi.runAllTimersAsync();
    const snapshot = session.getSnapshot();
    expect(snapshot.status).toBe('ready');
    expect(snapshot.suggestion?.votes).toBe(2);
    expect(snapshot.suggestion?.completion.addedIds).toEqual(['m1']);
    expect(local.size().ghosts).toBe(1);

    await session.accept();
    expect(page.sceneGraph.getNode('m1')?.parentId).toBe('f1');
    expect(local.isEmpty()).toBe(true);
    expect(transport.report).toHaveBeenCalledWith({
      workspaceId: expect.any(String),
      requestId: 'r1',
      decision: 'accepted',
    });
    expect(onApplied).toHaveBeenCalledWith(['m1']);
    await vi.runAllTimersAsync();
    expect(transport.complete).toHaveBeenCalledTimes(2);
    expect(completeMock(transport).mock.calls[1]![0].prompt).toContain(
      'id="m1"',
    );
  });

  it('uses the same recent edit only when focus moves to a sibling', async () => {
    let focusId = 'unrelated';
    const { doc, page, session, transport } = await setup({
      propagationEnabled: () => true,
      getFocusIds: () => [focusId],
    });
    page.sceneGraph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 500, y: 0, width: 100, height: 80, rotation: 0 },
        }),
        id: 'unrelated',
      },
      null,
    );
    await runWorkspaceAction(doc, 'Change card radius', (m) => {
      m.scene(page.id).updateComponent('b', 'cornerRadius', {
        cornerRadius: uniformValue(12),
      });
    });
    session.schedule({ kind: 'selection' });
    await vi.advanceTimersByTimeAsync(150);
    expect(completeMock(transport).mock.calls[0]![0].shape).toBe('insert');

    session.invalidate();
    focusId = 'a';
    session.schedule({ kind: 'selection' });
    await vi.advanceTimersByTimeAsync(150);
    expect(transport.complete).toHaveBeenCalledTimes(2);
    const input = completeMock(transport).mock.calls[1]![0];
    expect(input.shape).toBe('edit');
    expect(input.region).toContain('id="a"');
    const cursorAt = input.region.indexOf('<|cursor|>');
    expect(cursorAt).toBeGreaterThan(input.region.indexOf('id="a"'));
    expect(cursorAt).toBeLessThan(input.region.indexOf('id="b"'));
  });

  it('propagates a recent radius edit across equivalent peers beyond the model rewrite', async () => {
    const complete = vi.fn<AutocompleteTransport['complete']>(async (input) => {
      expect(input.shape).toBe('edit');
      const region = input
        .region!.replace('<|cursor|>', '')
        .replace('id="b"', 'id="b" radius={12}');
      return {
        completions: [{ text: region, finishReason: 'stop', latencyMs: 1 }],
        timings: { totalMs: 1, providerMs: 1 },
      };
    });
    const { doc, page, session } = await setup({
      transport: { complete, report: vi.fn(async () => undefined) },
      propagationEnabled: () => true,
      getFocusIds: () => ['a'],
    });
    for (const [i, id] of ['c', 'd', 'e'].entries())
      page.sceneGraph.addNode(
        {
          ...createNode('rect', {
            transform: {
              x: (i + 2) * 120,
              y: 0,
              width: 100,
              height: 80,
              rotation: 0,
            },
            cornerRadius: { cornerRadius: uniformValue(0) },
          }),
          id,
        },
        'f1',
      );
    await runWorkspaceAction(doc, 'Change card radius', (m) => {
      m.scene(page.id).updateComponent('a', 'cornerRadius', {
        cornerRadius: uniformValue(12),
      });
    });
    session.schedule({ kind: 'action' });
    await vi.runAllTimersAsync();
    expect(complete).toHaveBeenCalledTimes(1);
    expect(session.getSnapshot().suggestion?.completion.changedIds).toEqual([
      'b',
      'c',
      'd',
      'e',
    ]);
  });

  it('abstains from a cut-off node and previews complete cards before a token-limited tail', async () => {
    const complete = vi
      .fn<AutocompleteTransport['complete']>()
      .mockResolvedValueOnce(
        allSlots('      <Rect id="cut" name="Cut" x={240', 'length'),
      )
      .mockResolvedValueOnce({
        ...fixture,
        completions: fixture.completions.map((completion) => ({
          ...completion,
          text: completion.text + '      <Rect id="cut" name="Cut" x={360',
          finishReason: 'length' as const,
        })),
      });
    const transport: AutocompleteTransport = {
      complete,
      report: vi.fn(async () => undefined),
    };
    const { session, local } = await setup({ transport });
    session.schedule({ kind: 'selection' });
    await vi.runAllTimersAsync();
    expect(session.getSnapshot()).toMatchObject({
      status: 'idle',
      suggestion: null,
      lastRejection: 'budget',
    });
    expect(local.isEmpty()).toBe(true);
    expect(transport.report).toHaveBeenCalledWith(
      expect.objectContaining({ decision: 'rejected', rejection: 'budget' }),
    );

    session.invalidate();
    session.schedule({ kind: 'selection' });
    await vi.runAllTimersAsync();
    expect(complete).toHaveBeenCalledTimes(2);
    expect(session.getSnapshot().status).toBe('ready');
    expect(session.getSnapshot().suggestion?.completion.addedIds).toHaveLength(
      1,
    );
    expect(local.size().ghosts).toBe(1);
  });

  it('uses the safe gap only for abstaining replies, never for a provider failure', async () => {
    const complete = vi
      .fn<AutocompleteTransport['complete']>()
      .mockResolvedValueOnce(allSlots('', 'error'))
      .mockResolvedValueOnce(allSlots(''))
      .mockResolvedValueOnce(
        allSlots(
          '      <Rect id="wrong" name="wrong" x={120} y={0} w={100} h={80} />\n',
        ),
      );
    const transport: AutocompleteTransport = {
      complete,
      report: vi.fn(async () => undefined),
    };
    const { page, session, local } = await setup({ transport });
    page.sceneGraph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 360, y: 0, width: 100, height: 80, rotation: 0 },
          cornerRadius: { cornerRadius: uniformValue(0) },
        }),
        id: 'c',
      },
      'f1',
    );
    session.schedule({ kind: 'selection' });
    await vi.runAllTimersAsync();
    expect(session.getSnapshot()).toMatchObject({
      status: 'idle',
      suggestion: null,
      lastRejection: 'provider-error',
    });
    expect(local.isEmpty()).toBe(true);
    expect(transport.report).toHaveBeenCalledWith({
      workspaceId: expect.any(String),
      requestId: 'r1',
      decision: 'rejected',
    });

    for (const requestCount of [2, 3]) {
      session.invalidate();
      expect(local.isEmpty()).toBe(true);
      session.schedule({ kind: 'selection' });
      await vi.runAllTimersAsync();
      expect(complete).toHaveBeenCalledTimes(requestCount);
      expect(session.getSnapshot().status).toBe('ready');
      expect(session.getSnapshot().suggestion?.votes).toBe(0);
      expect(session.getSnapshot().suggestion?.completion.patch).toEqual([
        expect.objectContaining({
          op: 'add',
          node: expect.objectContaining({
            attrs: expect.objectContaining({ x: 240 }),
          }),
        }),
      ]);
    }
  });

  it('keeps the visible prefix when a row continuation reaches a clipping frame edge', async () => {
    const transport: AutocompleteTransport = {
      complete: vi.fn(async () => ({
        ...fixture,
        completions: fixture.completions.map((c) => ({
          ...c,
          text:
            c.text +
            '      <Rect id="next" name="Next" x={360} y={0} w={100} h={80} />\n',
        })),
      })),
      report: vi.fn(async () => undefined),
    };
    const { session } = await setup({ transport });
    session.schedule({ kind: 'selection' });
    await vi.runAllTimersAsync();
    expect(session.getSnapshot().status).toBe('ready');
    expect(session.getSnapshot().suggestion?.completion.addedIds).toHaveLength(
      1,
    );
    expect(session.getSnapshot().suggestion?.completion.patch).toEqual([
      expect.objectContaining({
        op: 'add',
        node: expect.objectContaining({
          attrs: expect.objectContaining({ x: 240 }),
        }),
      }),
    ]);
  });

  it('cancels the previous request when rescheduled and reports superseded', async () => {
    // The first reply is slow, so it is genuinely in flight when the next trigger lands.
    let calls = 0;
    const complete = vi.fn(
      (_input: unknown, signal: AbortSignal) =>
        new Promise<CanvasAutocompleteCompleteResponse>((resolve, reject) => {
          calls += 1;
          const delay = calls === 1 ? 1_000 : 0;
          const timer = setTimeout(() => resolve(fixture), delay);
          signal.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(new DOMException('aborted', 'AbortError'));
          });
        }),
    );
    const transport: AutocompleteTransport = {
      complete,
      report: vi.fn(async () => undefined),
    };
    const { session } = await setup({
      transport,
      requestId: (() => {
        let n = 0;
        return () => `r${++n}`;
      })(),
    });
    session.schedule({ kind: 'selection' });
    await vi.advanceTimersByTimeAsync(150);
    expect(session.getSnapshot().status).toBe('requesting');
    session.schedule({ kind: 'selection' });
    await vi.runAllTimersAsync();
    expect(complete).toHaveBeenCalledTimes(2);
    expect(complete.mock.calls[0]![1].aborted).toBe(true);
    expect(transport.report).toHaveBeenCalledWith({
      workspaceId: expect.any(String),
      requestId: 'r1',
      decision: 'superseded',
    });
    expect(session.getSnapshot().suggestion?.requestId).toBe('r2');
  });

  it('dismiss silences the same patch for the page and reports dismissed', async () => {
    const { session, transport, local } = await setup();
    session.schedule({ kind: 'selection' });
    await vi.runAllTimersAsync();
    session.dismiss();
    expect(local.isEmpty()).toBe(true);
    expect(transport.report).toHaveBeenCalledWith(
      expect.objectContaining({ decision: 'dismissed' }),
    );
    session.schedule({ kind: 'selection' });
    await vi.runAllTimersAsync();
    expect(session.getSnapshot().suggestion).toBeNull();
    expect(session.getSnapshot().lastRejection).toBe('no-consensus');
    expect(local.isEmpty()).toBe(true);
  });

  it('a moved document between request and Tab applies nothing and reports the suggestion superseded', async () => {
    const { session, page, transport } = await setup();
    session.schedule({ kind: 'selection' });
    await vi.runAllTimersAsync();
    page.sceneGraph.updateComponent('a', 'transform', { x: 9 });
    await session.accept();
    expect(page.sceneGraph.getNode('m1')).toBeUndefined();
    // `stale` is not in the contract's closed rejection set: a moved document supersedes the reply.
    expect(transport.report).toHaveBeenLastCalledWith({
      workspaceId: expect.any(String),
      requestId: 'r1',
      decision: 'superseded',
    });
    expect(session.getSnapshot().status).toBe('idle');
  });

  it('keeps rejected completion diagnostics typed and free of provider content', async () => {
    const complete = vi
      .fn<AutocompleteTransport['complete']>()
      .mockRejectedValueOnce(new Error('PROVIDER_UNAVAILABLE'))
      .mockResolvedValueOnce(allSlots('      <Rect id="x" w={oops\n'))
      .mockResolvedValueOnce(
        allSlots(
          '    <Rect id="bad" name="Bad width" x={240} y={0} w="wide" h={80} />\n',
        ),
      );
    const report = vi.fn<AutocompleteTransport['report']>(
      async () => undefined,
    );
    const { session, local } = await setup({ transport: { complete, report } });
    session.schedule({ kind: 'selection' });
    await vi.runAllTimersAsync();
    expect(session.getSnapshot().status).toBe('idle');
    expect(local.isEmpty()).toBe(true);

    session.invalidate();
    report.mockClear();
    session.schedule({ kind: 'selection' });
    await vi.runAllTimersAsync();
    expect(complete).toHaveBeenCalledTimes(2);
    expect(session.getSnapshot()).toMatchObject({
      status: 'idle',
      suggestion: null,
      lastRejection: 'unparseable',
    });
    expect(report).toHaveBeenCalledWith({
      workspaceId: expect.any(String),
      requestId: 'r1',
      decision: 'rejected',
      rejection: 'unparseable',
    });
    for (const [event] of report.mock.calls)
      expect(Object.keys(event).sort()).toEqual([
        'decision',
        'rejection',
        'requestId',
        'workspaceId',
      ]);

    session.invalidate();
    report.mockClear();
    session.schedule({ kind: 'selection' });
    await vi.runAllTimersAsync();
    expect(complete).toHaveBeenCalledTimes(3);
    expect(report).toHaveBeenCalledWith({
      workspaceId: expect.any(String),
      requestId: 'r1',
      decision: 'rejected',
      rejection: 'invalid-attrs',
      rejectionDetail: 'parse-invalid-attr',
    });
  });

  it('skips a request whose window is over budget, with a trace and no transport call', async () => {
    const store = installDevTrace();
    cleanups.push(() => store.dispose());
    const { session, transport, page } = await setup({
      getFocusIds: () => ['big'],
    });
    // The focus subtree is always printed whole, so one wide artboard is enough to overflow the window.
    page.sceneGraph.addNode(
      {
        ...createNode('frame', {
          transform: { x: 0, y: 200, width: 4000, height: 4000, rotation: 0 },
        }),
        id: 'big',
      },
      null,
    );
    for (let i = 0; i < 600; i++)
      page.sceneGraph.addNode(
        {
          ...createNode('rect', {
            transform: {
              x: (i % 40) * 100,
              y: Math.floor(i / 40) * 100,
              width: 90,
              height: 90,
              rotation: 0,
            },
          }),
          id: `big-${i}`,
        },
        'big',
      );
    session.schedule({ kind: 'selection' });
    await vi.runAllTimersAsync();
    expect(transport.complete).not.toHaveBeenCalled();
    expect(session.getSnapshot().status).toBe('idle');
    const trace = store.entries.find(
      (entry) => entry.event === 'autocomplete.window-too-large',
    );
    expect(trace?.details).toMatchObject({
      shape: 'insert',
      maxChars: windowMaxChars(),
    });
    expect(
      (trace?.details as { windowChars: number }).windowChars,
    ).toBeGreaterThan(windowMaxChars());
  });

  it('does not show a reply once the active page moved on', async () => {
    let pageId: string | null = null;
    const slow: AutocompleteTransport = {
      complete: vi.fn(
        () =>
          new Promise<CanvasAutocompleteCompleteResponse>((resolve) =>
            setTimeout(() => resolve(fixture), 500),
          ),
      ),
      report: vi.fn(async () => undefined),
    };
    const { session, local, page, transport } = await setup({
      getPageId: () => pageId,
      transport: slow,
    });
    pageId = page.id;
    session.schedule({ kind: 'selection' });
    await vi.advanceTimersByTimeAsync(150);
    expect(session.getSnapshot().status).toBe('requesting');
    pageId = 'another-page';
    await vi.runAllTimersAsync();
    expect(session.getSnapshot().suggestion).toBeNull();
    expect(local.isEmpty()).toBe(true);
    expect(transport.report).toHaveBeenCalledWith(
      expect.objectContaining({ decision: 'superseded' }),
    );
  });

  it('a failing accept leaves the document untouched and the session idle', async () => {
    const { session, doc, page, transport } = await setup();
    session.schedule({ kind: 'selection' });
    await vi.runAllTimersAsync();
    vi.spyOn(doc, 'atomic').mockRejectedValue(new Error('engine exploded'));
    await expect(session.accept()).resolves.toBeUndefined();
    expect(page.sceneGraph.getNode('m1')).toBeUndefined();
    expect(session.getSnapshot().status).toBe('idle');
    expect(transport.report).toHaveBeenLastCalledWith({
      workspaceId: expect.any(String),
      requestId: 'r1',
      decision: 'rejected',
    });
  });
});
