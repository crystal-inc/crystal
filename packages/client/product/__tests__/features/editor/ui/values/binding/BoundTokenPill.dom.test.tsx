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

  it('overlays the detach control instead of reserving width for it', async () => {
    await renderWithDoc(pill('space.lg'), { setup: seed });
    const detach = screen.getByRole('button', { name: 'Detach token from Width' });
    const overlay = detach.parentElement!;
    // Out of flow at the trailing edge, so the leaf never truncates for it and
    // hovering moves nothing; opacity (not visibility) keeps it focusable.
    expect(overlay.className).toContain('absolute');
    expect(overlay.className).toContain('right-0');
    expect(overlay.className).toContain('opacity-0');
    expect(overlay.className).toContain('group-hover/pill:opacity-100');
    expect(overlay.className).toContain('group-has-[:focus-visible]/pill:opacity-100');
    expect(detach.className).not.toContain('invisible');
    expect(detach.tabIndex).toBe(0);
  });

  it('keeps the hidden ✕ out of the pointer path of a short pill', async () => {
    await renderWithDoc(pill('space.lg'), { setup: seed });
    const open = screen.getByRole('button', { name: 'Change token for Width' });
    const detach = screen.getByRole('button', { name: 'Detach token from Width' });
    // jsdom has no layout, so the contract is the classes: the ✕ and its fade
    // take the pointer only while the pill is hovered or focused…
    expect(detach.parentElement!.className).toContain('pointer-events-none');
    expect(detach.className).toContain('pointer-events-none');
    expect(detach.className).toContain('group-hover/pill:pointer-events-auto');
    expect(detach.className).toContain('group-focus-within/pill:pointer-events-auto');
    expect(detach.className).not.toMatch(/(^|\s)pointer-events-auto/);
    // …and a short leaf still leaves most of the pill as the open target: a
    // static minimum width the open button fills.
    expect(open.parentElement!.className).toContain('min-w-12');
    expect(open.parentElement!.className).not.toContain('min-w-0');
    expect(open.className).toContain('flex-1');
  });

  it('shows the glyph by default and omits it on request', async () => {
    await renderWithDoc(
      <>
        {pill('space.lg')}
        <BoundTokenPill
          path='space.lg'
          openLabel='Change token for Height'
          detachLabel='Detach token from Height'
          showGlyph={false}
          onOpen={vi.fn()}
          onDetach={vi.fn()}
        />
      </>,
      { setup: seed },
    );
    expect(screen.getByRole('button', { name: 'Change token for Width' }).querySelector('svg')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Change token for Height' }).querySelector('svg')).toBeNull();
  });

  it('takes its background from the surface it sits on and honours a width cap', async () => {
    await renderWithDoc(
      <>
        {pill('space.lg')}
        <BoundTokenPill
          path='space.lg'
          openLabel='Token binding: Text style'
          detachLabel='Detach Text style'
          surface='panel'
          maxWidth={120}
          onOpen={vi.fn()}
          onDetach={vi.fn()}
        />
      </>,
      { setup: seed },
    );
    const field = screen.getByRole('button', { name: 'Change token for Width' }).parentElement!;
    const panel = screen.getByRole('button', { name: 'Token binding: Text style' }).parentElement!;
    expect(field.className).toContain('bg-[color-mix(in_srgb,var(--foreground)_8%,transparent)]');
    expect(panel.className).toContain('bg-[var(--panel-input-bg)]');
    expect(panel.className).not.toContain('color-mix');
    expect(panel.style.maxWidth).toBe('min(100%, 120px)');
    expect(field.style.maxWidth).toBe('100%');
  });
});
