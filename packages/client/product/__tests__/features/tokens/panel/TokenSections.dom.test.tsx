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
  it('groups the visible types, routes create actions, and preserves collapse state during search', async () => {
    const onCreate = vi.fn();
    const actions = groupActions();
    const { user, rerender } = await renderWithDoc(
      <Harness onCreate={onCreate} groupActions={actions} />,
      { setup: seed },
    );
    const color = screen.getByRole('button', { name: 'Color' });
    expect(color.textContent).toContain('3');
    const spacing = screen.getByRole('button', { name: 'Spacing' });
    expect(screen.queryByRole('button', { name: 'Typography' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Add Spacing token' }));
    expect(onCreate).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'spacing', prefix: null }),
    );
    await user.click(screen.getByRole('button', { name: 'Add token type' }));
    expect(onCreate).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: null, prefix: null }),
    );

    expect(screen.getByText('brand', { selector: 'span' })).toBeTruthy();
    const add = screen.getByRole('button', { name: 'Add token in brand' });
    expect(add.className).toMatch(/group-hover:opacity-100/);
    expect(add.className).toMatch(/focus-visible:opacity-100/);
    add.focus();
    expect(document.activeElement).toBe(add);
    await user.keyboard('{Enter}');
    expect(onCreate).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'color', prefix: 'brand' }),
    );

    await user.click(spacing);
    expect(spacing.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('button', { name: /^md/ })).toBeNull();

    rerender(<Harness query='md' onCreate={onCreate} groupActions={actions} />);
    const searched = screen.getByRole('button', { name: 'Spacing' });
    expect(searched.getAttribute('aria-expanded')).toBe('true');
    expect(screen.queryByRole('button', { name: 'Color' })).toBeNull();
    expect(screen.getByRole('button', { name: /^md/ })).toBeTruthy();
    await user.click(searched);

    rerender(<Harness onCreate={onCreate} groupActions={actions} />);
    expect(
      screen
        .getByRole('button', { name: 'Spacing' })
        .getAttribute('aria-expanded'),
    ).toBe('false');
    expect(screen.queryByRole('button', { name: /^md/ })).toBeNull();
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

  it('scopes both inline rename and deletion to the Set holding the group', async () => {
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
    const open = () =>
      user.pointer({
        keys: '[MouseRight]',
        target: screen.getByText('brand', { selector: 'span' }),
      });
    await open();
    await user.click(screen.getByRole('menuitem', { name: 'Delete' }));
    expect(actions.remove).toHaveBeenCalledWith('core', 'brand');

    await open();
    await user.click(screen.getByRole('menuitem', { name: 'Rename' }));
    const input = screen.getByDisplayValue('brand');
    await user.clear(input);
    await user.type(input, 'accent{Enter}');
    expect(actions.rename).toHaveBeenCalledWith('core', 'brand', 'accent');
  });
});
