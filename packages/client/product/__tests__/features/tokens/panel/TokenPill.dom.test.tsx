import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, within } from '@testing-library/react';
import type { WorkspaceDoc } from '@repo/workspace';
import type { ApplyMenuNode } from '@/features/tokens/shared/components/buildApplyMenu';
import { useEffectiveTokens } from '@/features/tokens/panel/hooks/useEffectiveTokens';
import { TokenListMenus } from '@/features/tokens/panel/list/TokenListMenus';
import { TokenPill } from '@/features/tokens/panel/list/TokenPill';
import type { TokenPillActions } from '@/features/tokens/panel/list/types';
import { useActiveTokenSetStore } from '@/features/editor/core/stores/activeTokenSet';
import { renderWithDoc } from '../../../_test-utils';
import { addTestSet } from '../../../_tokenTestUtils';

function spyActions() {
  return {
    apply: vi.fn(),
    applyTo: vi.fn(),
    unbind: vi.fn(),
    edit: vi.fn(),
    duplicate: vi.fn(),
    moveTo: vi.fn(),
    remove: vi.fn(),
    copyName: vi.fn(),
  } satisfies TokenPillActions;
}

function seed(doc: WorkspaceDoc) {
  addTestSet(doc.tokenStore, {
    id: 'core',
    name: 'Core',
    tokens: {
      'space.md': {
        name: 'space.md',
        type: 'spacing',
        value: { type: 'spacing', source: '16' },
      },
      'radius.pill': {
        name: 'radius.pill',
        type: 'borderRadius',
        value: { type: 'borderRadius', source: '999' },
      },
      'type.heading': {
        name: 'type.heading',
        type: 'typography',
        value: {
          type: 'typography',
          parts: {
            fontFamily: 'Inter',
            fontSize: '32',
            fontWeight: '600',
            lineHeight: '40',
            letterSpacing: '0',
          },
        },
      },
      'color.glass': {
        name: 'color.glass',
        type: 'color',
        value: { type: 'color', source: '#aabbcc80' },
      },
      'color.overlay': {
        name: 'color.overlay',
        type: 'color',
        value: { type: 'color', source: '{color.glass}' },
      },
      'text.link': {
        name: 'text.link',
        type: 'color',
        value: { type: 'color', source: '{missing.path}' },
      },
    },
  });
}

function PillHarness(props: {
  path: string;
  actions: TokenPillActions;
  applied?: boolean;
  hasSelection?: boolean;
  applyMenu?: readonly ApplyMenuNode[];
}) {
  const entry = useEffectiveTokens(
    useActiveTokenSetStore((state) => state.filterSetId),
  ).find((candidate) => candidate.token.path === props.path);
  if (entry === undefined) return <p>missing</p>;
  return (
    <TokenListMenus
      value={{
        applyMenuFor: () => props.applyMenu ?? [],
        moveTargetsFor: () => [{ id: 'acme', name: 'Acme' }],
      }}
    >
      <TokenPill
        entry={entry}
        applied={props.applied ?? false}
        actions={{
          ...props.actions,
          hasSelection: () => props.hasSelection ?? false,
        }}
      />
    </TokenListMenus>
  );
}

/** jsdom returns a plain rect from getBoundingClientRect, not a DOMRect instance. */
const anchorRect = expect.objectContaining({
  x: expect.any(Number),
  y: expect.any(Number),
  width: expect.any(Number),
  height: expect.any(Number),
});

/** The text a pill's aria-describedby points at, or null when it has none. */
function description(element: HTMLElement): string | null {
  const id = element.getAttribute('aria-describedby');
  return id === null
    ? null
    : (document.getElementById(id)?.textContent ?? null);
}

function pill(leaf: string): HTMLElement {
  return screen.getByRole('button', { name: new RegExp(`^${leaf}`) });
}

afterEach(() => {
  cleanup();
  useActiveTokenSetStore.setState(useActiveTokenSetStore.getInitialState());
});

