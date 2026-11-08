import { cleanup, render, screen, within } from '@testing-library/react';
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

function Collection({
  onNavigate,
  Container,
}: {
  onNavigate: (id: string) => void;
  Container: typeof WorkspaceGrid | typeof DashboardRow;
}) {
  return (
    <>
      <CollectionViewToggle />
      <Container aria-label='Test files'>
        {files.map((file) => (
          <WorkspaceCard
            key={file.id}
            workspace={file}
            onNavigate={onNavigate}
          />
        ))}
      </Container>
    </>
  );
}

describe('CollectionViewToggle', () => {
  it.each([
    ['WorkspaceGrid', WorkspaceGrid],
    ['DashboardRow', DashboardRow],
  ] as const)(
    'switches %s from cards to rows that still open the file',
    async (_name, Container) => {
      const user = userEvent.setup();
      const onNavigate = vi.fn();
      render(<Collection onNavigate={onNavigate} Container={Container} />);

      const grid = screen.getByRole('button', { name: 'Grid view' });
      const list = screen.getByRole('button', { name: 'List view' });
      expect(grid.getAttribute('aria-pressed')).toBe('true');
      expect(list.getAttribute('aria-pressed')).toBe('false');
      expect(
        screen.getByRole('list', { name: 'Test files' }).className,
      ).toContain('grid');

      await user.click(list);

      expect(list.getAttribute('aria-pressed')).toBe('true');
      expect(grid.getAttribute('aria-pressed')).toBe('false');
      expect(useCollectionViewModeStore.getState().mode).toBe('list');
      const collection = screen.getByRole('list', { name: 'Test files' });
      expect(collection.className).toContain('flex-col');
      const rows = within(collection).getAllByRole('listitem');
      expect(rows).toHaveLength(2);
      expect(within(rows[0]!).getByText('Alpha landing')).toBeTruthy();
      expect(within(rows[1]!).getByText('Beta onboarding')).toBeTruthy();

      const link = screen.getByRole('link', {
        name: 'Open Alpha landing, Project file',
      });
      expect(link.getAttribute('href')).toBe('/editor/alpha');
      await user.click(link);
      expect(onNavigate).toHaveBeenCalledWith('alpha');

      await user.click(grid);
      expect(useCollectionViewModeStore.getState().mode).toBe('grid');
      expect(
        screen.getByRole('list', { name: 'Test files' }).className,
      ).toContain('grid');
    },
  );
});
