import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LOCAL_AGENT_EDITOR_TIMEOUTS,
  LocalAgentEditorResultSchema,
} from '@repo/api-contracts/local-ai/helper';
import { createNode } from '@repo/engine/nodes';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { LocalAgentEditorRequestError } from '@/platform';
import {
  handleLocalAgentEditorRequest,
  type LocalAgentEditorRequestDeps,
} from '@/features/agent/local/editor-requests/handleLocalAgentEditorRequest';
import {
  isReadyForDev,
  toggleReadyForDev,
} from '@/features/editor/core/code-mode/readyForDev';
import {
  bindWorkspaceEditAuthority,
  createWorkspaceEditAuthority,
} from '@/features/editor/core/workspace/workspaceEditAuthority';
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

type HostGeometry = NonNullable<
  LocalAgentEditorRequestDeps['measureAgentGeometry']
>;

it('passes the original design, canvas provider and on-demand font loader to the host', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'doc' });
  const canvas = vi.fn();
  const ensureResident = vi.fn(noFonts.ensureResident);
  const observer = vi.fn();
  const result = {
    op: 'geometry' as const,
    boxes: [],
    textExtents: [],
    substitutedFontIds: [],
    diagnostics: ['host-result'],
  };
  const host = vi.fn<HostGeometry>(
    async (request, provider, loadFonts, signal, observed) => {
      expect(request).toBe(GEOMETRY);
      expect(provider).toBe(fixedGlyphProvider);
      expect(observed).toBe(observer);
      expect(ensureResident).not.toHaveBeenCalled();
      const usage = {
        family: 'Missing',
        weight: 700,
        italic: true,
        codepoints: [261],
      };
      const fonts = await loadFonts([usage], signal);
      expect(ensureResident).toHaveBeenCalledWith([usage], signal);
      expect(fonts.missing).toEqual([
        { family: 'Missing', weight: 700, italic: true },
      ]);
      return result;
    },
  );
  try {
    expect(
      await handleLocalAgentEditorRequest(
        GEOMETRY,
        new AbortController().signal,
        {
          ...deps(() => doc),
          canvas,
          fonts: { ...noFonts, ensureResident },
          measureAgentGeometry: host,
        },
        observer,
      ),
    ).toBe(result);
    expect(host).toHaveBeenCalledOnce();
    expect(canvas).not.toHaveBeenCalled();
  } finally {
    await doc.destroy();
  }
});

it('measures locally when the off-thread worker fails', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'doc' });
  const host = vi.fn<HostGeometry>(async () => {
    throw new Error('Geometry worker did not start');
  });
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const result = await handleLocalAgentEditorRequest(
      GEOMETRY,
      new AbortController().signal,
      { ...deps(() => doc), canvas: () => undefined, measureAgentGeometry: host },
    );
    expect(host).toHaveBeenCalledOnce();
    expect(result).toMatchObject({
      op: 'geometry',
      boxes: [['a', { width: 10, height: 10 }]],
    });
  } finally {
    warn.mockRestore();
    await doc.destroy();
  }
});

it('measures the requested design locally when the host declines its metrics', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'doc' });
  const host = vi.fn<HostGeometry>(async () => null);
  const canvas = vi.fn(() => undefined);
  try {
    const result = await handleLocalAgentEditorRequest(
      GEOMETRY,
      new AbortController().signal,
      {
        ...deps(() => doc),
        canvas,
        measureAgentGeometry: host,
      },
    );
    expect(host).toHaveBeenCalledOnce();
    expect(canvas).toHaveBeenCalledWith(doc);
    expect(result).toMatchObject({
      op: 'geometry',
      boxes: [['a', { width: 10, height: 10 }]],
    });
  } finally {
    await doc.destroy();
  }
});

it('propagates a host refusal with its error code and performs no second measurement', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'doc' });
  const error = new LocalAgentEditorRequestError(
    'too-large',
    'fixture exceeded',
  );
  const canvas = vi.fn();
  try {
    await expect(
      handleLocalAgentEditorRequest(GEOMETRY, new AbortController().signal, {
        ...deps(() => doc),
        canvas,
        measureAgentGeometry: async () => {
          throw error;
        },
      }),
    ).rejects.toBe(error);
    expect(canvas).not.toHaveBeenCalled();
  } finally {
    await doc.destroy();
  }
});

it.each(['before', 'during'] as const)(
  'honors subscription cancellation %s host measurement',
  async (when) => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'doc' });
    const subscription = new AbortController();
    const error = new DOMException('subscription closed', 'AbortError');
    const canvas = vi.fn();
    const host = vi.fn<HostGeometry>(
      async (_request, _provider, _loadFonts, signal) => {
        subscription.abort(error);
        expect(signal.reason).toBe(error);
        return null;
      },
    );
    try {
      if (when === 'before') subscription.abort(error);
      await expect(
        handleLocalAgentEditorRequest(GEOMETRY, subscription.signal, {
          ...deps(() => doc),
          canvas,
          measureAgentGeometry: host,
        }),
      ).rejects.toBe(error);
      expect(host).toHaveBeenCalledTimes(when === 'before' ? 0 : 1);
      expect(canvas).not.toHaveBeenCalled();
    } finally {
      await doc.destroy();
    }
  },
);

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

