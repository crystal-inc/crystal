import {
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceCard, WorkspaceGrid } from '@/features/workspace-dashboard';
import { workspace } from '../testUtils/collectionPageTestUtils';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('WorkspaceCard', () => {
  it('composes an accessible editor link and optional card action slot', async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn();
    render(
      <WorkspaceGrid aria-label='Test workspaces'>
        <WorkspaceCard
          workspace={workspace('linked-workspace', 'Linked workspace')}
          onNavigate={onNavigate}
        >
          <button type='button'>Card actions</button>
        </WorkspaceCard>
      </WorkspaceGrid>,
    );

    const link = screen.getByRole('link', {
      name: 'Open Linked workspace, Draft',
    });
    expect(link.getAttribute('href')).toBe('/editor/linked-workspace');
    expect(screen.getByRole('button', { name: 'Card actions' })).toBeTruthy();
    await user.click(link);
    expect(onNavigate).toHaveBeenCalledWith('linked-workspace');
    onNavigate.mockClear();
    link.addEventListener('click', (event) => event.preventDefault(), {
      once: true,
    });
    fireEvent.click(link, { metaKey: true });
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('falls back to the generated preview when a persisted thumbnail cannot load', () => {
    const view = render(
      <WorkspaceGrid aria-label='Test workspaces'>
        <WorkspaceCard
          workspace={workspace('thumbnail-workspace', 'Lost thumbnail', {
            thumbnail: 'thumbnail:missing',
          })}
          onNavigate={vi.fn()}
        />
      </WorkspaceGrid>,
    );
    const image = view.container.querySelector('img');
    if (!image) throw new Error('WorkspaceCard did not use the thumbnail');
    const preview = image.parentElement;
    if (!preview) throw new Error('WorkspaceCard did not render its preview');

    expect(image.getAttribute('loading')).toBe('lazy');
    expect(image.getAttribute('decoding')).toBe('async');
    expect(preview.classList.contains('transition-all')).toBe(false);
    expect(
      preview.classList.contains(
        'transition-[transform,box-shadow,--tw-ring-color]',
      ),
    ).toBe(true);
    expect(preview.classList.contains('motion-reduce:transition-none')).toBe(
      true,
    );
    expect(
      preview.classList.contains('motion-reduce:group-hover:translate-y-0'),
    ).toBe(true);

    fireEvent.error(image);

    expect(view.container.querySelector('img')).toBeNull();
    expect(screen.getByText('L')).toBeTruthy();
  });
});
