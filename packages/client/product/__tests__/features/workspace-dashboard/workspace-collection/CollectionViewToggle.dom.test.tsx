import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CollectionViewToggle,
  WorkspaceCard,
  WorkspaceGrid,
} from '@/features/workspace-dashboard';
import { DashboardRow } from '@/features/workspace-dashboard/dashboard/components/DashboardRow';
import { useCollectionViewModeStore } from '@/features/workspace-dashboard/workspace-collection/view-mode/collectionViewModeStore';
import { workspace } from './_collectionPageTestUtils';

vi.mock(
  '@/features/workspace-dashboard/workspace-collection/workspace-card/useWorkspacePreviewVisibility',
  () => ({
    useWorkspacePreviewVisibility: () => ({
      preview: undefined,
      targetRef: { current: null },
    }),
  }),
);

beforeEach(() => {
  useCollectionViewModeStore.setState({ mode: 'grid' });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const files = [
  workspace('alpha', 'Alpha landing'),
  workspace('beta', 'Beta onboarding', {
    location: { kind: 'draft' } as never,
  }),
];

describe('CollectionViewToggle', () => {
  it('switches both file collections between cards and rows with working file links and actions', async () => {
    const user = userEvent.setup();
    const onGridNavigate = vi.fn();
    const onDashboardNavigate = vi.fn();
    const onCardAction = vi.fn();
    render(
      <>
        <CollectionViewToggle />
        <WorkspaceGrid aria-label='Grid files'>
          <WorkspaceCard workspace={files[0]!} onNavigate={onGridNavigate}>
            <button type='button' onClick={onCardAction}>
              Card actions
            </button>
          </WorkspaceCard>
          <WorkspaceCard workspace={files[1]!} onNavigate={onGridNavigate} />
        </WorkspaceGrid>
        <DashboardRow aria-label='Dashboard files'>
          {files.map((file) => (
            <WorkspaceCard
              key={file.id}
              workspace={file}
              onNavigate={onDashboardNavigate}
            />
          ))}
        </DashboardRow>
      </>,
    );

    const grid = screen.getByRole('button', { name: 'Grid view' });
    const list = screen.getByRole('button', { name: 'List view' });
    const collections = [
      { label: 'Grid files', onNavigate: onGridNavigate },
      { label: 'Dashboard files', onNavigate: onDashboardNavigate },
    ];
    expect(grid.getAttribute('aria-pressed')).toBe('true');
    expect(list.getAttribute('aria-pressed')).toBe('false');
    for (const { label } of collections) {
      expect(screen.getByRole('list', { name: label }).className).toContain(
        'grid',
      );
    }

    const gridFiles = within(screen.getByRole('list', { name: 'Grid files' }));
    const gridLink = gridFiles.getByRole('link', {
      name: 'Open Alpha landing, Project file',
    });
    expect(gridLink.getAttribute('href')).toBe('/editor/alpha');
    await user.click(gridFiles.getByRole('button', { name: 'Card actions' }));
    expect(onCardAction).toHaveBeenCalledOnce();
    expect(onGridNavigate).not.toHaveBeenCalled();
    await user.click(gridLink);
    expect(onGridNavigate).toHaveBeenCalledExactlyOnceWith('alpha');
    onGridNavigate.mockClear();
    // Observe React's decision before canceling jsdom's document navigation.
    const defaultPrevented = vi.fn();
    document.addEventListener(
      'click',
      (event) => {
        defaultPrevented(event.defaultPrevented);
        event.preventDefault();
      },
      { once: true },
    );
    fireEvent.click(gridLink, { metaKey: true });
    expect(defaultPrevented).toHaveBeenCalledExactlyOnceWith(false);
    expect(onGridNavigate).not.toHaveBeenCalled();
    expect(onDashboardNavigate).not.toHaveBeenCalled();

    await user.click(list);

    expect(list.getAttribute('aria-pressed')).toBe('true');
    expect(grid.getAttribute('aria-pressed')).toBe('false');
    expect(useCollectionViewModeStore.getState().mode).toBe('list');
    for (const { label, onNavigate } of collections) {
      const collection = screen.getByRole('list', { name: label });
      expect(collection.className).toContain('flex-col');
      const rows = within(collection).getAllByRole('listitem');
      expect(rows).toHaveLength(2);
      expect(within(rows[0]!).getByText('Alpha landing')).toBeTruthy();
      expect(within(rows[1]!).getByText('Beta onboarding')).toBeTruthy();
      const link = within(collection).getByRole('link', {
        name: 'Open Alpha landing, Project file',
      });
      expect(link.getAttribute('href')).toBe('/editor/alpha');
      await user.click(link);
      expect(onNavigate).toHaveBeenCalledExactlyOnceWith('alpha');
    }

    await user.click(grid);
    expect(useCollectionViewModeStore.getState().mode).toBe('grid');
    for (const { label } of collections) {
      expect(screen.getByRole('list', { name: label }).className).toContain(
        'grid',
      );
    }
    expect(onGridNavigate).toHaveBeenCalledExactlyOnceWith('alpha');
    expect(onDashboardNavigate).toHaveBeenCalledExactlyOnceWith('alpha');
  });
});
