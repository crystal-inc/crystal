import { afterEach, describe, expect, it, vi } from 'vitest';
import { JSDOM } from 'jsdom';

vi.mock('@repo/ui-kit/feedback/notify', () => ({ notify: vi.fn() }));
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createBehaviorEntry, createNode } from '@repo/engine/nodes';
import type { SceneGraph } from '@repo/engine/scene';
import { openNodesInBrowser } from '@/features/editor/core/operations/openNodesInBrowser';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import type { BrowserHtmlDocument } from '@/platform/BrowserHost';

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  setCurrentDoc(null);
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function addFrame(graph: SceneGraph, id: string, navigateTo?: string): void {
  graph.addNode({ ...createNode('frame'), id, name: id });
  if (navigateTo === undefined) return;
  graph.addNode(
    {
      ...createNode('rect', {
        behavior: {
          entries: [
            createBehaviorEntry({
              kind: 'navigate',
              navigate: { frameId: navigateTo },
              js: `crystal.navigate(${JSON.stringify(navigateTo)})`,
            }),
          ],
        },
      }),
      id: `${id}-button`,
    },
    id,
  );
}

/** Top-level frames: home → about → contact, plus an unreachable `unrelated`. */
async function setup(): Promise<void> {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  setCurrentDoc(doc);
  const graph = doc.getPages()[0]!.sceneGraph;
  cleanups.push(attachSceneGraph(graph), () => doc.destroy());
  addFrame(graph, 'home', 'about');
  addFrame(graph, 'about', 'contact');
  addFrame(graph, 'contact');
  addFrame(graph, 'unrelated');
}

async function open(nodeIds: readonly string[]): Promise<string> {
  const openPreview = vi.fn((_document: BrowserHtmlDocument) => true);
  const result = await openNodesInBrowser({ nodeIds, openPreview });
  expect(result.ok).toBe(true);
  const html = openPreview.mock.calls[0]![0].html;
  const dom = new JSDOM(html);
  const source = dom.window.document.querySelector('iframe')?.srcdoc ?? html;
  dom.window.close();
  return source;
}

describe('Open in browser — behavior', () => {
  it('exports the navigate closure as extra roots and nothing else', async () => {
    await setup();
    const html = await open(['home']);
    for (const id of ['home', 'about', 'contact'])
      expect(html).toContain(`data-crystal-root="${id}"`);
    expect(html).not.toContain('data-crystal-root="unrelated"');
    expect(html).toMatch(
      /<main data-crystal-root="about" style="[^"]*" hidden>/,
    );
    expect(html).toContain('crystal.navigate(\\"about\\")');
  });

  it('a frame without navigate entries exports alone', async () => {
    await setup();
    const html = await open(['contact']);
    expect(html).toContain('data-crystal-root="contact"');
    for (const id of ['home', 'about', 'unrelated'])
      expect(html).not.toContain(`data-crystal-root="${id}"`);
  });
});
