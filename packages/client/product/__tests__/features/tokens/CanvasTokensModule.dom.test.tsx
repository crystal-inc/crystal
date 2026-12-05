import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceDoc } from '@repo/workspace';

import { CanvasTokensModule } from '@/features/tokens/canvas/components/CanvasTokensModule';
import { useActiveTokenSetStore } from '@/features/editor/core/stores/activeTokenSet';
import { useTokensPanelViewStore } from '@/features/editor/core/stores/tokensPanelView';
import { renderWithDoc } from '../../_test-utils';
import { addTestSet, setTestToken } from '../../_tokenTestUtils';

/**
 * Three Sets, one per status, with `On` first in cascade order — so the active
 * Set nobody has chosen is `On`, and these cases read the module in its
 * arrived-on state.
 *
 * The module exists to APPLY, so what it may show is what a property picker may
 * take. A `reference-only` Set lends its Tokens to other Tokens' references and
 * to nothing else, and a disabled one lends them to nothing at all.
 */
function seedThreeStatuses(doc: WorkspaceDoc): void {
  addTestSet(doc.tokenStore, { id: 'on', name: 'On', tokens: {} });
  addTestSet(doc.tokenStore, { id: 'ref', name: 'Ref', tokens: {} });
  addTestSet(doc.tokenStore, { id: 'off', name: 'Off', tokens: {} });

  setTestToken(doc.tokenStore, 'on', 'brand.primary', {
    name: 'brand.primary',
    type: 'color',
    value: { type: 'color', source: '#ff0000ff' },
  });
  setTestToken(doc.tokenStore, 'ref', 'internal.scale', {
    name: 'internal.scale',
    type: 'number',
    value: { type: 'number', source: '4' },
  });
  setTestToken(doc.tokenStore, 'off', 'legacy.gap', {
    name: 'legacy.gap',
    type: 'spacing',
    value: { type: 'spacing', source: '8' },
  });

  doc.tokenStore.setTokenSetStatus('on', 'enabled');
  doc.tokenStore.setTokenSetStatus('ref', 'reference-only');
  doc.tokenStore.setTokenSetStatus('off', 'disabled');
}

function seedTwoGroups(workspace: WorkspaceDoc): void {
  workspace.tokenStore.addTokenTheme({
    id: 'light',
    name: 'Light',
    groupId: 'appearance',
    sets: [],
  });
  workspace.tokenStore.addTokenTheme({
    id: 'dark',
    name: 'Dark',
    groupId: 'appearance',
    sets: [],
  });
  workspace.tokenStore.addTokenThemeGroup({
    id: 'appearance',
    name: 'Appearance',
    themeIds: ['light', 'dark'],
  });

  workspace.tokenStore.addTokenTheme({
    id: 'cozy',
    name: 'Cozy',
    groupId: 'density',
    sets: [],
  });
  workspace.tokenStore.addTokenTheme({
    id: 'compact',
    name: 'Compact',
    groupId: 'density',
    sets: [],
  });
  workspace.tokenStore.addTokenThemeGroup({
    id: 'density',
    name: 'Density',
    themeIds: ['cozy', 'compact'],
  });
}

function renderModule({
  seed = seedThreeStatuses,
  openPanel = () => {},
  dismiss = () => {},
}: {
  seed?: (doc: WorkspaceDoc) => void;
  openPanel?: () => void;
  dismiss?: () => void;
} = {}) {
  return renderWithDoc(
    <CanvasTokensModule
      maxHeight={280}
      minHeight={160}
      onOpenPanel={openPanel}
      onDismiss={dismiss}
    />,
    { setup: seed },
  );
}

const settingsButton = () =>
  screen.getByRole('button', { name: 'Themes and Token Sets' });
const themeControl = () =>
  screen.getByRole('combobox', { name: 'Active themes' });
const activeThemeControl = () =>
  screen.findByRole('combobox', { name: 'Active themes' });

