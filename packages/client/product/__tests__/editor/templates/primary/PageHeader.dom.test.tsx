import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OverlayProvider } from '@repo/ui-kit/overlays';
import { useEditorChromeStore } from '@/features/editor/core/stores/editorChrome';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { EditorSpaceProvider } from '@/features/editor/core/workspace/EditorSpaceContext';
import { PageHeader } from '@/features/editor/templates/primary/PageHeader';
import { APP_SHELL_BAR_HEIGHT } from '@/shared/app-shell/metrics';
import { BrowserPane } from '@/features/editor/ui/editor/components/browser/BrowserPane';
import { installBrowserHost } from '../../../_browserHostFixture';
import { renderWithDoc } from '../../../_test-utils';

let host: ReturnType<typeof installBrowserHost>;

beforeEach(() => {
  host = installBrowserHost();
  useEditorChromeStore.getState().update({ headerOpen: true });
});
afterEach(() => {
  cleanup();
  host.restore();
});

async function renderHeader() {
  return renderWithDoc(
    <OverlayProvider>
      <EditorSpaceProvider>
        <PageHeader />
        <BrowserPane />
      </EditorSpaceProvider>
    </OverlayProvider>,
    {
      setup(doc) {
        const page = doc.getUserPages()[0]!;
        useActivePageStore.getState().setActivePageId(page.id);
      },
    },
  );
}

async function openBrowserTab(
  user: Awaited<ReturnType<typeof renderHeader>>['user'],
) {
  await user.click(screen.getByRole('button', { name: 'New tab' }));
  await user.click(screen.getByRole('menuitem', { name: 'Browser' }));
}

describe('PageHeader', () => {
  it('opens a browser from the plus, and switches between it and the canvas', async () => {
    const { user } = await renderHeader();
    const page = 'Canvas';
    expect(screen.queryByRole('tablist')).toBeNull();
    await openBrowserTab(user);

    const tabs = within(screen.getByRole('tablist'));
    const selected = () =>
      tabs
        .getAllByRole('tab')
        .find((tab) => tab.getAttribute('aria-selected') === 'true')
        ?.textContent;
    expect(selected()).toBe('New tab');
    // They act on the canvas, which the browser covers.
    expect(screen.queryByRole('button', { name: /view options/ })).toBeNull();

    await user.click(tabs.getByRole('tab', { name: page }));
    expect(selected()).toBe(page);
    expect(screen.queryByRole('region', { name: 'Browser' })).toBeNull();
    expect(screen.getByRole('button', { name: /view options/ })).toBeTruthy();
    expect(host.pages[0]!.session.close).not.toHaveBeenCalled();
  });

  it('hides from its arrow, comes back from the one it leaves, and stays while a browser tab needs it', async () => {
    const { user } = await renderHeader();
    const hide = () => screen.queryByRole('button', { name: 'Hide header' });
    await openBrowserTab(user);
    expect(hide()).toBeNull();
    await user.click(screen.getByRole('button', { name: /^Close / }));

    await user.click(hide()!);
    expect(document.querySelector('[data-page-header]')).toBeNull();
    expect(useEditorChromeStore.getState().headerOpen).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Show header' }));
    expect(document.querySelector('[data-page-header]')).toBeTruthy();
    expect(hide()).toBeTruthy();
  });

  it('shows the arrow of a hidden header only as the pointer nears the canvas’s top edge', async () => {
    useEditorChromeStore.getState().update({ headerOpen: false });
    await renderHeader();
    const arrow = screen.getByRole('button', { name: 'Show header' });
    arrow.parentElement!.getBoundingClientRect = () =>
      new DOMRect(300, APP_SHELL_BAR_HEIGHT, 800, 20);
    const shown = () => arrow.classList.contains('opacity-100');
    const move = (clientX: number, below: number, buttons = 0) =>
      fireEvent.pointerMove(document.body, {
        clientX,
        clientY: APP_SHELL_BAR_HEIGHT + below,
        buttons,
      });
    expect(shown()).toBe(false);
    move(700, 300);
    expect(shown()).toBe(false);
    move(700, 20);
    expect(shown()).toBe(true);
    move(200, 20); // over the chat beside the canvas
    expect(shown()).toBe(false);
    // A drag brought up here is about the canvas.
    move(700, 20, 1);
    expect(shown()).toBe(false);
    move(700, 20);
    fireEvent.pointerLeave(document.documentElement);
    expect(shown()).toBe(false);
  });

  it('goes where the reader types, names the tab after the page and closes it', async () => {
    const { user } = await renderHeader();
    await openBrowserTab(user);
    const page = host.pages[0]!.session;
    await user.type(
      screen.getByRole('textbox', { name: 'Search or enter a URL' }),
      'localhost:5173{Enter}',
    );
    expect(page.navigate).toHaveBeenCalledWith('http://localhost:5173/');
    expect(
      await screen.findByRole('tab', { name: 'Page at localhost:5173' }),
    ).toBeTruthy();
    expect(
      screen.getByRole<HTMLInputElement>('textbox', { name: 'Address' }).value,
    ).toBe('http://localhost:5173/');

    await user.click(
      screen.getByRole('button', { name: 'Close Page at localhost:5173' }),
    );
    expect(page.close).toHaveBeenCalledOnce();
    expect(screen.queryByRole('tablist')).toBeNull();
  });

  it('answers a page’s shortcuts while the editor has the keyboard', async () => {
    const { user } = await renderHeader();
    await openBrowserTab(user);
    // A new tab's field takes the keyboard a frame after it opens.
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('textbox', { name: 'Search or enter a URL' }),
      ),
    );
    await user.keyboard('{Meta>}r{/Meta}');
    expect(host.pages[0]!.session.reload).toHaveBeenCalledOnce();
    await user.keyboard('{Meta>}l{/Meta}');
    expect(document.activeElement).toBe(
      screen.getByRole('textbox', { name: 'Address' }),
    );
    await user.keyboard('{Meta>}t{/Meta}');
    expect(host.pages).toHaveLength(2);
    await user.keyboard('{Meta>}w{/Meta}');
    expect(host.pages[1]!.session.close).toHaveBeenCalledOnce();
  });

  it('says why a page did not load, and tries it again', async () => {
    const { user } = await renderHeader();
    await openBrowserTab(user);
    act(() =>
      host.pages[0]!.publish({
        error: 'The server cannot be found.',
        errorUrl: 'https://example.invalid/',
      }),
    );
    expect(screen.getByRole('alert').textContent).toContain(
      'The server cannot be found.',
    );
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(host.pages[0]!.session.navigate).toHaveBeenCalledWith(
      'https://example.invalid/',
    );
  });

  it('offers no other tabs where the app cannot show a page', async () => {
    host.restore();
    await renderHeader();
    expect(screen.queryByRole('button', { name: 'New tab' })).toBeNull();
  });
});
