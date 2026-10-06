/**
 * The panel List as per-type Sections: counts, the `+` create entry points,
 * dot-path group sub-headings with their per-Set group menu, and search
 * forcing matching Sections open. Driven through the real effective-token
 * derivation over a seeded `WorkspaceDoc`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import type { WorkspaceDoc } from '@repo/workspace';
import { useActiveTokenSetStore } from '@/features/editor/core/stores/activeTokenSet';
import { buildTokenSections } from '@/features/tokens/panel/domain/tokenSections';
import { useEffectiveTokens } from '@/features/tokens/panel/hooks/useEffectiveTokens';
import { TokenSections } from '@/features/tokens/panel/list/TokenSections';
import type {
  TokenCreateRequest,
  TokenGroupActions,
  TokenPillActions,
} from '@/features/tokens/panel/list/types';
import { renderWithDoc } from '../../../_test-utils';
import { addTestSet } from '../../../_tokenTestUtils';

function seed(doc: WorkspaceDoc) {
  addTestSet(doc.tokenStore, {
    id: 'core',
    name: 'Core',
    tokens: {
      ink: {
        name: 'ink',
        type: 'color',
        value: { type: 'color', source: '#111318ff' },
      },
      'brand.primary': {
        name: 'brand.primary',
        type: 'color',
        value: { type: 'color', source: '#3b5bfdff' },
      },
      'space.md': {
        name: 'space.md',
        type: 'spacing',
        value: { type: 'spacing', source: '16' },
      },
    },
  });
  addTestSet(doc.tokenStore, {
    id: 'acme',
    name: 'Acme',
    tokens: {
      'brand.secondary': {
        name: 'brand.secondary',
        type: 'color',
        value: { type: 'color', source: '#8aa0ffff' },
      },
    },
  });
}

const pillActions: TokenPillActions = {
  apply: vi.fn(),
  applyTo: vi.fn(),
  unbind: vi.fn(),
  edit: vi.fn(),
  duplicate: vi.fn(),
  moveTo: vi.fn(),
  remove: vi.fn(),
  copyName: vi.fn(),
};

function Harness(props: {
  query?: string;
  onCreate: (request: TokenCreateRequest) => void;
  groupActions: TokenGroupActions;
}) {
  const sections = buildTokenSections(
    useEffectiveTokens(useActiveTokenSetStore((state) => state.filterSetId)),
    props.query ?? '',
  );
  return (
    <TokenSections
      sections={sections}
      searching={(props.query ?? '') !== ''}
      hasSelection={false}
      appliedPaths={new Set()}
      applyMenuFor={() => []}
      moveTargetsFor={() => []}
      pathsInSet={() => []}
      pillActions={pillActions}
      groupActions={props.groupActions}
      onCreate={props.onCreate}
    />
  );
}

function groupActions(): TokenGroupActions {
  return {
    rename: vi.fn(async () => true),
    duplicate: vi.fn(),
    remove: vi.fn(),
  };
}

afterEach(cleanup);

describe('TokenSections', () => {
  it('renders one Section per non-empty type, with its count, and hides empty types', async () => {
    await renderWithDoc(
      <Harness onCreate={vi.fn()} groupActions={groupActions()} />,
      {
        setup: seed,
      },
    );
    const color = screen.getByRole('button', { name: 'Color' });
    expect(color.textContent).toContain('3');
    expect(screen.getByRole('button', { name: 'Spacing' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Typography' })).toBeNull();
  });

  it('creates from a Section `+` with that type, and from the add-type row with none', async () => {
    const onCreate = vi.fn();
    const { user } = await renderWithDoc(
      <Harness onCreate={onCreate} groupActions={groupActions()} />,
      { setup: seed },
    );
    await user.click(screen.getByRole('button', { name: 'Add Spacing token' }));
    expect(onCreate).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'spacing', prefix: null }),
    );
    await user.click(screen.getByRole('button', { name: 'Add token type' }));
    expect(onCreate).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: null, prefix: null }),
    );
  });

  it('collapses a Section when its header is pressed', async () => {
    const { user } = await renderWithDoc(
      <Harness onCreate={vi.fn()} groupActions={groupActions()} />,
      { setup: seed },
    );
    const spacing = screen.getByRole('button', { name: 'Spacing' });
    await user.click(spacing);
    expect(spacing.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('button', { name: /^md/ })).toBeNull();
  });

  it('renders parent paths as sub-headings with a `+` that creates inside the group', async () => {
    const onCreate = vi.fn();
    const { user } = await renderWithDoc(
      <Harness onCreate={onCreate} groupActions={groupActions()} />,
      { setup: seed },
    );
    expect(screen.getByText('brand', { selector: 'span' })).toBeTruthy();
    const add = screen.getByRole('button', { name: 'Add token in brand' });
    // Quiet until the heading is hovered, but still a real, focusable button
    // that shows itself on keyboard focus (jsdom computes no Tailwind, so the
    // reveal can only be read off its classes).
    expect(add.className).toMatch(/group-hover:opacity-100/);
    expect(add.className).toMatch(/focus-visible:opacity-100/);
    add.focus();
    expect(document.activeElement).toBe(add);
    await user.click(add);
    expect(onCreate).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'color', prefix: 'brand' }),
    );
  });

  it('disables group edits when the group spans several Sets', async () => {
    const actions = groupActions();
    const { user } = await renderWithDoc(
      <Harness onCreate={vi.fn()} groupActions={actions} />,
      { setup: seed },
    );
    await user.pointer({
      keys: '[MouseRight]',
      target: screen.getByText('brand', { selector: 'span' }),
    });
    for (const name of ['Rename', 'Duplicate', 'Delete']) {
      const item = screen.getByRole('menuitem', { name });
      expect((item as HTMLButtonElement).disabled).toBe(true);
    }
  });

  it('offers group rename/duplicate/delete scoped to the one Set holding it', async () => {
    const actions = groupActions();
    const { user } = await renderWithDoc(
      <Harness onCreate={vi.fn()} groupActions={actions} />,
      {
        setup: (doc) => {
          addTestSet(doc.tokenStore, {
            id: 'core',
            name: 'Core',
            tokens: {
              'brand.primary': {
                name: 'brand.primary',
                type: 'color',
                value: { type: 'color', source: '#3b5bfdff' },
              },
            },
          });
        },
      },
    );
    await user.pointer({
      keys: '[MouseRight]',
      target: screen.getByText('brand', { selector: 'span' }),
    });
    await user.click(screen.getByRole('menuitem', { name: 'Delete' }));
    expect(actions.remove).toHaveBeenCalledWith('core', 'brand');
  });

  it('renames a single-Set group inline through the group actions', async () => {
    const actions = groupActions();
    const { user } = await renderWithDoc(
      <Harness onCreate={vi.fn()} groupActions={actions} />,
      {
        setup: (doc) => {
          addTestSet(doc.tokenStore, {
            id: 'core',
            name: 'Core',
            tokens: {
              'brand.primary': {
                name: 'brand.primary',
                type: 'color',
                value: { type: 'color', source: '#3b5bfdff' },
              },
            },
          });
        },
      },
    );
    await user.pointer({
      keys: '[MouseRight]',
      target: screen.getByText('brand', { selector: 'span' }),
    });
    await user.click(screen.getByRole('menuitem', { name: 'Rename' }));
    const input = screen.getByDisplayValue('brand');
    await user.clear(input);
    await user.type(input, 'accent{Enter}');
    expect(actions.rename).toHaveBeenCalledWith('core', 'brand', 'accent');
  });

  it('forces every Section with matches open while searching', async () => {
    await renderWithDoc(
      <Harness query='md' onCreate={vi.fn()} groupActions={groupActions()} />,
      { setup: seed },
    );
    const spacing = screen.getByRole('button', { name: 'Spacing' });
    expect(spacing.getAttribute('aria-expanded')).toBe('true');
    expect(screen.queryByRole('button', { name: 'Color' })).toBeNull();
    expect(screen.getByRole('button', { name: /^md/ })).toBeTruthy();
  });

  it('leaves the collapse state alone when a header is pressed during a search', async () => {
    const actions = groupActions();
    const { user, rerender } = await renderWithDoc(
      <Harness onCreate={vi.fn()} groupActions={actions} />,
      { setup: seed },
    );
    await user.click(screen.getByRole('button', { name: 'Spacing' }));
    expect(
      screen
        .getByRole('button', { name: 'Spacing' })
        .getAttribute('aria-expanded'),
    ).toBe('false');

    rerender(<Harness query='md' onCreate={vi.fn()} groupActions={actions} />);
    const searched = screen.getByRole('button', { name: 'Spacing' });
    expect(searched.getAttribute('aria-expanded')).toBe('true');
    await user.click(searched);

    rerender(<Harness onCreate={vi.fn()} groupActions={actions} />);
    expect(
      screen
        .getByRole('button', { name: 'Spacing' })
        .getAttribute('aria-expanded'),
    ).toBe('false');
  });
});