describe.each(['yjs', 'compact'] as const)('Ready for dev on %s', (backend) => {
  let doc: WorkspaceDoc;
  let pageId: string;
  let otherPageId: string;
  const longName = `🎨${'a'.repeat(197)}`;

  beforeEach(async () => {
    doc = await WorkspaceTesting.open({ workspaceId: 'doc', backend });
    const page = doc.getPages()[0]!;
    pageId = page.id;
    otherPageId = doc.addPage('Other');
    await doc.atomic('Set up frames', () => {
      page.sceneGraph.addNode({
        ...createNode('frame'),
        id: 'hero',
        name: 'Hero',
      });
      page.sceneGraph.addNode({
        ...createNode('section'),
        id: 'section',
        name: 'Checkout',
      });
      page.sceneGraph.addNode(
        { ...createNode('frame'), id: 'nested', name: `${longName}🎨` },
        'section',
      );
      page.sceneGraph.addNode({ ...createNode('frame'), id: 'child' }, 'hero');
      page.sceneGraph.addNode({
        ...createNode('section', { appearance: { visible: false } }),
        id: 'hidden',
      });
      page.sceneGraph.addNode(
        { ...createNode('frame'), id: 'under-hidden' },
        'hidden',
      );
      page.sceneGraph.addNode({ ...createNode('rect'), id: 'rect' });
      doc
        .getPage(otherPageId)!
        .sceneGraph.addNode({ ...createNode('frame'), id: 'other' });
    });
  });

  afterEach(async () => doc.destroy());

  function request(
    nodeIds: string[],
    readyForDev: boolean,
    targetPage = pageId,
    signal = new AbortController().signal,
  ) {
    return handleLocalAgentEditorRequest(
      {
        op: 'ready-for-dev',
        documentId: doc.id,
        input: { pageId: targetPage, nodeIds, readyForDev },
      },
      signal,
      deps((id) => (id === doc.id ? doc : undefined)),
    );
  }

  it('sets each eligible target once and reports settled state for repeats', async () => {
    const onChange = vi.fn();
    const unsubscribe = doc.pluginData.subscribe(onChange);
    const before = doc.undo.undoStackLength;
    const frames = [
      { nodeId: 'hero', name: 'Hero', readyForDev: true, changed: true },
      { nodeId: 'section', name: 'Checkout', readyForDev: true, changed: true },
      { nodeId: 'nested', name: longName, readyForDev: true, changed: true },
    ];
    try {
      const result = await request(['hero', 'section', 'nested', 'hero'], true);
      expect(LocalAgentEditorResultSchema.parse(result)).toEqual({
        op: 'ready-for-dev',
        pageId,
        frames,
      });
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(doc.undo.undoStackLength).toBe(before + 1);
      expect(frames.every(({ nodeId }) => isReadyForDev(doc, nodeId))).toBe(
        true,
      );

      await expect(
        request(['hero', 'section', 'nested'], true),
      ).resolves.toEqual({
        op: 'ready-for-dev',
        pageId,
        frames: frames.map((frame) => ({ ...frame, changed: false })),
      });
      expect(doc.undo.undoStackLength).toBe(before + 1);
      expect(onChange).toHaveBeenCalledTimes(1);

      doc.undo.undo();
      expect(frames.every(({ nodeId }) => !isReadyForDev(doc, nodeId))).toBe(
        true,
      );
      await request(['hero'], false);
      doc.undo.redo();
      expect(frames.every(({ nodeId }) => isReadyForDev(doc, nodeId))).toBe(
        true,
      );
    } finally {
      unsubscribe();
    }
  });

  it('clears the same status used by the manual editor action', async () => {
    toggleReadyForDev(doc, 'hero');
    await expect(request(['hero'], false)).resolves.toMatchObject({
      frames: [{ nodeId: 'hero', readyForDev: false, changed: true }],
    });
    expect(isReadyForDev(doc, 'hero')).toBe(false);
    expect(
      doc.pluginData.readPrivate('hero', 'crystal.design', 'ready-for-dev'),
    ).toBe('');
  });

  it.each(['child', 'hidden', 'under-hidden', 'rect', 'other', 'missing'])(
    'rejects a batch containing the ineligible target %s before changing any mark',
    async (target) => {
      const before = doc.getRevision();
      await expect(request(['hero', target], true)).rejects.toMatchObject({
        code: 'document-write-rejected',
      });
      expect(doc.getRevision()).toBe(before);
    },
  );

  it('rejects a removed page and refuses writes after edit access is revoked', async () => {
    doc.removePage(otherPageId);
    await expect(request(['other'], true, otherPageId)).rejects.toMatchObject({
      code: 'document-write-rejected',
    });

    bindWorkspaceEditAuthority(
      doc,
      createWorkspaceEditAuthority({
        authorizationVersion: 'v1',
        capabilities: { canView: true, canEdit: false },
      }),
    );
    const before = doc.getRevision();
    await expect(request(['hero'], true)).rejects.toMatchObject({
      code: 'document-access-denied',
    });
    expect(doc.getRevision()).toBe(before);
  });

  it('does not alter a mark when the request is already cancelled', async () => {
    const signal = AbortSignal.abort();
    await expect(request(['hero'], true, pageId, signal)).rejects.toBe(
      signal.reason,
    );
    expect(isReadyForDev(doc, 'hero')).toBe(false);
  });

  it.runIf(backend === 'yjs')(
    'refuses node IDs reused across pages in legacy documents',
    async () => {
      doc
        .getPage(otherPageId)!
        .sceneGraph.addNode({ ...createNode('frame'), id: 'hero' });
      await expect(request(['hero'], true)).rejects.toMatchObject({
        code: 'document-write-rejected',
      });
      expect(isReadyForDev(doc, 'hero')).toBe(false);
    },
  );
});
