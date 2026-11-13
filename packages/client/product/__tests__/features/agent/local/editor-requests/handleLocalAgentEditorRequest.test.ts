import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_AGENT_EDITOR_TIMEOUTS } from '@repo/api-contracts/local-ai/helper';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { LocalAgentEditorRequestError } from '@/platform';
import { handleLocalAgentEditorRequest } from '@/features/agent/local/editor-requests/handleLocalAgentEditorRequest';
import {
  crystalPage,
  fakeRasterizer,
  fixedGlyphProvider,
  noFonts,
} from './_fixtures';

const GEOMETRY = {
  op: 'geometry' as const,
  documentId: 'doc',
  crystal: crystalPage(`    <Rect id="a" x={0} y={0} w={10} h={10} />`),
  rootIds: ['a'],
};

const deps = (findDocument: (id: string) => unknown) => ({
  findDocument: findDocument as never,
  provider: () => fixedGlyphProvider,
  rasterizer: () => fakeRasterizer().rasterizer,
  fonts: noFonts,
});

it('a document that is not open here answers unavailable', async () => {
  const pending = handleLocalAgentEditorRequest(
    GEOMETRY,
    new AbortController().signal,
    deps(() => undefined),
  );
  await expect(pending).rejects.toBeInstanceOf(LocalAgentEditorRequestError);
  await expect(pending).rejects.toMatchObject({ code: 'unavailable' });
});

it('routes a request for an open document by its op', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'doc' });
  const result = await handleLocalAgentEditorRequest(
    GEOMETRY,
    new AbortController().signal,
    deps((id) => (id === 'doc' ? doc : undefined)),
  );
  expect(result.op).toBe('geometry');
});

const RENDER = {
  op: 'render' as const,
  documentId: 'doc',
  crystal: crystalPage(
    `    <Rect id="a" x={0} y={0} w={10} h={10} fill="#ff0000" />`,
  ),
  rootIds: ['a'],
  maxEdgePx: 64,
  maxScale: 2,
  background: '#ffffff',
};

/** A rasterizer that works until it is told to stop: it settles only on abort. */
function hangingRasterizer() {
  const seen: AbortSignal[] = [];
  const rasterizer = {
    rasterize: (request: { signal?: AbortSignal }) =>
      new Promise<never>((_resolve, reject) => {
        const signal = request.signal!;
        seen.push(signal);
        signal.addEventListener('abort', () => reject(signal.reason), {
          once: true,
        });
      }),
  };
  return { rasterizer: rasterizer as never, seen };
}

describe("the helper's per-op budget", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('a look still working after the helper gave up stops and frees the renderer', async () => {
    vi.useFakeTimers();
    const doc = await WorkspaceTesting.open({ workspaceId: 'doc' });
    const { rasterizer, seen } = hangingRasterizer();
    let settled: unknown;
    const pending = handleLocalAgentEditorRequest(
      RENDER,
      new AbortController().signal,
      {
        ...deps((id) => (id === 'doc' ? doc : undefined)),
        rasterizer: () => rasterizer,
      },
    ).then(
      (value) => (settled = { value }),
      (error: unknown) => (settled = { error }),
    );
    await vi.advanceTimersByTimeAsync(LOCAL_AGENT_EDITOR_TIMEOUTS.renderMs - 1);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.aborted).toBe(false);
    expect(settled).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(seen[0]!.aborted).toBe(true);
    expect(settled).toBeDefined();
    const outcome = settled as { value?: unknown; error?: unknown };
    if ('error' in outcome)
      expect(outcome.error).toMatchObject({ code: 'timeout' });
    else
      expect(outcome.value).toMatchObject({
        op: 'render',
        ok: false,
        reason: 'timeout',
      });
  });

  it('geometry still waiting on fonts after the helper gave up answers timeout', async () => {
    vi.useFakeTimers();
    const doc = await WorkspaceTesting.open({ workspaceId: 'doc' });
    let fontSignal: AbortSignal | undefined;
    const withText = {
      ...GEOMETRY,
      crystal: crystalPage(
        `    <Text id="t" x={0} y={0} w={300} h={40} autoResize="auto-width">Hello</Text>`,
      ),
      rootIds: ['t'],
    };
    const pending = handleLocalAgentEditorRequest(
      withText,
      new AbortController().signal,
      {
        ...deps((id) => (id === 'doc' ? doc : undefined)),
        fonts: {
          ...noFonts,
          ensureResident: (_graph, signal) => {
            fontSignal = signal;
            return new Promise<void>(() => {});
          },
        },
      },
    );
    const outcome = pending.catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(
      LOCAL_AGENT_EDITOR_TIMEOUTS.geometryMs - 1,
    );
    expect(fontSignal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(outcome).resolves.toMatchObject({ code: 'timeout' });
    expect(fontSignal?.aborted).toBe(true);
  });

  it('the subscription ending still aborts the work at once', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'doc' });
    const { rasterizer, seen } = hangingRasterizer();
    const subscription = new AbortController();
    const pending = handleLocalAgentEditorRequest(RENDER, subscription.signal, {
      ...deps((id) => (id === 'doc' ? doc : undefined)),
      rasterizer: () => rasterizer,
    }).catch((error: unknown) => error);
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    subscription.abort(new DOMException('gone', 'AbortError'));
    await pending;
    expect(seen[0]!.aborted).toBe(true);
  });
});