describe('Canvas Tokens module', () => {
  afterEach(() => {
    cleanup();
    useActiveTokenSetStore.setState({ pickedSetId: null });
    useTokensPanelViewStore.setState(useTokensPanelViewStore.getInitialState());
  });

  it('offers only applicable existing tokens and separates the three header actions', async () => {
    const openPanel = vi.fn();
    const dismiss = vi.fn();
    const { user } = await renderModule({ openPanel, dismiss });
    expect(screen.getByRole('button', { name: /primary/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /scale/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /gap/ })).toBeNull();
    expect(screen.getByRole('button', { name: /^Color/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Opacity/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Typography/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Add / })).toBeNull();

    const header = screen.getByRole('heading', { level: 2, name: 'Tokens' })
      .parentElement as HTMLElement;
    expect(
      [...header.querySelectorAll('button')].map((button) =>
        button.getAttribute('aria-label'),
      ),
    ).toEqual([
      'Open the Tokens panel',
      'Themes and Token Sets',
      'Hide Tokens from the canvas',
    ]);
    await user.click(
      screen.getByRole('button', { name: 'Open the Tokens panel' }),
    );
    expect(openPanel).toHaveBeenCalledOnce();
    expect(dismiss).not.toHaveBeenCalled();
    await user.click(
      screen.getByRole('button', { name: 'Hide Tokens from the canvas' }),
    );
    expect(dismiss).toHaveBeenCalledOnce();
    expect(openPanel).toHaveBeenCalledOnce();
  });

  it('offers the real theme creation entry when the document is empty', async () => {
    const openPanel = vi.fn();
    const { user } = await renderModule({ seed: () => {}, openPanel });
    expect(screen.getByText('No Token Sets yet')).toBeTruthy();
    await user.click(settingsButton());
    expect((await activeThemeControl()).textContent).toBe('No active Themes');
    expect(screen.queryByRole('button', { name: 'Edit themes' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Add theme' }));
    expect(openPanel).toHaveBeenCalledOnce();
    expect(useTokensPanelViewStore.getState()).toMatchObject({
      managementOpen: true,
      themesRequested: true,
    });
    await waitFor(() =>
      expect(
        screen.queryByRole('region', { name: 'Themes and Token Sets' }),
      ).toBeNull(),
    );
  });

  it('edits independent active themes in the real canvas card and hands off to management', async () => {
    const openPanel = vi.fn();
    const { doc, user } = await renderModule({
      seed: (doc) => {
        seedThreeStatuses(doc);
        seedTwoGroups(doc);
      },
      openPanel,
    });
    const themeState = () => doc.tokenStore.getActiveTokenThemes();
    const pick = async (label: string) => {
      await user.click(await screen.findByRole('option', { name: label }));
    };

    expect(
      screen.queryByRole('combobox', { name: 'Active themes' }),
    ).toBeNull();
    await user.click(settingsButton());
    expect((await activeThemeControl()).textContent).toBe('No active Themes');
    expect(screen.getAllByRole('combobox')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Token sets' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Edit themes' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add theme' })).toBeNull();
    await user.click(themeControl());

    expect(screen.getByText('Appearance')).toBeTruthy();
    expect(screen.getByText('Density')).toBeTruthy();
    for (const name of ['Light', 'Dark', 'Cozy', 'Compact']) {
      expect(screen.getByRole('option', { name })).toBeTruthy();
    }
    await pick('Dark');
    await waitFor(() => {
      expect(themeState().get('appearance')).toBe('dark');
      expect(themeControl().textContent).toBe('Dark');
    });
    await pick('Compact');
    await waitFor(() => {
      expect(themeState().get('density')).toBe('compact');
      expect(themeControl().textContent).toBe('2 active Themes');
    });
    expect(themeState().get('appearance')).toBe('dark');
    await pick('Light');
    await waitFor(() => expect(themeState().get('appearance')).toBe('light'));
    expect(themeState().get('density')).toBe('compact');

    await pick('Compact');
    await waitFor(() => {
      expect(themeState().has('density')).toBe(false);
      expect(themeControl().textContent).toBe('Light');
    });
    await pick('Light');
    await waitFor(() => {
      expect(themeState().has('appearance')).toBe(false);
      expect(themeControl().textContent).toBe('No active Themes');
    });
    await user.click(themeControl());
    expect(screen.queryByRole('option', { name: 'Light' })).toBeNull();
    expect(themeControl()).toBeTruthy();
    await user.click(document.body);
    await waitFor(() =>
      expect(
        screen.queryByRole('combobox', { name: 'Active themes' }),
      ).toBeNull(),
    );

    await user.click(settingsButton());
    await user.click(
      await screen.findByRole('button', { name: 'Edit themes' }),
    );
    expect(openPanel).toHaveBeenCalledOnce();
    expect(useTokensPanelViewStore.getState()).toMatchObject({
      managementOpen: true,
      themesRequested: true,
    });
    await waitFor(() =>
      expect(
        screen.queryByRole('region', { name: 'Themes and Token Sets' }),
      ).toBeNull(),
    );
  });
});
