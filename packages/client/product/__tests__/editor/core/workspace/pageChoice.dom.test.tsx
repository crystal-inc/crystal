import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { createNode } from '@repo/engine/nodes';
import { nodeSceneTarget } from '@repo/engine/scene';
import { WorkspaceDoc } from '@repo/workspace';
import { expect, it } from 'vitest';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import {
  documents,
  nativeWork,
  persistedProduct,
  setupProductCanvasHarness,
} from './_productCanvasHarness';

setupProductCanvasHarness();

const active = () => useActivePageStore.getState().activePageId;

/** Three pages with the middle one shown, and a click on the tab of the last that is not bound yet. */
async function chooseLastPage() {
  const doc = await WorkspaceDoc.open({
    workspaceId: `page-choice-${crypto.randomUUID()}`,
  });
  documents.push(doc);
  const shown = doc.addPage('Shown');
  const chosen = doc.addPage('Chosen');
  doc
    .getPage(shown)!
    .sceneGraph.addNode({ ...createNode('frame', {}), id: 'shape' }, null);
  window.history.replaceState(null, '', `/editor/${doc.id}`);
  render(persistedProduct([doc]));
  const tab = (name: string) => screen.findByRole('tab', { name });
  fireEvent.click(await tab('Shown'));
  await waitFor(() => expect(active()).toBe(shown));
  await waitFor(() => expect(nativeWork.at(-1)?.renders).toBeGreaterThan(0));
  act(() => useSelectionStore.getState().select(nodeSceneTarget('shape')));
  fireEvent.click(await tab('Chosen'));
  expect(active()).toBe(shown);
  return { doc, shown, chosen };
}

it('leaves the page before alone when a command follows the choice of another', async () => {
  const { doc, shown, chosen } = await chooseLastPage();
  fireEvent.keyDown(document.body, { key: 'Backspace', code: 'Backspace' });
  expect(active()).toBe(chosen);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  expect(doc.getPage(shown)!.sceneGraph.getNode('shape')).toBeDefined();
});

it('opens the page chosen when the page before is deleted elsewhere', async () => {
  const { doc, shown, chosen } = await chooseLastPage();
  act(() => doc.removePages([shown]));
  expect(active()).toBe(chosen);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  expect(active()).toBe(chosen);
});
