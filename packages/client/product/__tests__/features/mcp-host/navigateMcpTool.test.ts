import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fitBoundsToViewport } from '@repo/engine/geometry';
import { nodeSceneTargets } from '@repo/engine/scene';
import { createNavigateMcpTool } from '@/features/mcp-host/application/navigateMcpTool';
import {
  addRect,
  call,
  failure,
  openEditorToolFixture,
  type EditorToolFixture,
} from './_editorToolFixtures';

let fixture: EditorToolFixture;
beforeEach(async () => {
  fixture = await openEditorToolFixture();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await fixture.dispose();
});

function animations() {
  // The real animateTo drives requestAnimationFrame; record where it would land.
  return vi
    .spyOn(fixture.session.binding.state.viewport.getState(), 'animateTo')
    .mockImplementation(() => {});
}

describe('navigate', () => {
  it('reports the shown page, selection and visible world area without changing anything', async () => {
    const { page, session } = fixture;
    addRect(page, 'a', { x: 0, y: 0, width: 50, height: 50 });
    session.binding.state.viewport
      .getState()
      .setViewport({ x: 100, y: 50, scale: 2 });
    const tool = createNavigateMcpTool(session);

    const result = await call(tool, {});

    expect(result.structuredContent).toEqual({
      page: { id: page.id, name: page.name },
      pages: [{ id: page.id, name: page.name }],
      selection: [],
      viewport: { x: 100, y: 50, scale: 2 },
      visibleBounds: { x: -50, y: -25, width: 500, height: 400 },
    });
  });

  it('selects elements and frames them with the geometry the canvas draws', async () => {
    const { page, session } = fixture;
    addRect(page, 'a', { x: 100, y: 100, width: 200, height: 100 });
    addRect(page, 'b', { x: 400, y: 300, width: 100, height: 100 });
    const animateTo = animations();
    const tool = createNavigateMcpTool(session);

    const result = await call(tool, {
      select: ['a', 'b'],
      zoomTo: 'selection',
    });

    const target = fitBoundsToViewport(
      { x: 100, y: 100, width: 400, height: 300 },
      { width: 1000, height: 800 },
    );
    expect(animateTo).toHaveBeenCalledWith(target);
    expect([
      ...session.binding.state.selection.getState().selection.targets.values(),
    ]).toEqual(nodeSceneTargets(['a', 'b']));
    expect(result.structuredContent).toMatchObject({
      selection: ['a', 'b'],
      viewport: target,
      framed: true,
      visibleBounds: {
        x: -target.x / target.scale,
        y: -target.y / target.scale,
        width: 1000 / target.scale,
        height: 800 / target.scale,
      },
    });
  });

  it('shows the page that holds the named elements', async () => {
    const { doc, session } = fixture;
    const otherId = doc.addPage('Variants');
    addRect(doc.getPage(otherId)!, 'far', {
      x: 0,
      y: 0,
      width: 10,
      height: 10,
    });
    animations();
    const tool = createNavigateMcpTool(session);

    const result = await call(tool, { zoomTo: ['far'] });

    expect(session.binding.state.page.getState().activePageId).toBe(otherId);
    expect(result.structuredContent).toMatchObject({
      page: { id: otherId, name: 'Variants' },
      framed: true,
    });
  });

  it('clears the selection with an empty list', async () => {
    const { page, session } = fixture;
    addRect(page, 'a', { x: 0, y: 0, width: 10, height: 10 });
    session.state.select(nodeSceneTargets(['a']));
    const tool = createNavigateMcpTool(session);
    expect((await call(tool, { select: [] })).structuredContent).toMatchObject({
      selection: [],
    });
  });

  it('refuses unknown elements, unknown pages and elements spread over pages before changing the view', async () => {
    const { doc, page, session } = fixture;
    addRect(page, 'a', { x: 0, y: 0, width: 10, height: 10 });
    const otherId = doc.addPage('Other');
    addRect(doc.getPage(otherId)!, 'b', { x: 0, y: 0, width: 10, height: 10 });
    const tool = createNavigateMcpTool(session);

    expect(await failure(tool, { select: ['ghost'] })).toMatch(
      /^missing-nodes: ghost/,
    );
    expect(await failure(tool, { select: ['a', 'b'] })).toMatch(
      /^pages-differ:/,
    );
    expect(await failure(tool, { pageId: 'nope' })).toMatch(/^missing-page:/);
    expect(await failure(tool, { pageId: otherId, select: ['a'] })).toMatch(
      /^pages-differ:/,
    );
    expect(await failure(tool, { zoomTo: 'selection' })).toMatch(
      /^nothing-to-frame: nothing is selected/,
    );
    expect(session.binding.state.page.getState().activePageId).toBe(page.id);
  });

  it('never shows, lists or names the library page', async () => {
    const { doc, page, session } = fixture;
    const libraryId = doc.ensureLibraryPage();
    addRect(doc.getPage(libraryId)!, 'kept', {
      x: 0,
      y: 0,
      width: 10,
      height: 10,
    });
    const tool = createNavigateMcpTool(session);

    expect(await failure(tool, { pageId: libraryId })).toMatch(
      /^missing-page:/,
    );
    // Its nodes read as absent, with nothing that says a hidden page holds them.
    const refused = await failure(tool, { select: ['kept'] });
    expect(refused).toMatch(/^missing-nodes: kept not found/);
    expect(refused).not.toMatch(/internal|library/i);
    const result = await call(tool, {});
    expect(
      (result.structuredContent as { pages: { id: string }[] }).pages.map(
        (entry) => entry.id,
      ),
    ).toEqual([page.id]);
    expect(session.binding.state.page.getState().activePageId).toBe(page.id);
  });
});
