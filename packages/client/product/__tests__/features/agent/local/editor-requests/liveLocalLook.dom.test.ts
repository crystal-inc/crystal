import { computeImageHash, createDevWorkTimingRecorder } from '@repo/shared';
import { expect, it, vi } from 'vitest';
import { populateModernBench } from '@/features/editor/bench/modern/populateModernBench';
import { areValueSourcesMaterialized, WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import * as editPlanning from '@repo/engine/operations';
import { createDefaultStroke, solidFill } from '@repo/paint';
import { createNode, createStandaloneTextFragment } from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import { prepareRasterSceneScope } from '@repo/design-render/rasterScene';
import {
  agentSceneSourceMatcher,
  revisionSceneSource,
} from '@/features/agent/local/editor-requests/matchLiveAgentScene';
import {
  applyPatch,
  CrystalProjection,
  diff,
  fromWorkspace,
  parse,
  print,
  restrictToRenderScope,
} from '@repo/crystal-format';
import { observeWorkspaceActions } from '@/features/editor/core/workspace/workspaceActionEvents';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import {
  measureLocalGeometry,
  measureRevisionGeometry,
} from '@/features/agent/local/editor-requests/measureLocalGeometry';
import { createIsolatedGeometrySession } from '@/features/agent/local/editor-requests/measureIsolatedGeometry';
import { renderLookRequest } from '@/features/agent/local/editor-requests/renderLookRequest';
import { renderDetached } from '@/features/detached-render/renderDetached';
import { DETACHED_RENDER_MAX_NODES } from '@/features/detached-render/detachedRenderLimits';
import {
  handleLocalAgentEditorRequest,
  type LocalAgentEditorRequestDeps,
} from '@/features/agent/local/editor-requests/handleLocalAgentEditorRequest';
import {
  fakeRasterizer,
  fixedGlyphProvider,
  noFonts,
  TWO_BY_TWO_PNG,
} from './_fixtures';

async function fixture(workspace?: WorkspaceDoc) {
  const doc =
    workspace ?? (await WorkspaceTesting.open({ workspaceId: 'live-look' }));
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  if (!graph.getNode('root')) {
    graph.addNode({
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 2, height: 2 },
      }),
      id: 'root',
    });
  }
  const view = createPageCanvasSession(
    doc,
    page,
    {
      viewId: 'look',
      paneId: 'main',
      resource: { kind: 'canvas', key: doc.id },
    },
    () => true,
  );
  const local = new LocalScene(graph);
  const exportSelection = vi.fn(async () => ({
    ok: true as const,
    bytes: TWO_BY_TWO_PNG,
    report: { outcomes: [] },
    geometry: {
      deviceLeft: Math.floor(
        local.getEffectiveNode('root')!.components.transform.x,
      ),
      deviceTop: Math.floor(
        local.getEffectiveNode('root')!.components.transform.y,
      ),
      deviceWidth: 2,
      deviceHeight: 2,
    },
  }));
  const compose = vi.fn(async () => ({
    pngBytes: TWO_BY_TWO_PNG,
    width: 2,
    height: 2,
    diagnostics: [],
  }));
  const channel = { exportNode: vi.fn(), exportSelection };
  const settleApplied = vi.fn(async () => true);
  const release = view.session.attachRenderer(
    {
      id: 'renderer',
      beginReset: async () => {},
      endReset() {},
      resync() {},
      settleApplied,
    },
    local,
    {
      snapshot: () => null,
      metrics: () => fixedGlyphProvider,
      exportChannel: () => channel,
    },
  );
  const { rasterizer, rasterize } = fakeRasterizer();
  const request: Parameters<typeof renderLookRequest>[0] = {
    op: 'render' as const,
    documentId: doc.id,
    pageId: page.id,
    crystal: print(fromWorkspace(doc)),
    rootIds: ['root'],
    maxEdgePx: 64,
    maxScale: 1,
    background: '#ffffff',
  };
  return {
    doc,
    graph,
    view,
    local,
    request,
    exportSelection,
    compose,
    settleApplied,
    rasterize,
    render: (signal?: AbortSignal) =>
      renderDetached(request, {
        provider: fixedGlyphProvider,
        rasterizer,
        images: async () => undefined,
        fonts: noFonts,
        liveCanvas: view.session,
        pngComposer: { compose },
        signal,
      }),
    async close() {
      release();
      view.close();
      await doc.destroy();
    },
  };
}

it('draws a look whose scene uses a program in an isolated session, which reports refused programs', async () => {
  const f = await fixture();
  try {
    f.doc.programs.upsert({
      id: 'wave',
      name: 'Wave',
      role: 'fill',
      source: 'half4 main(float2 p) { return half4(0, 0, 1, 1); }',
      inputs: [],
      pass: {
        source: 'half4 main(float2 p) { return half4(1); }',
        resolutionScale: 0.1234567,
      },
    });
    f.graph.updateCollectionItem('root', 'fills', 'fill-0', {
      paint: { type: 'program', programId: 'wave', inputs: {} },
    });
    f.request.crystal = print(fromWorkspace(f.doc));
    expect(await f.render()).toMatchObject({ ok: true });
    expect(f.exportSelection).not.toHaveBeenCalled();
    f.request.revision = f.doc.getRevision();
    expect(await f.render()).toMatchObject({ ok: true });
    expect(f.rasterize).toHaveBeenCalledTimes(2);
    for (const [input] of f.rasterize.mock.calls)
      expect(input).toMatchObject({
        materialization: {
          resources: {
            programs: [{ id: 'wave', pass: { resolutionScale: 0.1235 } }],
          },
        },
      });
  } finally {
    await f.close();
  }
});

