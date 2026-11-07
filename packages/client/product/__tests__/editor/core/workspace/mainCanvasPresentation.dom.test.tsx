import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { WorkspaceDoc } from '@repo/workspace';
import { expect, it } from 'vitest';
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
  expect(revealed()).toBe(true);
  const mainCanvas = canvas();
  expect(mainCanvas).toBeTruthy();

  select('Page 2');
  expect(revealed()).toBe(false);
  await waitFor(() => expect(receipts).toHaveLength(2));
  select('Page 3');
  await waitFor(() => expect(receipts).toHaveLength(3));

  await act(async () => receipts[1]!());
  expect(revealed()).toBe(false);
  await act(async () => receipts[2]!());
  expect(revealed()).toBe(true);

  // Both changes can land between frames, leaving the renderer on the same graph.
  const secondTab = screen.getByRole('tab', { name: 'Page 2' });
  const thirdTab = screen.getByRole('tab', { name: 'Page 3' });
  act(() => {
    secondTab.click();
    thirdTab.click();
  });
  expect(revealed()).toBe(false);
  await waitFor(() => expect(receipts).toHaveLength(4));
  await act(async () => receipts[3]!());
  expect(revealed()).toBe(true);
  expect(canvas()).toBe(mainCanvas);
});
