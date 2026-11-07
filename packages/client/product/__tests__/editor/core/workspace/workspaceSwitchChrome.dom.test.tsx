import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { WorkspaceDoc } from '@repo/workspace';
import * as resourceOrigins from '@/features/editor/core/workspace/createEditorResourceOrigin';
import {
  documents,
  persistedProduct,
  setupProductCanvasHarness,
} from './_productCanvasHarness';

setupProductCanvasHarness();

it('keeps the editor titlebar and tools visible while the next workspace opens', async () => {
  const first = await WorkspaceDoc.open({
    workspaceId: `first-${crypto.randomUUID()}`,
  });
  const next = await WorkspaceDoc.open({
    workspaceId: `next-${crypto.randomUUID()}`,
  });
  documents.push(first, next);
  first.addPage('Outgoing Page');
  next.addPage('Incoming Page');
  let allowAccess!: () => void;
  const access = new Promise<void>((resolve) => {
    allowAccess = resolve;
  });
  const mock = vi.mocked(resourceOrigins.createEditorResourceOrigin);
  const createOrigin = mock.getMockImplementation()!;
  mock.mockImplementation((...args) => {
    const origin = createOrigin(...args);
    if (args[1] !== next.id) return origin;
    return {
      ...origin,
      readAccess: async (...input) => {
        await access;
        return origin.readAccess(...input);
      },
    };
  });

  window.history.replaceState(null, '', `/editor/${first.id}`);
  const user = userEvent.setup();
  render(persistedProduct([first, next], { primaryLayout: true }));
  await screen.findByRole('tab', { name: 'Outgoing Page' });
  await user.click(
    await screen.findByRole('button', { name: 'Main project / Main document' }),
  );
  try {
    await user.click(
      await screen.findByRole('menuitemradio', { name: 'Side document' }),
    );
    const loading = await screen.findByRole('status', { name: 'Opening file' });
    const tabs = loading.querySelector('[aria-label="Open views"]');
    expect(tabs?.querySelector('[aria-label="Outgoing Page"]')).toBeTruthy();
    expect(tabs?.closest('[inert]')).toBeTruthy();
    expect(
      loading.querySelector('[aria-label="Editor tools"]')?.closest('[inert]'),
    ).toBeTruthy();
    expect(
      within(loading).getByRole('button', { name: 'Go to dashboard' }),
    ).toBeTruthy();
  } finally {
    await act(async () => allowAccess());
  }
  expect(
    await screen.findByRole('tab', { name: 'Incoming Page' }),
  ).toBeTruthy();
  expect(
    screen
      .getByRole('region', { name: 'Editor shell' })
      .hasAttribute('data-editor-chrome-entrance'),
  ).toBe(false);
  expect(screen.queryByRole('status', { name: 'Opening file' })).toBeNull();
});