it('uses the settled canvas export for the exact requested document and page', async () => {
  const f = await fixture();
  try {
    const result = await f.render();
    expect(result).toMatchObject({
      ok: true,
      width: 2,
      height: 2,
      bounds: { x: 0, y: 0, width: 2, height: 2 },
    });
    expect(f.exportSelection).toHaveBeenCalledWith(
      ['root'],
      expect.objectContaining({
        format: 'png',
        contentsOnly: false,
        previewWindow: [0, 0, 2, 2],
      }),
    );
    expect(f.rasterize).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

it('measures and renders the helper snapshot while the open canvas is partially updated', async () => {
  const f = await fixture();
  try {
    const revision = f.doc.getRevision();
    f.graph.updateComponent('root', 'transform', { x: 40 });
    const canvas = vi.fn(() => f.view.session);
    const { rasterizer, rasterize } = fakeRasterizer();
    const deps = {
      findDocument: () => f.doc,
      provider: () => fixedGlyphProvider,
      canvas,
      rasterizer: () => rasterizer,
      fonts: noFonts,
    };
    const { documentId, rootIds, crystal } = f.request;
    const signal = new AbortController().signal;
    const options = { requestSnapshotOnly: true } as const;
    const measured = await handleLocalAgentEditorRequest(
      { op: 'geometry', documentId, rootIds, crystal, revision },
      signal,
      deps,
      undefined,
      options,
    );
    if (measured.op !== 'geometry') throw new Error('Expected geometry');
    expect(new Map(measured.boxes).get('root')).toMatchObject({ x: 0 });
    const look = await handleLocalAgentEditorRequest(
      { ...f.request, revision },
      signal,
      deps,
      undefined,
      options,
    );
    expect(look).toMatchObject({ op: 'render', ok: true, bounds: { x: 0 } });
    expect(f.graph.getNode('root')?.components.transform.x).toBe(40);
    expect(canvas).not.toHaveBeenCalled();
    expect(f.exportSelection).not.toHaveBeenCalled();
    expect(rasterize).toHaveBeenCalledOnce();
  } finally {
    await f.close();
  }
});

it('waits for a referenced image only when the helper snapshot did not supply its bytes and storage has not received them', async () => {
  const f = await fixture();
  let release!: () => void;
  const pendingAssets = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    const key = computeImageHash(TWO_BY_TWO_PNG);
    const load = vi
      .spyOn(f.doc, 'loadImage')
      .mockResolvedValueOnce(null)
      .mockResolvedValue(TWO_BY_TWO_PNG);
    const { rasterizer, rasterize } = fakeRasterizer();
    const render = handleLocalAgentEditorRequest(
      {
        ...f.request,
        revision: f.doc.getRevision(),
        crystal: `<Crystal><Page id="${f.request.pageId}">
        <Image id="root" x={0} y={0} w={2} h={2} src="${key}" />
      </Page></Crystal>`,
      },
      new AbortController().signal,
      {
        findDocument: () => f.doc,
        provider: () => fixedGlyphProvider,
        rasterizer: () => rasterizer,
        fonts: noFonts,
      },
      undefined,
      { requestSnapshotOnly: true, pendingAssets },
    );
    await vi.waitFor(() => expect(load).toHaveBeenCalledOnce());
    expect(rasterize).not.toHaveBeenCalled();
    release();
    await expect(render).resolves.toMatchObject({
      op: 'render',
      ok: true,
      missingImages: [],
    });
    expect(load).toHaveBeenNthCalledWith(2, key);
    expect(rasterize).toHaveBeenCalledWith(
      expect.objectContaining({
        materialization: expect.objectContaining({
          resources: expect.objectContaining({
            images: [expect.objectContaining({ id: key })],
          }),
        }),
      }),
    );
  } finally {
    release();
    await f.close();
  }
});

it('uses the live renderer for an exact scoped request even when the page has unrelated frames', async () => {
  const f = await fixture();
  const timing = createDevWorkTimingRecorder();
  try {
    f.graph.addNode({
      ...createNode('frame', {
        transform: { x: 100, y: 0, width: 2, height: 2 },
      }),
      id: 'other',
    });
    f.request.crystal = print(
      restrictToRenderScope(fromWorkspace(f.doc), {
        rootIds: ['root'],
        pageId: f.request.pageId,
      }),
    );
    const reads = vi.spyOn(f.graph, 'getNode');
    const scratch = vi.spyOn(WorkspaceDoc, 'createEphemeral');
    expect(await f.render()).toMatchObject({ ok: true });
    expect(f.exportSelection).toHaveBeenCalledOnce();
    expect(reads.mock.calls.filter(([id]) => id === 'other')).toHaveLength(0);
    expect(scratch).not.toHaveBeenCalled();
    const spans = timing.drain().spans;
    const prepared = spans.find(
      (span) => span.stage === 'agent.look.prepare-live',
    );
    expect(prepared).toBeDefined();
    expect(spans).toContainEqual(
      expect.objectContaining({
        stage: 'agent.look.decode-selection',
        parentId: prepared!.id,
      }),
    );
    expect(spans).toContainEqual(
      expect.objectContaining({
        stage: 'agent.editor.build',
        details: expect.objectContaining({ execution: 'sync' }),
      }),
    );
    scratch.mockRestore();
    expect(f.rasterize).not.toHaveBeenCalled();
  } finally {
    timing.dispose();
    await f.close();
  }
});

it('composes a transparent background with the shared PNG compositor', async () => {
  const f = await fixture();
  try {
    f.request.background = null;
    expect(await f.render()).toMatchObject({ ok: true });
    expect(f.exportSelection).toHaveBeenCalledOnce();
    expect(f.rasterize).not.toHaveBeenCalled();
    expect(f.compose).toHaveBeenCalledWith(
      expect.objectContaining({
        viewport: expect.objectContaining({
          background: { kind: 'transparent' },
        }),
      }),
    );
  } finally {
    await f.close();
  }
});

it('renders the requested snapshot when the live document has newer changes', async () => {
  const f = await fixture();
  const timing = createDevWorkTimingRecorder();
  try {
    f.graph.updateComponent('root', 'transform', { x: 50 });
    const result = await f.render();
    expect(result).toMatchObject({ ok: true, bounds: { x: 0 } });
    expect(f.graph.getNode('root')!.components.transform.x).toBe(50);
    expect(f.exportSelection).not.toHaveBeenCalled();
    expect(f.rasterize).toHaveBeenCalledOnce();
    const { spans } = timing.drain();
    expect(
      spans.filter(
        ({ stage }) =>
          stage === 'agent.raster.scope' ||
          stage === 'agent.scene.scope-request',
      ),
    ).toHaveLength(1);
    expect(
      spans.filter(({ stage }) => stage === 'agent.scene.read-canvas-scope'),
    ).toHaveLength(1);
  } finally {
    timing.dispose();
    await f.close();
  }
});

it('rejects an oversized open-frame geometry request after one request scope traversal', async () => {
  const f = await fixture();
  const timing = createDevWorkTimingRecorder();
  try {
    const children = Array.from(
      { length: 2_000 },
      (_, index) => `<Rect id="r${index}" w={1} h={1}/>`,
    ).join('');
    await expect(
      measureLocalGeometry(
        {
          op: 'geometry',
          documentId: f.doc.id,
          rootIds: ['root'],
          crystal: `<Crystal><Page id="${f.request.pageId}"><Frame id="root" w={2} h={2}>${children}</Frame></Page></Crystal>`,
        },
        {
          provider: fixedGlyphProvider,
          fonts: noFonts,
          liveCanvas: f.view.session,
        },
      ),
    ).rejects.toMatchObject({ code: 'too-large' });
    const { spans } = timing.drain();
    expect(
      spans.filter(
        ({ stage }) =>
          stage === 'agent.raster.scope' ||
          stage === 'agent.scene.scope-request',
      ),
    ).toHaveLength(1);
    expect(
      spans.some(({ stage }) => stage === 'agent.scene.read-canvas-scope'),
    ).toBe(false);
  } finally {
    timing.dispose();
    await f.close();
  }
});

it('rejects live capture when a default component swap dependency differs from the requested snapshot', async () => {
  const f = await fixture();
  try {
    const parsed = parse(
      `<Crystal><Page id="${f.request.pageId}" name="Home">
      <Frame id="root" w={2} h={2}><Instance id="outer" of="variant" ofSet="set" w={2} h={2}/></Frame>
      <ComponentSet id="set" axes={[]} defaultVariant="variant" propDefs={[{"id":"icon","name":"Icon","type":"instanceSwap","defaultValue":"alternate"}]}>
        <Variant id="variant" variant={{}} w={2} h={2}><Instance id="nested" of="base-variant" ofSet="base" w={2} h={2} propRefs={{"mainComponent":"icon"}}/></Variant>
      </ComponentSet>
      <ComponentSet id="base" axes={[]} defaultVariant="base-variant"><Variant id="base-variant" variant={{}} w={2} h={2}/></ComponentSet>
      <ComponentSet id="alternate" axes={[]} defaultVariant="alternate-variant"><Variant id="alternate-variant" variant={{}} w={2} h={2}/></ComponentSet>
    </Page></Crystal>`,
      { mode: 'strict' },
    );
    expect(parsed.ok).toBe(true);
    const applied = await applyPatch(
      f.doc,
      diff(fromWorkspace(f.doc), parsed.doc),
      { label: 'Swap fixture', authority: { kind: 'user' } },
    );
    expect(applied.rejected).toEqual([]);
    f.request.crystal = print(fromWorkspace(f.doc));
    expect(await f.render()).toMatchObject({ ok: true });
    expect(f.exportSelection).toHaveBeenCalledOnce();
    expect(f.rasterize).not.toHaveBeenCalled();
    f.exportSelection.mockClear();
    f.graph.updateComponent('alternate-variant', 'transform', { width: 3 });
    expect(await f.render()).toMatchObject({ ok: true });
    expect(f.exportSelection).not.toHaveBeenCalled();
    expect(f.rasterize).toHaveBeenCalledOnce();
  } finally {
    await f.close();
  }
});

it('discards live capture if an edit lands while it is exporting', async () => {
  const f = await fixture();
  try {
    let pageReadsDuringWrite = -1;
    const pages = vi.spyOn(f.doc, 'getPages');
    f.exportSelection.mockImplementationOnce(async () => {
      pages.mockClear();
      f.graph.updateComponent('root', 'transform', { x: 50 });
      // A live export must never project the document from inside an editor write.
      pageReadsDuringWrite = pages.mock.calls.length;
      return {
        ok: true,
        bytes: TWO_BY_TWO_PNG,
        report: { outcomes: [] },
        geometry: {
          deviceLeft: 0,
          deviceTop: 0,
          deviceWidth: 2,
          deviceHeight: 2,
        },
      };
    });
    const result = await f.render();
    expect(result).toMatchObject({ ok: true, bounds: { x: 0 } });
    expect(pageReadsDuringWrite).toBe(0);
    expect(f.graph.getNode('root')!.components.transform.x).toBe(50);
    expect(f.exportSelection).toHaveBeenCalledOnce();
    expect(f.rasterize).toHaveBeenCalledOnce();
  } finally {
    await f.close();
  }
});

it('keeps overflowing neighbour content out of a selected frame look', async () => {
  const f = await fixture();
  try {
    f.graph.addNode({
      ...createNode('frame', {
        transform: { x: 100, y: 0, width: 10, height: 10 },
        children: { clipContent: false },
      }),
      id: 'neighbour',
    });
    f.graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: -100, y: 0, width: 2, height: 2 },
        }),
        id: 'overflow',
      },
      'neighbour',
    );
    f.request.crystal = print(fromWorkspace(f.doc));
    const result = await f.render();
    expect(result.ok).toBe(true);
    expect(f.exportSelection).toHaveBeenCalledWith(['root'], expect.anything());
    expect(f.rasterize).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