it('an unknown capture document is unavailable before native capture starts', async () => {
  const capturePage = vi.fn();
  await expect(
    handleLocalAgentEditorRequest(
      { op: 'capture-page', documentId: 'closed', url: 'https://example.com' },
      new AbortController().signal,
      { ...deps(() => undefined), browser: { capturePage } as never },
    ),
  ).rejects.toMatchObject({ code: 'unavailable' });
  expect(capturePage).not.toHaveBeenCalled();
});

it.each(['browser', 'project-preview'] as const)(
  'a bare editor handler refuses %s without a native bridge',
  async (op) => {
    const request =
      op === 'browser'
        ? {
            op,
            documentId: 'doc',
            input: { action: 'list' as const },
            operationId: 'operation',
          }
        : {
            op,
            documentId: 'doc',
            project: {
              id: 'p',
              name: 'Preview',
              directory: '/tmp/p',
              status: 'ready' as const,
              workspaceId: 'doc',
            },
          };
    await expect(
      handleLocalAgentEditorRequest(
        request,
        new AbortController().signal,
        deps(() => undefined),
      ),
    ).rejects.toMatchObject({ code: 'unavailable' });
  },
);

it('renders supplied resources without persisting them into the open document', async () => {
  const { TWO_BY_TWO_PNG } = await import('./_fixtures');
  const doc = await WorkspaceTesting.open({ workspaceId: 'doc' });
  const key = 'temporary-thumbnail';
  expect(await doc.loadImage(key)).toBeNull();
  const result = await handleLocalAgentEditorRequest({ ...RENDER, crystal: crystalPage(`<Image id="img" x={0} y={0} w={50} h={50} src="${key}" />`), rootIds: ['img'], images: [{ key, base64: Buffer.from(TWO_BY_TWO_PNG).toString('base64') }] }, new AbortController().signal, deps(() => doc));
  expect(result).toMatchObject({ op: 'render', ok: true, missingImages: [] });
  expect(await doc.loadImage(key)).toBeNull();
});

describe('compile-programs', () => {
  const definition = (id: string) => ({
    id,
    name: id,
    role: 'fill' as const,
    source: 'half4 main(float2 p) {\n  return half4(oops);\n}',
    inputs: [],
  });
  const COMPILE = {
    op: 'compile-programs' as const,
    documentId: 'doc',
    programs: [definition('ok'), definition('broken')],
  };

  it("answers each refusal of the host's compile check with its message", async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'doc' });
    const asked: string[][] = [];
    const result = await handleLocalAgentEditorRequest(
      COMPILE,
      new AbortController().signal,
      {
        ...deps((id) => (id === 'doc' ? doc : undefined)),
        compilePrograms: async (registrations) => {
          asked.push(registrations.map((entry) => entry.programId));
          return [
            {
              programId: 'broken',
              reason: "compile error: error: 2: unknown identifier 'oops'",
            },
          ];
        },
      },
    );
    expect(asked).toEqual([['ok', 'broken']]);
    expect(result).toEqual({
      op: 'compile-programs',
      failures: [
        {
          programId: 'broken',
          message: "compile error: error: 2: unknown identifier 'oops'",
        },
      ],
    });
  });

  it.each([
    ['a host without a compile check', undefined],
    [
      'a check that fails to run',
      async () => {
        throw new Error('core lost');
      },
    ],
  ])('answers unavailable for %s', async (_case, compilePrograms) => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'doc' });
    const pending = handleLocalAgentEditorRequest(
      COMPILE,
      new AbortController().signal,
      {
        ...deps((id) => (id === 'doc' ? doc : undefined)),
        ...(compilePrograms ? { compilePrograms } : {}),
      },
    );
    await expect(pending).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('bounds a long compiler message', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'doc' });
    const result = await handleLocalAgentEditorRequest(
      COMPILE,
      new AbortController().signal,
      {
        ...deps((id) => (id === 'doc' ? doc : undefined)),
        compilePrograms: async () => [
          { programId: 'broken', reason: 'x'.repeat(10_000) },
        ],
      },
    );
    if (result.op !== 'compile-programs') throw new Error('expected compile');
    expect(result.failures[0]!.message.length).toBeLessThanOrEqual(2_000);
  });

  it('has its own budget', () => {
    expect(LOCAL_AGENT_EDITOR_TIMEOUTS.compileProgramsMs).toBe(15_000);
  });
});