describe('TokenPill', () => {
  it('keeps pill names accessible and describes their resolved values', async () => {
    const { user } = await renderWithDoc(
      <>
        <PillHarness path='space.md' actions={spyActions()} />
        <PillHarness path='type.heading' actions={spyActions()} />
        <PillHarness path='radius.pill' actions={spyActions()} />
      </>,
      { setup: seed },
    );
    const heading = pill('heading');
    expect(within(heading).getByText('Aa').getAttribute('aria-hidden')).toBe(
      'true',
    );
    expect(heading.textContent).toContain('32 / 600');
    const radius = pill('pill');
    expect(radius.parentElement?.style.borderRadius).toBe('');
    expect(
      radius.querySelector<HTMLElement>('.border-current')?.style.borderRadius,
    ).toBe('6px');

    const button = pill('md');
    expect(button.textContent).toContain('16');
    expect(description(button)).toBeNull();
    await user.hover(button);
    const tooltip = await screen.findByRole('tooltip', { hidden: true });
    expect(button.getAttribute('aria-description')).toBe(tooltip.textContent);
    expect(tooltip.textContent?.split('\n')[0]).toBe('space.md');
    expect(tooltip.textContent).toContain('Set: Core');
  });

  it('keeps alpha in the resolved color of an alias and its tooltip', async () => {
    await renderWithDoc(
      <PillHarness path='color.overlay' actions={spyActions()} />,
      { setup: seed },
    );
    const button = pill('overlay');
    expect(button.textContent).toContain('#AABBCC80');
    expect(button.getAttribute('aria-description')).toContain(
      'Resolved: #aabbcc80',
    );
  });

  it('marks an unresolved token with ? and says why', async () => {
    const { user } = await renderWithDoc(
      <PillHarness path='text.link' actions={spyActions()} />,
      { setup: seed },
    );
    const button = pill('link');
    expect(button.textContent).toContain('?');
    // The mark is visual; the name stays the leaf and the state is described.
    expect(screen.getByRole('button', { name: 'link' })).toBe(button);
    expect(description(button)).toBe('Unresolved');
    await user.hover(button);
    expect(
      (await screen.findByRole('tooltip', { hidden: true })).textContent,
    ).toContain('Resolved: unresolved');
  });

  it.each([false, true])(
    'edits on the first click without applying (selection %s)',
    async (hasSelection) => {
      const actions = spyActions();
      const { user } = await renderWithDoc(
        <PillHarness
          path='space.md'
          actions={actions}
          hasSelection={hasSelection}
        />,
        { setup: seed },
      );
      const button = pill('md');
      await user.click(button);
      expect(actions.edit).toHaveBeenCalledExactlyOnceWith(
        expect.anything(),
        anchorRect,
        button,
      );
      expect(actions.apply).not.toHaveBeenCalled();

      actions.edit.mockClear();
      await user.dblClick(button);
      expect(actions.edit).toHaveBeenCalledOnce();
      expect(actions.apply).not.toHaveBeenCalled();
    },
  );

  it.each(['Meta', 'Control'])(
    'applies to a selection with %s + click',
    async (key) => {
      const actions = spyActions();
      const { user } = await renderWithDoc(
        <PillHarness path='space.md' actions={actions} hasSelection />,
        { setup: seed },
      );
      await user.keyboard(`{${key}>}`);
      await user.click(pill('md'));
      await user.keyboard(`{/${key}}`);
      expect(actions.apply).toHaveBeenCalledOnce();
      expect(actions.edit).not.toHaveBeenCalled();
    },
  );

  it('describes a disabled set and opens its tokens on a single click', async () => {
    const actions = spyActions();
    const { user, rerender } = await renderWithDoc(
      <PillHarness path='space.md' actions={actions} hasSelection />,
      {
        setup: (doc) => {
          seed(doc);
          doc.tokenStore.setTokenSetStatus('core', 'disabled');
          useActiveTokenSetStore.getState().filter('core');
        },
      },
    );
    const button = pill('md');
    expect(button.hasAttribute('aria-disabled')).toBe(false);
    expect(description(button)).toContain('is disabled');
    await user.hover(button);
    expect(
      (await screen.findByRole('tooltip', { hidden: true })).textContent,
    ).toContain('is disabled');

    await user.click(button);
    expect(actions.apply).not.toHaveBeenCalled();
    expect(actions.edit).toHaveBeenCalledOnce();

    rerender(<PillHarness path='space.md' actions={actions} />);
    actions.edit.mockClear();
    await user.click(pill('md'));
    expect(actions.edit).toHaveBeenCalledOnce();
    expect(actions.apply).not.toHaveBeenCalled();
  });

  it('offers ✕ on an applied pill, which unbinds', async () => {
    const actions = spyActions();
    const { user } = await renderWithDoc(
      <PillHarness path='space.md' actions={actions} applied hasSelection />,
      { setup: seed },
    );
    // Not a toggle: "applied" is a description, never a pressed state.
    expect(pill('md').hasAttribute('aria-pressed')).toBe(false);
    expect(description(pill('md'))).toBe('Applied');
    await user.click(screen.getByRole('button', { name: 'Unbind space.md' }));
    expect(actions.unbind).toHaveBeenCalledTimes(1);
    expect(actions.apply).not.toHaveBeenCalled();
  });

  it('orders and dispatches the right-click menu for selected and unselected states', async () => {
    const actions = spyActions();
    const width: ApplyMenuNode = {
      kind: 'item',
      label: 'Width',
      target: { kind: 'transform', field: 'width' },
    };
    const { user, rerender } = await renderWithDoc(
      <PillHarness
        path='space.md'
        actions={actions}
        hasSelection
        applyMenu={[width]}
      />,
      { setup: seed },
    );
    await user.pointer({ keys: '[MouseRight]', target: pill('md') });
    const labels = screen
      .getAllByRole('menuitem')
      .map((item) => item.textContent);
    expect(labels).toEqual([
      'Apply to Width',
      'Edit',
      'Duplicate',
      'Copy name',
      'Move to set',
      'Delete',
    ]);
    await user.click(screen.getByRole('menuitem', { name: 'Apply to Width' }));
    expect(actions.applyTo).toHaveBeenCalledWith(expect.anything(), width);
    expect(screen.queryByRole('menu')).toBeNull();

    rerender(<PillHarness path='space.md' actions={actions} />);
    const open = () =>
      user.pointer({ keys: '[MouseRight]', target: pill('md') });
    await open();
    await user.click(screen.getByRole('menuitem', { name: 'Edit' }));
    expect(actions.edit.mock.calls.at(-1)![1]).toEqual(anchorRect);
    await open();
    await user.click(screen.getByRole('menuitem', { name: 'Copy name' }));
    expect(actions.copyName).toHaveBeenCalledTimes(1);
    await open();
    await user.click(screen.getByRole('menuitem', { name: 'Delete' }));
    expect(actions.remove).toHaveBeenCalledTimes(1);
  });
});