it('does not capture an active local transform preview', async () => {
  const f = await fixture();
  const preview = f.local.forOwner(Symbol('test-preview'));
  try {
    preview.overrideNode('root', {
      transform: { ...f.graph.getNode('root')!.components.transform, x: 50 },
    });
    const result = await f.render();
    expect(result).toMatchObject({ ok: true, bounds: { x: 0 } });
    expect(f.exportSelection).not.toHaveBeenCalled();
    expect(f.rasterize).toHaveBeenCalledOnce();
  } finally {
    preview.clear();
    await f.close();
  }
});

it('discards capture even when a transient preview ends before export returns', async () => {
  const f = await fixture();
  try {
    f.exportSelection.mockImplementationOnce(async () => {
      const preview = f.local.forOwner(Symbol('test-preview'));
      preview.overrideNode('root', {
        transform: { ...f.graph.getNode('root')!.components.transform, x: 50 },
      });
      preview.clear();
      return {
        ok: true,
        bytes: TWO_BY_TWO_PNG,
        report: { outcomes: [] },
        geometry: {
          deviceLeft: 0,
          deviceTop: 0,
          deviceWidth: 2,
          deviceHeight: 2,
        },
      };
    });
    const result = await f.render();
    expect(result.ok).toBe(true);
    expect(f.rasterize).toHaveBeenCalledOnce();
  } finally {
    await f.close();
  }
});

