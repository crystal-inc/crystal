import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { WorkspaceDoc } from '@repo/workspace';
import { expect, it } from 'vitest';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useRendererStatusStore } from '@/features/editor/core/stores/rendererStatus';
import {
  documents,
  fixture,
  persistedProduct,
  setupProductCanvasHarness,
} from './_productCanvasHarness';

setupProductCanvasHarness();

it('covers the old native frame until the newest Page is presented', async () => {
  const doc = await WorkspaceDoc.open({
    workspaceId: `page-presentation-${crypto.randomUUID()}`,
  });
  documents.push(doc);
  doc.addPage('Page 2');
  doc.addPage('Page 3');
  window.history.replaceState(null, '', `/editor/${doc.id}`);

  const receipts: (() => void)[] = [];
  fixture.awaitNativePresentation = () =>
    new Promise((resolve) =>
      receipts.push(() => resolve({ hostInstance: '1', sceneGeneration: '1' })),
    );
  render(persistedProduct([doc]));

  const pane = await screen.findByRole('region', { name: 'Main canvas pane' });
  const canvas = () => pane.querySelector('[data-canvas-view] canvas');
  const cover = pane.querySelector<HTMLElement>('[data-native-canvas-cover]')!;
  const revealed = () =>
    cover.style.getPropertyValue('--native-canvas-reveal') === 'transparent';
  const select = (name: string) =>
    fireEvent.click(screen.getByRole('tab', { name }));

  await waitFor(() => expect(receipts).toHaveLength(1));
  await act(async () => receipts[0]!());
  // The fixture's host never reports itself ready.
  act(() =>
    useRendererStatusStore.getState().setRendererStatus({ kind: 'ready' }),
  );
  expect(revealed()).toBe(true);
  const mainCanvas = canvas();
  expect(mainCanvas).toBeTruthy();

  const loading = () =>
    screen.queryByRole('status', { name: 'Loading canvas' });
  expect(loading()).toBeNull();
  select('Page 2');
  // The click answers in its own turn; the page is bound after that paint.
  expect(loading()).toBeTruthy();
  expect(revealed()).toBe(true);
  await waitFor(() => expect(receipts).toHaveLength(2));
  expect(revealed()).toBe(false);
  select('Page 3');
  await waitFor(() => expect(receipts).toHaveLength(3));

  await act(async () => receipts[1]!());
  expect(revealed()).toBe(false);
  expect(loading()).toBeTruthy();
  await act(async () => receipts[2]!());
  expect(revealed()).toBe(true);
  expect(loading()).toBeNull();

  // Both changes can land between frames, leaving the renderer on the same graph.
  const pageIds = doc.getUserPages().map((page) => page.id);
  act(() => {
    useActivePageStore.getState().setActivePageId(pageIds[1]!);
    useActivePageStore.getState().setActivePageId(pageIds[2]!);
  });
  expect(revealed()).toBe(false);
  await waitFor(() => expect(receipts).toHaveLength(4));
  await act(async () => receipts[3]!());
  expect(revealed()).toBe(true);
  expect(loading()).toBeNull();
  expect(canvas()).toBe(mainCanvas);
});
