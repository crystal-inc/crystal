import { expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createNode } from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import { applyPatch, diff, fromWorkspace, parse, print, restrictToRenderScope } from '@repo/crystal-format';
import { observeWorkspaceActions } from '@/features/editor/core/workspace/workspaceActionEvents';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { renderLocalLook } from '@/features/agent/local/editor-requests/renderLocalLook';
import {
  fakeRasterizer,
  fixedGlyphProvider,
  noFonts,
  TWO_BY_TWO_PNG,
} from './_fixtures';

async function fixture() {
  const doc = await WorkspaceTesting.open({ workspaceId: 'live-look' });
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  graph.addNode({
    ...createNode('frame', { transform: { x: 0, y: 0, width: 2, height: 2 } }),
    id: 'root',
  });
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
  const request: Parameters<typeof renderLocalLook>[0] = {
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
      renderLocalLook(request, {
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
    });
    f.graph.updateCollectionItem('root', 'fills', 'fill-0', {
      paint: { type: 'program', programId: 'wave', inputs: {} },
    });
    f.request.crystal = print(fromWorkspace(f.doc));
    expect(await f.render()).toMatchObject({ ok: true });
    expect(f.exportSelection).not.toHaveBeenCalled();
    expect(f.rasterize).toHaveBeenCalledOnce();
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
      expect.objectContaining({ format: 'png' }),
    );
    expect(f.rasterize).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

it('uses the live renderer for an exact scoped request even when the page has unrelated frames', async () => {
  const f = await fixture();
  try {
    f.graph.addNode({ ...createNode('frame', { transform: { x: 100, y: 0, width: 2, height: 2 } }), id: 'other' });
    f.request.crystal = print(restrictToRenderScope(fromWorkspace(f.doc), { rootIds: ['root'], pageId: f.request.pageId }));
    expect(await f.render()).toMatchObject({ ok: true });
    expect(f.exportSelection).toHaveBeenCalledOnce();
    expect(f.rasterize).not.toHaveBeenCalled();
  } finally {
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
  try {
    f.graph.updateComponent('root', 'transform', { x: 50 });
    const result = await f.render();
    expect(result).toMatchObject({ ok: true, bounds: { x: 0 } });
    expect(f.graph.getNode('root')!.components.transform.x).toBe(50);
    expect(f.exportSelection).not.toHaveBeenCalled();
    expect(f.rasterize).toHaveBeenCalledOnce();
  } finally {
    await f.close();
  }
});

it('rejects live capture when a default component swap dependency differs from the requested snapshot', async () => {
  const f = await fixture();
  try {
    const parsed = parse(`<Crystal><Page id="${f.request.pageId}" name="Home">
      <Frame id="root" w={2} h={2}><Instance id="outer" of="variant" ofSet="set" w={2} h={2}/></Frame>
      <ComponentSet id="set" axes={[]} defaultVariant="variant" propDefs={[{"id":"icon","name":"Icon","type":"instanceSwap","defaultValue":"alternate"}]}>
        <Variant id="variant" variant={{}} w={2} h={2}><Instance id="nested" of="base-variant" ofSet="base" w={2} h={2} propRefs={{"mainComponent":"icon"}}/></Variant>
      </ComponentSet>
      <ComponentSet id="base" axes={[]} defaultVariant="base-variant"><Variant id="base-variant" variant={{}} w={2} h={2}/></ComponentSet>
      <ComponentSet id="alternate" axes={[]} defaultVariant="alternate-variant"><Variant id="alternate-variant" variant={{}} w={2} h={2}/></ComponentSet>
    </Page></Crystal>`, { mode: 'strict' });
    expect(parsed.ok).toBe(true);
    const applied = await applyPatch(f.doc, diff(fromWorkspace(f.doc), parsed.doc), { label: 'Swap fixture', authority: { kind: 'user' } });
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
    const result = await f.render();
    expect(result).toMatchObject({ ok: true, bounds: { x: 0 } });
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