it('preserves cancellation during live export instead of starting another renderer', async () => {
  const f = await fixture();
  const controller = new AbortController();
  try {
    f.exportSelection.mockImplementationOnce(async () => {
      controller.abort();
      return {
        ok: true,
        bytes: TWO_BY_TWO_PNG,
        report: { outcomes: [] },
        geometry: {
          deviceLeft: 0,
          deviceTop: 0,
          deviceWidth: 2,
          deviceHeight: 2,
        },
      };
    });
    const result = await f.render(controller.signal);
    expect(result).toMatchObject({ ok: false, reason: 'timeout' });
    expect(f.rasterize).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

it('frames a live export without changing the document position or canvas camera', async () => {
  const f = await fixture();
  try {
    f.graph.updateComponent('root', 'transform', { x: 20, y: 30 });
    f.request.crystal = print(fromWorkspace(f.doc));
    const result = await f.render();
    expect(result).toMatchObject({
      ok: true,
      bounds: { x: 20, y: 30, width: 2, height: 2 },
    });
    expect(f.exportSelection).toHaveBeenCalledWith(
      ['root'],
      expect.objectContaining({ format: 'png', scale: 1 }),
    );
    expect(f.graph.getNode('root')!.components.transform).toMatchObject({
      x: 20,
      y: 30,
    });
    expect(f.compose).toHaveBeenCalledWith(
      expect.objectContaining({
        roots: [
          expect.objectContaining({
            geometry: {
              deviceLeft: 0,
              deviceTop: 0,
              deviceWidth: 2,
              deviceHeight: 2,
            },
          }),
        ],
      }),
    );
    expect(f.rasterize).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

it('keeps the requested snapshot when the canvas closes during capture', async () => {
  const f = await fixture();
  try {
    f.exportSelection.mockImplementationOnce(async () => {
      f.view.close();
      return {
        ok: true,
        bytes: TWO_BY_TWO_PNG,
        report: { outcomes: [] },
        geometry: {
          deviceLeft: 0,
          deviceTop: 0,
          deviceWidth: 2,
          deviceHeight: 2,
        },
      };
    });
    const result = await f.render();
    expect(result.ok).toBe(true);
    expect(f.rasterize).toHaveBeenCalledOnce();
  } finally {
    await f.close();
  }
});

it.each(['settle', 'export'] as const)(
  'renders the requested snapshot in isolation when the canvas scene detaches during %s',
  async (phase) => {
    const f = await fixture();
    // Releasing the view's attachment detaches its canvas scene.
    const detach = f.view.attach();
    try {
      if (phase === 'settle')
        f.settleApplied.mockImplementationOnce(async () => {
          detach();
          return true;
        });
      else
        f.exportSelection.mockImplementationOnce(async () => {
          detach();
          return {
            ok: true,
            bytes: TWO_BY_TWO_PNG,
            report: { outcomes: [] },
            geometry: {
              deviceLeft: 0,
              deviceTop: 0,
              deviceWidth: 2,
              deviceHeight: 2,
            },
          };
        });
      // A detached scene is a changed scene, not a failed render.
      expect(await f.render()).toMatchObject({ ok: true });
      expect(f.exportSelection).toHaveBeenCalledTimes(
        phase === 'settle' ? 0 : 1,
      );
      expect(f.rasterize).toHaveBeenCalledOnce();
    } finally {
      await f.close();
    }
  },
);

it('keeps settled preview geometry isolated from authored data, Undo and action events', async () => {
  const f = await fixture();
  const before = f.doc.captureSnapshot().update;
  const undoDepth = f.doc.undo.undoStackLength;
  const updates = vi.fn();
  f.doc.ydoc.on('update', updates);
  const authoredActions = vi.fn();
  const stopActions = observeWorkspaceActions(f.doc, authoredActions);
  const layout = f.local.forOwner(Symbol('layout'), {
    role: 'derived-background',
  });
  try {
    layout.overrideNode('root', {
      transform: {
        ...f.graph.getNode('root')!.components.transform,
        x: 20,
        y: 30,
      },
    });
    const result = await f.render();
    expect(result).toMatchObject({
      ok: true,
      bounds: { x: 20, y: 30, width: 2, height: 2 },
    });
    expect(f.graph.getNode('root')!.components.transform).toMatchObject({
      x: 0,
      y: 0,
    });
    expect(f.doc.captureSnapshot().update).toEqual(before);
    expect(f.doc.undo.undoStackLength).toBe(undoDepth);
    expect(updates).not.toHaveBeenCalled();
    expect(authoredActions).not.toHaveBeenCalled();
    expect(f.exportSelection).toHaveBeenCalledOnce();
    expect(f.rasterize).not.toHaveBeenCalled();
  } finally {
    stopActions();
    f.doc.ydoc.off('update', updates);
    layout.clear();
    await f.close();
  }
});

it('settles derived canvas geometry before pinning capture framing', async () => {
  const f = await fixture();
  const derived = f.local.forOwner(Symbol('settled-layout'), {
    role: 'derived-background',
  });
  try {
    f.settleApplied.mockImplementationOnce(async () => {
      derived.overrideNode('root', { transform: { x: 50 } });
      return true;
    });
    expect(await f.render()).toMatchObject({ ok: true, bounds: { x: 50 } });
    expect(f.exportSelection).toHaveBeenCalledWith(
      ['root'],
      expect.objectContaining({ format: 'png', scale: 1 }),
    );
    expect(f.rasterize).not.toHaveBeenCalled();
  } finally {
    derived.clear();
    await f.close();
  }
});

it('discards an export when token state changes and is restored before delivery', async () => {
  const f = await fixture();
  const exportNormally = f.exportSelection.getMockImplementation()!;
  try {
    f.exportSelection.mockImplementationOnce(async () => {
      const original = f.doc.tokenStore.getBaseFontSize();
      f.doc.tokenStore.setBaseFontSize(original + 1);
      f.doc.tokenStore.setBaseFontSize(original);
      return exportNormally();
    });
    expect(await f.render()).toMatchObject({ ok: true });
    expect(f.exportSelection).toHaveBeenCalledOnce();
    expect(f.rasterize).toHaveBeenCalledOnce();
  } finally {
    await f.close();
  }
});

it('ignores document metadata unrelated to the requested design during capture', async () => {
  const f = await fixture();
  try {
    f.exportSelection.mockImplementationOnce(async () => {
      f.doc.ydoc.getMap('test-metadata').set('lastSeen', 123);
      return {
        ok: true,
        bytes: TWO_BY_TWO_PNG,
        report: { outcomes: [] },
        geometry: {
          deviceLeft: 0,
          deviceTop: 0,
          deviceWidth: 2,
          deviceHeight: 2,
        },
      };
    });
    expect(await f.render()).toMatchObject({ ok: true });
    expect(f.exportSelection).toHaveBeenCalledOnce();
    expect(f.rasterize).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

it('measures a 53-node insert from the canonical frame during a drag without rebuilding the document', async () => {
  const f = await fixture();
  const preview = f.local.forOwner(Symbol('drag'));
  try {
    f.graph.batchUpdate(() => {
      f.graph.addNode({ ...createNode('frame'), id: 'unrelated' });
      for (let i = 0; i < 53; i++) {
        const type = (['rect', 'ellipse', 'text'] as const)[i % 3]!;
        f.graph.addNode({ ...createNode(type), id: `insert-${i}` }, 'root');
      }
    });
    const request = {
      op: 'geometry' as const,
      documentId: f.doc.id,
      rootIds: ['root'],
      crystal: print(
        restrictToRenderScope(fromWorkspace(f.doc), { rootIds: ['root'] }),
      ),
    };
    const deps = { provider: fixedGlyphProvider, fonts: noFonts };
    const reference = await measureLocalGeometry(request, deps);
    expect(reference.boxes).toHaveLength(54);
    expect(reference.textExtents).toHaveLength(17);
    preview.overrideNode('root', {
      transform: { ...f.graph.getNode('root')!.components.transform, x: 500 },
    });
    const scratch = vi.spyOn(WorkspaceDoc, 'createEphemeral');
    const reads = vi.spyOn(f.graph, 'getNode');
    try {
      expect(
        await measureLocalGeometry(request, {
          ...deps,
          liveCanvas: f.view.session,
        }),
      ).toEqual(reference);
      expect(scratch).not.toHaveBeenCalled();
      expect(reads).not.toHaveBeenCalledWith('unrelated');
    } finally {
      scratch.mockRestore();
      reads.mockRestore();
    }
  } finally {
    preview.clear();
    await f.close();
  }
});

it('measures the original request if a canonical edit lands during font residency', async () => {
  const f = await fixture();
  try {
    const source = parse(
      `<Crystal><Page id="${f.request.pageId}" name="Home">
      <Frame id="root" w={200} h={100}><Text id="label" w={80} h={20}>Hello</Text></Frame>
    </Page></Crystal>`,
      { mode: 'strict' },
    );
    const applied = await applyPatch(
      f.doc,
      diff(fromWorkspace(f.doc), source.doc),
      {
        label: 'Insert label',
        authority: { kind: 'user' },
      },
    );
    expect(applied.rejected).toEqual([]);
    const request = {
      op: 'geometry' as const,
      documentId: f.doc.id,
      rootIds: ['root'],
      crystal: print(fromWorkspace(f.doc)),
    };
    const reference = await measureLocalGeometry(request, {
      provider: fixedGlyphProvider,
      fonts: noFonts,
    });
    const ensureResident = vi
      .fn(noFonts.ensureResident)
      .mockImplementationOnce(async () => {
        f.graph.updateComponent('root', 'transform', { x: 120 });
      });
    const scratch = vi.spyOn(WorkspaceDoc, 'createEphemeral');
    try {
      const result = await measureLocalGeometry(request, {
        provider: fixedGlyphProvider,
        fonts: { ...noFonts, ensureResident },
        liveCanvas: f.view.session,
      });
      expect(ensureResident).toHaveBeenCalled();
      expect(f.graph.getNode('root')!.components.transform.x).toBe(120);
      expect(result).toEqual(reference);
      expect(scratch).toHaveBeenCalledOnce();
    } finally {
      scratch.mockRestore();
    }
  } finally {
    await f.close();
  }
});

it('uses the imported fractional transform for both look and geometry', async () => {
  const f = await fixture();
  try {
    f.graph.updateComponent(
      'root',
      'transform',
      { x: 1.375, width: 2.625 },
      { preserveFractionalTransform: true },
    );
    f.request.crystal = print(fromWorkspace(f.doc));
    const measured = await measureLocalGeometry(
      {
        op: 'geometry',
        documentId: f.request.documentId,
        crystal: f.request.crystal,
        rootIds: f.request.rootIds,
      },
      {
        provider: fixedGlyphProvider,
        fonts: noFonts,
        liveCanvas: f.view.session,
      },
    );
    const box = new Map(measured.boxes).get('root')!;
    expect(box).toMatchObject({ x: 1, width: 3 });
    expect(await f.render()).toMatchObject({
      ok: true,
      bounds: { x: box.x, width: box.width },
      geometryChangedIds: [],
    });
    expect(f.exportSelection).not.toHaveBeenCalled();
    expect(f.rasterize).toHaveBeenCalledOnce();
  } finally {
    await f.close();
  }
});

it.each([
  ['yjs', 22],
  ['yjs', 88],
  ['compact', 22],
  ['compact', 88],
] as const)(
  'certifies a reopened %s frame with stored width %i',
  async (backend, width) => {
    const original = await fixture(
      await WorkspaceTesting.open({ workspaceId: 'bound-look', backend }),
    );
    let reopened: WorkspaceDoc;
    try {
      const source = parse(
        `<Crystal><Tokens id="core" name="Core">size.card: sizing = "88px"</Tokens>
      <Page id="${original.request.pageId}" name="Home">
        <Frame id="root" w={88} h={2} bind={{"transform:width":{"source":"{size.card}"}}}/>
      </Page></Crystal>`,
        { mode: 'strict' },
      );
      expect(source.diagnostics).toEqual([]);
      const applied = await applyPatch(
        original.doc,
        diff(fromWorkspace(original.doc), source.doc),
        {
          label: 'Bind width',
          authority: { kind: 'user' },
        },
      );
      expect(applied.rejected).toEqual([]);
      original.graph.updateComponent('root', 'transform', { width });
      reopened = await WorkspaceDoc.createEphemeralFromSnapshot(
        original.doc.captureSnapshot(),
      );
    } finally {
      await original.close();
    }
    const f = await fixture(reopened);
    const scratch = vi.spyOn(WorkspaceDoc, 'createEphemeral');
    try {
      expect(f.graph.getNode('root')?.components.transform.width).toBe(width);
      const measured = await measureLocalGeometry(
        {
          op: 'geometry',
          documentId: f.request.documentId,
          crystal: f.request.crystal,
          rootIds: f.request.rootIds,
        },
        {
          provider: fixedGlyphProvider,
          fonts: noFonts,
          liveCanvas: f.view.session,
        },
      );
      const look = await f.render();
      expect(new Map(measured.boxes).get('root')?.width).toBe(88);
      expect(look).toMatchObject({ ok: true, bounds: { width: 88 } });
      expect(f.graph.getNode('root')?.components.transform.width).toBe(width);
      expect(scratch).toHaveBeenCalledTimes(width === 88 ? 0 : 2);
      expect(f.exportSelection).toHaveBeenCalledTimes(width === 88 ? 1 : 0);

      if (width === 88) {
        // The same authored token on a newly edited physical node needs a fresh proof.
        f.graph.updateComponent('root', 'transform', { width: 22 });
        f.request.crystal = print(fromWorkspace(f.doc));
        const after = await measureLocalGeometry(
          {
            op: 'geometry',
            documentId: f.doc.id,
            crystal: f.request.crystal,
            rootIds: ['root'],
          },
          {
            provider: fixedGlyphProvider,
            fonts: noFonts,
            liveCanvas: f.view.session,
          },
        );
        expect(new Map(after.boxes).get('root')?.width).toBe(88);
        expect(scratch).toHaveBeenCalledOnce();
        expect(f.graph.getNode('root')?.components.transform.width).toBe(22);
      }
    } finally {
      scratch.mockRestore();
      await f.close();
    }
  },
);

it('certifies all subfields of one authored typography source with one edit plan', async () => {
  const f = await fixture();
  try {
    const source = parse(
      `<Crystal><Tokens id="tokens" name="Tokens">body.type: typography = {"parts":{"fontFamily":"Inter","fontSize":"24","fontWeight":"600","lineHeight":"120%","letterSpacing":"0"}}</Tokens>
      <Page id="${f.request.pageId}"><Frame id="root" w={100} h={100}><Text id="label" typography="{body.type}">Label</Text></Frame></Page></Crystal>`,
      { mode: 'strict' },
    );
    expect(source.diagnostics).toEqual([]);
    const applied = await applyPatch(
      f.doc,
      diff(fromWorkspace(f.doc), source.doc),
      { label: 'Set typography', authority: { kind: 'user' } },
    );
    expect(applied.rejected).toEqual([]);
    const pageId = f.view.session.binding.getPage().id;
    expect(
      f.doc.valueSourceIndex.getConsumersForNode(pageId, 'label'),
    ).toHaveLength(5);
    const planner = vi.spyOn(editPlanning, 'planEditIntents');
    try {
      expect(
        areValueSourcesMaterialized(f.doc, [
          { pageId, node: f.graph.getNode('label')! },
        ]),
      ).toBe(true);
      expect(planner).toHaveBeenCalledTimes(1);
    } finally {
      planner.mockRestore();
    }
  } finally {
    await f.close();
  }
});

it('reuses a physical text binding proof until its body changes in place', async () => {
  const f = await fixture();
  try {
    const source = parse(
      `<Crystal><Tokens id="tokens" name="Tokens">body.size: fontSize = "24px"</Tokens>
      <Page id="${f.request.pageId}"><Frame id="root" w={100} h={100}><Text id="label" size="{body.size}">Label</Text></Frame></Page></Crystal>`,
      { mode: 'strict' },
    );
    expect(source.diagnostics).toEqual([]);
    const applied = await applyPatch(
      f.doc,
      diff(fromWorkspace(f.doc), source.doc),
      { label: 'Set text source', authority: { kind: 'user' } },
    );
    expect(applied.rejected).toEqual([]);
    const certify = () =>
      areValueSourcesMaterialized(f.doc, [
        {
          pageId: f.view.session.binding.getPage().id,
          node: f.graph.getNode('label')!,
        },
      ]);
    const consumers = vi.spyOn(f.doc.valueSourceIndex, 'getConsumersForNode');
    try {
      expect(certify()).toBe(true);
      expect(certify()).toBe(true);
      expect(consumers).toHaveBeenCalledTimes(1);
      f.graph.editTextBody('label', (body) => body.applyMark('fontSize', 17));
      expect(certify()).toBe(false);
    } finally {
      consumers.mockRestore();
    }
  } finally {
    await f.close();
  }
});

it('preserves stroke participation and weight when measuring rounded explicit and shorthand paint', async () => {
  const cases = [
    { alpha: 0.50196078, weight: 4, shorthand: false, borrows: true },
    { alpha: 0.00001, weight: 4, shorthand: false, borrows: false },
    { alpha: 0.50196078, weight: 4.123456, shorthand: false, borrows: false },
    { alpha: 1, weight: 4, shorthand: true, borrows: true },
    { alpha: 0.00001, weight: 4, shorthand: true, borrows: false },
  ];
  const f = await fixture();
  try {
    const source = parse(
      `<Crystal><Page id="${f.request.pageId}"><Frame id="root" w={100} h={100} layout="row" strokeInLayout={true}><Rect id="child" w={20} h={20}/></Frame></Page></Crystal>`,
      { mode: 'strict' },
    );
    expect(source.diagnostics).toEqual([]);
    const layout = await applyPatch(
      f.doc,
      diff(fromWorkspace(f.doc), source.doc),
      { label: 'Layout', authority: { kind: 'user' } },
    );
    expect(layout.rejected).toEqual([]);
    for (const { alpha, weight, shorthand, borrows } of cases) {
      delete f.request.revision;
      f.rasterize.mockClear();
      const scenario = `alpha ${alpha}, weight ${weight}, shorthand ${shorthand}`;
      const color = shorthand
        ? { r: 0.20000001, g: 0.4, b: 0.6, a: alpha }
        : { r: 0.123456, g: 0.678912, b: 0.123456, a: alpha };
      const opacity = shorthand ? 1 : 0.8;
      const fill = solidFill(color, { opacity });
      f.graph.replaceCollectionItems('root', 'fills', [fill]);
      f.graph.replaceCollectionItems('root', 'strokes', [
        {
          ...createDefaultStroke(),
          ...fill,
          position: 'inside',
          weight: { kind: 'uniform', value: weight },
        },
      ]);
      const root = f.graph.getNode('root')!;
      const paint = { type: 'solid', color };
      expect(root.components.fills?.fills, scenario).toMatchObject([
        { paint, opacity },
      ]);
      expect(root.components.strokes?.strokes, scenario).toMatchObject([
        {
          paint,
          opacity,
          position: 'inside',
          weight: { kind: 'uniform', value: weight },
        },
      ]);
      f.request.crystal = print(fromWorkspace(f.doc));
      const request = {
        op: 'geometry' as const,
        documentId: f.doc.id,
        rootIds: ['root'],
        crystal: f.request.crystal,
      };
      const deps = { provider: fixedGlyphProvider, fonts: noFonts };
      const reference = await measureLocalGeometry(request, deps);
      const scratch = vi.spyOn(WorkspaceDoc, 'createEphemeral');
      try {
        expect(
          await measureLocalGeometry(request, {
            ...deps,
            liveCanvas: f.view.session,
          }),
        ).toEqual(reference);
        expect(scratch, scenario).toHaveBeenCalledTimes(borrows ? 0 : 1);
        f.request.revision = f.doc.getRevision();
        const live = await measureRevisionGeometry(
          { ...request, revision: f.request.revision },
          { ...deps, liveCanvas: f.view.session },
        );
        expect(live, scenario).toEqual(borrows ? reference : undefined);
        await f.render();
        expect(f.exportSelection).not.toHaveBeenCalled();
        expect(f.rasterize).toHaveBeenCalledOnce();
      } finally {
        scratch.mockRestore();
      }
    }
  } finally {
    await f.close();
  }
});

it('measures auto-layout spacing at the precision carried by the request', async () => {
  const f = await fixture();
  try {
    const source = parse(
      `<Crystal><Page id="${f.request.pageId}" name="Home">
      <Frame id="root" w={100} h={100} layout="row" wrap={true} padding={0} wSizing="fixed" hSizing="fixed">
        <Rect id="a" w={50} h={30}/><Rect id="b" w={50} h={30}/>
      </Frame></Page></Crystal>`,
      { mode: 'strict' },
    );
    await applyPatch(f.doc, diff(fromWorkspace(f.doc), source.doc), {
      label: 'Set layout',
      authority: { kind: 'user' },
    });
    const layout = f.graph.getNode('root')!.components.children!.flexLayout!;
    f.graph.updateComponent('root', 'children', {
      flexLayout: {
        ...layout,
        distribution: { ...layout.distribution, gap: 0.000049 },
      },
    });
    const request = {
      op: 'geometry' as const,
      documentId: f.doc.id,
      rootIds: ['root'],
      crystal: print(fromWorkspace(f.doc)),
    };
    const deps = { provider: fixedGlyphProvider, fonts: noFonts };
    const expected = await measureLocalGeometry(request, deps);
    expect(new Map(expected.boxes).get('b')).toMatchObject({ x: 50, y: 0 });
    expect(
      await measureRevisionGeometry(
        { ...request, revision: f.doc.getRevision() },
        { ...deps, liveCanvas: f.view.session },
      ),
    ).toBeUndefined();
    expect(
      await measureLocalGeometry(request, {
        ...deps,
        liveCanvas: f.view.session,
      }),
    ).toEqual(expected);
  } finally {
    await f.close();
  }
});

it('honors a token reference introduced by parsing the exact scoped canvas print', async () => {
  const f = await fixture();
  try {
    const label = createNode('text');
    label.components.text!.doc = createStandaloneTextFragment({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'Hello',
              marks: [
                {
                  type: 'fontFamily',
                  attrs: { value: '{brand.font}', tokenRef: null },
                },
              ],
            },
          ],
        },
      ],
    });
    f.graph.addNode(label, 'root');
    const rootIds = ['root'];
    const request = {
      op: 'geometry' as const,
      documentId: f.doc.id,
      rootIds,
      crystal: print(restrictToRenderScope(fromWorkspace(f.doc), { rootIds })),
    };
    const parsed = parse(request.crystal, { mode: 'lenient' });
    expect(parsed.diagnostics).toEqual([]);
    expect(parsed.doc.nodes.get(label.id)?.attrs.bind).toEqual({
      'text:fontFamily': { source: '{brand.font}' },
    });
    const deps = { provider: fixedGlyphProvider, fonts: noFonts };
    const reference = await measureLocalGeometry(request, deps);
    const scratch = vi.spyOn(WorkspaceDoc, 'createEphemeral');
    try {
      expect(
        await measureLocalGeometry(request, {
          ...deps,
          liveCanvas: f.view.session,
        }),
      ).toEqual(reference);
      expect(scratch).toHaveBeenCalledOnce();
      expect(
        await measureRevisionGeometry(
          { ...request, revision: f.doc.getRevision() },
          { ...deps, liveCanvas: f.view.session },
        ),
      ).toBeUndefined();
    } finally {
      scratch.mockRestore();
    }
  } finally {
    await f.close();
  }
});

it('preserves the requested import precision when an open canvas retains fractional transforms', async () => {
  const f = await fixture();
  try {
    f.graph.updateComponent(
      'root',
      'transform',
      { x: 1.375, width: 2.625 },
      { preserveFractionalTransform: true },
    );
    const request = {
      op: 'geometry' as const,
      documentId: f.doc.id,
      rootIds: ['root'],
      crystal: print(fromWorkspace(f.doc)),
    };
    const deps = { provider: fixedGlyphProvider, fonts: noFonts };
    const expected = await measureLocalGeometry(request, deps);
    expect(new Map(expected.boxes).get('root')?.x).toBe(1);
    expect(
      await measureLocalGeometry(request, {
        ...deps,
        liveCanvas: f.view.session,
      }),
    ).toEqual(expected);
  } finally {
    await f.close();
  }
});

it('measures a board and its same-page component dependencies without replaying an edit', async () => {
  const f = await fixture();
  try {
    await populateModernBench(
      f.doc,
      'modern-1k',
      {
        images: [
          { id: computeImageHash(TWO_BY_TWO_PNG), bytes: TWO_BY_TWO_PNG },
        ],
        fonts: [],
      },
      { reset: true },
    );
    const rootIds = ['modern-board-0'];
    const request = {
      op: 'geometry' as const,
      documentId: f.doc.id,
      rootIds,
      crystal: print(restrictToRenderScope(fromWorkspace(f.doc), { rootIds })),
    };
    const deps = { provider: fixedGlyphProvider, fonts: noFonts };
    const reference = await measureLocalGeometry(request, deps);
    expect(reference.boxes.length).toBe(100);
    const scratch = vi.spyOn(WorkspaceDoc, 'createEphemeral');
    const snapshots = vi.spyOn(f.doc.tokenStore, 'getResolutionSnapshot');
    try {
      expect(
        await measureLocalGeometry(request, {
          ...deps,
          liveCanvas: f.view.session,
        }),
      ).toEqual(reference);
      expect(scratch).not.toHaveBeenCalled();
      expect(
        snapshots.mock.calls.filter(
          ([options]) => options?.previewSelection?.kind === 'canonical',
        ),
      ).toHaveLength(1);
    } finally {
      snapshots.mockRestore();
      scratch.mockRestore();
    }
  } finally {
    await f.close();
  }
});

it('measures a complete revision off-thread and certifies live only if the worker lacks its source', async () => {
  const f = await fixture();
  const session = createIsolatedGeometrySession();
  try {
    const { documentId, rootIds, crystal } = f.request;
    const request = {
      op: 'geometry' as const,
      documentId,
      rootIds,
      crystal,
      revision: f.doc.getRevision(),
    };
    const signal = new AbortController().signal;
    const canvas = vi.fn(() => f.view.session);
    const host = vi.fn<
      NonNullable<LocalAgentEditorRequestDeps['measureAgentGeometry']>
    >((input, provider, loadFonts, signal, observer) =>
      session.measure(
        input,
        {
          signal,
          observer,
          loadFonts: async (usages) => ({
            fonts: await loadFonts(usages, signal),
            provider: provider ?? fixedGlyphProvider,
          }),
        },
        () => null,
      ),
    );
    const deps = {
      findDocument: () => f.doc,
      provider: () => fixedGlyphProvider,
      fonts: noFonts,
      rasterizer: () => fakeRasterizer().rasterizer,
      canvas,
      measureAgentGeometry: host,
    };
    const reference = await measureRevisionGeometry(request, {
      provider: fixedGlyphProvider,
      fonts: noFonts,
      liveCanvas: f.view.session,
    });
    expect(reference?.boxes[0]?.[0]).toBe('root');
    expect(await handleLocalAgentEditorRequest(request, signal, deps)).toEqual(
      reference,
    );
    expect(host).toHaveBeenCalledOnce();
    expect(canvas).not.toHaveBeenCalled();

    host.mockResolvedValueOnce(null);
    expect(await handleLocalAgentEditorRequest(request, signal, deps)).toEqual(
      reference,
    );
    expect(canvas).toHaveBeenCalledOnce();
    canvas.mockClear();
    expect(
      await handleLocalAgentEditorRequest(request, signal, {
        ...deps,
        measureAgentGeometry: undefined,
      }),
    ).toEqual(reference);
    expect(canvas).toHaveBeenCalledOnce();

    // Neither a missing requested root nor a partially recovered parse proves the revision.
    for (const invalid of [
      'not crystal',
      crystal.replace(/id="root"/, 'id="other"'),
      crystal + '<Unknown/>',
    ]) {
      canvas.mockClear();
      expect(
        await handleLocalAgentEditorRequest(
          { ...request, crystal: invalid },
          signal,
          deps,
        ),
      ).toEqual(reference);
      expect(canvas).toHaveBeenCalledOnce();
    }
    host.mockClear();
    expect(
      await handleLocalAgentEditorRequest(
        { ...request, crystal: '' },
        signal,
        deps,
      ),
    ).toEqual(reference);
    expect(host).not.toHaveBeenCalled();
    canvas.mockClear();
    f.graph.updateComponent('root', 'transform', { x: 54 });
    expect(await handleLocalAgentEditorRequest(request, signal, deps)).toEqual(
      reference,
    );
    expect(canvas).not.toHaveBeenCalled();
    const fromSource = await handleLocalAgentEditorRequest(
      { ...request, crystal: 'not crystal' },
      signal,
      deps,
      undefined,
      { requestSnapshotOnly: true },
    );
    expect(fromSource).toMatchObject({
      op: 'geometry',
      boxes: [],
      diagnostics: ['empty-scope'],
    });
    expect(canvas).not.toHaveBeenCalled();
  } finally {
    await session.dispose();
    await f.close();
  }
});

it('answers geometry from the canvas at the request revision without reading its text', async () => {
  const f = await fixture();
  const timing = createDevWorkTimingRecorder();
  try {
    const source = parse(
      `<Crystal><Page id="${f.request.pageId}" name="Home">
      <Frame id="root" w={200} h={100} layout="row" gap={10} padding={20}>
        <Rect id="a" w={30} h={30}/><Text id="label" w={80} h={20} autoResize="auto-width">Hello</Text>
      </Frame>
    </Page></Crystal>`,
      { mode: 'strict' },
    );
    const applied = await applyPatch(
      f.doc,
      diff(fromWorkspace(f.doc), source.doc),
      {
        label: 'Row fixture',
        authority: { kind: 'user' },
      },
    );
    expect(applied.rejected).toEqual([]);
    const rootIds = ['root'];
    const request = {
      op: 'geometry' as const,
      documentId: f.doc.id,
      rootIds,
      crystal: print(restrictToRenderScope(fromWorkspace(f.doc), { rootIds })),
    };
    const deps = { provider: fixedGlyphProvider, fonts: noFonts };
    const reference = await measureLocalGeometry(request, deps);
    timing.drain();
    const scratch = vi.spyOn(WorkspaceDoc, 'createEphemeral');
    try {
      const live = await measureRevisionGeometry(
        { ...request, crystal: 'not crystal', revision: f.doc.getRevision() },
        { ...deps, liveCanvas: f.view.session },
      );
      expect(live).toEqual(reference);
      expect(scratch).not.toHaveBeenCalled();
      const stages = timing.drain().spans.map(({ stage }) => stage);
      expect(stages).not.toContain('agent.scene.read-canvas-scope');
      expect(stages).not.toContain('agent.scene.compare-scope');
    } finally {
      scratch.mockRestore();
    }
  } finally {
    timing.dispose();
    await f.close();
  }
});

it('falls back to the request text when the canvas is at another revision', async () => {
  const f = await fixture();
  try {
    const request = {
      op: 'geometry' as const,
      documentId: f.doc.id,
      rootIds: ['root'],
      crystal: print(fromWorkspace(f.doc)),
      revision: f.doc.getRevision(),
    };
    const deps = { provider: fixedGlyphProvider, fonts: noFonts };
    const reference = await measureLocalGeometry(request, deps);
    f.graph.updateComponent('root', 'transform', { x: 40 });
    expect(
      await measureRevisionGeometry(request, {
        ...deps,
        liveCanvas: f.view.session,
      }),
    ).toBeUndefined();
    expect(
      await measureLocalGeometry(request, {
        ...deps,
        liveCanvas: f.view.session,
      }),
    ).toEqual(reference);
  } finally {
    await f.close();
  }
});

it('keeps the fresh-import transform when the canvas at the request revision retains a fractional one', async () => {
  const f = await fixture();
  try {
    f.graph.updateComponent(
      'root',
      'transform',
      { x: 1.375 },
      { preserveFractionalTransform: true },
    );
    const request = {
      op: 'geometry' as const,
      documentId: f.doc.id,
      rootIds: ['root'],
      crystal: print(fromWorkspace(f.doc)),
      revision: f.doc.getRevision(),
    };
    const deps = {
      provider: fixedGlyphProvider,
      fonts: noFonts,
      liveCanvas: f.view.session,
    };
    expect(await measureRevisionGeometry(request, deps)).toBeUndefined();
    expect(
      new Map((await measureLocalGeometry(request, deps)).boxes).get('root')?.x,
    ).toBe(1);
  } finally {
    await f.close();
  }
});

it('draws a look from the canvas at the request revision without reading its text', async () => {
  const f = await fixture();
  try {
    f.request.crystal = 'not crystal';
    f.request.revision = f.doc.getRevision();
    expect(await f.render()).toMatchObject({ ok: true, bounds: { x: 0 } });
    expect(f.exportSelection).toHaveBeenCalledOnce();
    expect(f.rasterize).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

it('renders the prepared snapshot in isolation when the canvas moves during a revision export', async () => {
  const f = await fixture();
  try {
    f.request.crystal = 'not crystal';
    f.request.revision = f.doc.getRevision();
    f.exportSelection.mockImplementationOnce(async () => {
      f.graph.updateComponent('root', 'transform', { x: 50 });
      return {
        ok: true,
        bytes: TWO_BY_TWO_PNG,
        report: { outcomes: [] },
        geometry: {
          deviceLeft: 0,
          deviceTop: 0,
          deviceWidth: 2,
          deviceHeight: 2,
        },
      };
    });
    const scratch = vi.spyOn(WorkspaceDoc, 'createEphemeral');
    try {
      // The certified snapshot draws; nothing is parsed or materialized again.
      expect(await f.render()).toMatchObject({ ok: true, bounds: { x: 0 } });
      expect(f.rasterize).toHaveBeenCalledOnce();
      expect(scratch).not.toHaveBeenCalled();
    } finally {
      scratch.mockRestore();
    }
  } finally {
    await f.close();
  }
});

it('uses the helper page when Yjs pages contain the same requested frame ID', async () => {
  const f = await fixture(
    await WorkspaceTesting.open({
      workspaceId: 'colliding-agent',
      backend: 'yjs',
    }),
  );
  const projection = CrystalProjection.attach(f.doc);
  try {
    f.graph.updateComponent('root', 'transform', { width: 111 });
    const second = f.doc.getPage(f.doc.addPage('Second'))!;
    second.sceneGraph.addNode({
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 222, height: 2 },
      }),
      id: 'root',
    });
    const rootIds = ['root'];
    const request = {
      op: 'geometry' as const,
      documentId: f.doc.id,
      rootIds,
      crystal: print(restrictToRenderScope(projection.current(), { rootIds })),
      revision: f.doc.getRevision(),
    };
    const deps = {
      provider: fixedGlyphProvider,
      fonts: noFonts,
      liveCanvas: f.view.session,
    };
    expect(
      new Map((await measureLocalGeometry(request, deps)).boxes).get('root')
        ?.width,
    ).toBe(222);
    expect(await measureRevisionGeometry(request, deps)).toBeUndefined();
  } finally {
    projection.destroy();
    await f.close();
  }
});

it('measures the helper subtree when a legacy ID collision hides a live child', async () => {
  const f = await fixture(
    await WorkspaceTesting.open({
      workspaceId: 'shadowed-child',
      backend: 'yjs',
    }),
  );
  const second = f.doc.getPage(f.doc.addPage('Second'))!;
  const view = createPageCanvasSession(
    f.doc,
    second,
    {
      viewId: 'second',
      paneId: 'other',
      resource: { kind: 'canvas', key: f.doc.id },
    },
    () => true,
  );
  try {
    second.sceneGraph.addNode({ ...createNode('frame'), id: 'board' });
    second.sceneGraph.addNode({ ...createNode('rect'), id: 'root' }, 'board');
    const rootIds = ['board'];
    const request = {
      op: 'geometry' as const,
      documentId: f.doc.id,
      rootIds,
      crystal: print(restrictToRenderScope(fromWorkspace(f.doc), { rootIds })),
      revision: f.doc.getRevision(),
    };
    const deps = { provider: fixedGlyphProvider, fonts: noFonts };
    const expected = await measureLocalGeometry(request, deps);
    expect(expected.boxes.map(([id]) => id)).toEqual(['board']);
    expect(
      await measureLocalGeometry(request, {
        ...deps,
        liveCanvas: view.session,
      }),
    ).toEqual(expected);
    expect(
      await measureRevisionGeometry(request, {
        ...deps,
        liveCanvas: view.session,
      }),
    ).toBeUndefined();
  } finally {
    view.close();
    await f.close();
  }
});

it('stops reading an oversized live frame at each request limit and counts repeated roots only once', async () => {
  const f = await fixture();
  try {
    const { session } = f.view;
    const smallScope = prepareRasterSceneScope(fromWorkspace(f.doc), f.request);
    const rect = createNode('rect');
    const addChildren = (start: number, end: number) =>
      f.graph.batchUpdate(() => {
        for (let i = start; i < end; i++)
          f.graph.addNode({ ...rect, id: 'rect-' + i }, 'root');
      });
    addChildren(0, DETACHED_RENDER_MAX_NODES - 1);
    const graphRead = vi.spyOn(f.graph, 'getNode');
    try {
      const revision = f.doc.getRevision();
      expect(
        await measureRevisionGeometry(
          {
            op: 'geometry',
            documentId: f.doc.id,
            crystal: f.request.crystal,
            revision,
            rootIds: ['root'],
          },
          { liveCanvas: session, provider: fixedGlyphProvider, fonts: noFonts },
        ),
      ).toBeUndefined();
      expect(graphRead.mock.calls.some(([id]) => id.startsWith('rect-'))).toBe(
        false,
      );
      expect(agentSceneSourceMatcher(session, smallScope).matches()).toBe(
        false,
      );
      expect(graphRead.mock.calls.some(([id]) => id.startsWith('rect-'))).toBe(
        false,
      );
      expect(
        revisionSceneSource(
          session,
          revision,
          ['root', 'root'],
          'exact',
          DETACHED_RENDER_MAX_NODES,
        ).matchingNodes()?.size,
      ).toBe(DETACHED_RENDER_MAX_NODES);
      addChildren(DETACHED_RENDER_MAX_NODES - 1, DETACHED_RENDER_MAX_NODES);
      f.request.crystal = print(fromWorkspace(f.doc));
      f.request.revision = f.doc.getRevision();
      graphRead.mockClear();
      expect(await f.render()).toMatchObject({
        ok: false,
        reason: 'too-large',
      });
      expect(graphRead.mock.calls.some(([id]) => id.startsWith('rect-'))).toBe(
        false,
      );
    } finally {
      graphRead.mockRestore();
    }
  } finally {
    await f.close();
  }
});

it.each(['yjs', 'compact'] as const)(
  'declines both cached scene proofs during an open %s transaction',
  async (backend) => {
    const f = await fixture(
      await WorkspaceTesting.open({
        workspaceId: 'agent-open-transaction',
        backend,
      }),
    );
    try {
      const canvas = f.view.session;
      const scope = prepareRasterSceneScope(fromWorkspace(f.doc), f.request);
      const matchers = [
        agentSceneSourceMatcher(canvas, scope),
        revisionSceneSource(
          canvas,
          f.doc.getRevision(),
          f.request.rootIds,
          'exact',
          DETACHED_RENDER_MAX_NODES,
        ),
      ];
      for (const matcher of matchers) expect(matcher.matches()).toBe(true);
      f.graph.batchUpdate(() => {
        f.graph.addNode({ ...createNode('rect'), id: 'new-child' }, 'root');
        for (const matcher of matchers) expect(matcher.matches()).toBe(false);
      });
      for (const matcher of matchers) expect(matcher.matches()).toBe(false);
    } finally {
      await f.close();
    }
  },
);

it.each(['duplicate removal', 'unpublished insertion'])(
  'answers geometry and Look from the helper snapshot after %s',
  async (scenario) => {
    const f = await fixture(
      await WorkspaceTesting.open({
        workspaceId: 'agent-helper-projection',
        backend: 'yjs',
      }),
    );
    let projection: CrystalProjection | undefined;
    try {
      const child = { ...createNode('rect'), id: 'child' };
      const readRequest = () => {
        const snapshot = projection!.current();
        f.request.crystal = print(restrictToRenderScope(snapshot, f.request));
        f.request.revision = CrystalProjection.revisionOf(snapshot);
      };
      if (scenario === 'duplicate removal') {
        const other = f.doc.getPage(f.doc.addPage('Second'))!;
        f.graph.addNode(child, 'root');
        other.sceneGraph.addNode({ ...createNode('rect'), id: child.id });
        projection = CrystalProjection.attach(f.doc);
        other.sceneGraph.removeNode(child.id);
        readRequest();
      } else {
        projection = CrystalProjection.attach(f.doc);
        f.graph.batchUpdate(() => {
          f.graph.addNode(child, 'root');
          readRequest();
        });
      }
      const request = { ...f.request, op: 'geometry' as const };
      const deps = {
        provider: fixedGlyphProvider,
        fonts: noFonts,
        liveCanvas: f.view.session,
      };
      const measured =
        (await measureRevisionGeometry(request, deps)) ??
        (await measureLocalGeometry(request, deps));
      expect(measured.boxes.map(([id]) => id)).toEqual(['root']);
      expect(await f.render()).toMatchObject({ ok: true });
      expect(f.exportSelection).not.toHaveBeenCalled();
      expect(f.rasterize).toHaveBeenCalledOnce();
    } finally {
      projection?.destroy();
      await f.close();
    }
  },
);

it.each([true, false])(
  'renders a small helper snapshot independently of the visible canvas (revision supplied: %s)',
  async (withRevision) => {
    const f = await fixture();
    try {
      if (withRevision) f.request.revision = f.doc.getRevision();
      const isolated = fakeRasterizer();
      const signal = new AbortController().signal;
      const result = await renderDetached(f.request, {
        get provider(): never {
          throw new Error('consulted live text measurement');
        },
        get liveCanvas(): never {
          throw new Error('consulted visible canvas');
        },
        get rasterizer(): never {
          throw new Error('used visible renderer');
        },
        images: async () => undefined,
        fonts: noFonts,
        signal,
        renderOffThread(request, editor) {
          f.graph.updateComponent('root', 'transform', { x: 80 });
          if (request.op !== 'render') throw new Error('expected a look');
          return renderLookRequest(request, {
            rasterizer: isolated.rasterizer,
            signal,
            images: editor.images,
            loadFonts: async (usages) => editor.residentFonts(usages),
            pngComposer: { compose: f.compose },
          });
        },
      });
      expect(result).toMatchObject({ ok: true, bounds: { x: 0 } });
      expect(isolated.rasterize).toHaveBeenCalledOnce();
      expect(f.exportSelection).not.toHaveBeenCalled();
      expect(f.graph.getNode('root')?.components.transform.x).toBe(80);
    } finally {
      await f.close();
    }
  },
);

it('performs the complete cold render of a large older request without consulting canvas nodes', async () => {
  const f = await fixture();
  try {
    f.request.crystal = f.request.crystal.replace(
      '</Crystal>',
      ' '.repeat(64 * 1024) + '</Crystal>',
    );
    f.request.revision = f.doc.getRevision();
    f.graph.updateComponent('root', 'transform', { x: 80 });
    const isolated = fakeRasterizer();
    const signal = new AbortController().signal;
    const result = await renderDetached(f.request, {
      provider: fixedGlyphProvider,
      rasterizer: fakeRasterizer().rasterizer,
      liveCanvas: f.view.session,
      images: async () => undefined,
      fonts: noFonts,
      signal,
      renderOffThread(request, editor) {
        if (request.op !== 'render') throw new Error('expected a look');
        return renderLookRequest(request, {
          rasterizer: isolated.rasterizer,
          signal,
          images: editor.images,
          loadFonts: async (usages) => editor.residentFonts(usages),
          pngComposer: { compose: f.compose },
        });
      },
    });
    expect(result).toMatchObject({ ok: true, bounds: { x: 0 } });
    expect(f.exportSelection).not.toHaveBeenCalled();
    expect(isolated.rasterize).toHaveBeenCalledOnce();
  } finally {
    await f.close();
  }
});
