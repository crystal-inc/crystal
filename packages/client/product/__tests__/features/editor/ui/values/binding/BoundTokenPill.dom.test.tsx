import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import type { WorkspaceDoc } from '@repo/workspace';
import { BoundTokenPill } from '@/features/editor/ui/values/binding/BoundTokenPill';
import { renderWithDoc } from '../../../../../_test-utils';
import { addTestSet } from '../../../../../_tokenTestUtils';

afterEach(cleanup);

const seed = (doc: WorkspaceDoc) =>
  addTestSet(doc.tokenStore, {
    id: 'core',
    name: 'Core',
    tokens: {
      'space.lg': { name: 'space.lg', type: 'spacing', value: { type: 'spacing', source: '24' } },
    },
  });

/** jsdom returns a plain rect from getBoundingClientRect, not a DOMRect instance. */
const anchorRect = expect.objectContaining({
  x: expect.any(Number),
  y: expect.any(Number),
  width: expect.any(Number),
  height: expect.any(Number),
});

function pill(path: string, handlers = { onOpen: vi.fn(), onDetach: vi.fn() }) {
  return (
    <BoundTokenPill
      path={path}
      openLabel='Change token for Width'
      detachLabel='Detach token from Width'
      onOpen={handlers.onOpen}
      onDetach={handlers.onDetach}
    />
  );
}

describe('<BoundTokenPill>', () => {
  it('shows the leaf name with the full path as its title, and opens / detaches', async () => {
    const handlers = { onOpen: vi.fn(), onDetach: vi.fn() };
    const { user } = await renderWithDoc(pill('space.lg', handlers), { setup: seed });

    const open = screen.getByRole('button', { name: 'Change token for Width' });
    expect(open.textContent).toBe('lg');
    expect(open.getAttribute('title')).toBe('space.lg');
    expect(open.parentElement!.classList.contains('text-foreground')).toBe(true);
    expect(open.parentElement!.classList.contains('text-danger')).toBe(false);

    await user.click(open);
    expect(handlers.onOpen).toHaveBeenCalledWith(anchorRect);
    await user.click(screen.getByRole('button', { name: 'Detach token from Width' }));
    expect(handlers.onDetach).toHaveBeenCalledOnce();
  });

  it('marks a binding whose Token is gone as unresolved', async () => {
    await renderWithDoc(pill('space.gone'), { setup: seed });
    const open = screen.getByRole('button', { name: 'Change token for Width' });
    expect(open.getAttribute('title')).toBe('space.gone — unresolved');
    expect(open.textContent).toBe('gone?');
    const surface = open.parentElement!;
    expect(surface.classList.contains('text-danger')).toBe(true);
    expect(surface.classList.contains('text-foreground')).toBe(false);
  });

  it('reserves the detach slot so hovering moves nothing', async () => {
    await renderWithDoc(pill('space.lg'), { setup: seed });
    const detach = screen.getByRole('button', { name: 'Detach token from Width' });
    expect(detach.className).toContain('invisible');
    expect(detach.className).toContain('w-4');
  });
});
