import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import type { WorkspaceDoc } from '@repo/workspace';
import type { ApplyMenuNode } from '@/features/tokens/shared/components/buildApplyMenu';
import { useEffectiveTokens } from '@/features/tokens/panel/hooks/useEffectiveTokens';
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
    <TokenPill
      entry={entry}
      applied={props.applied ?? false}
      hasSelection={props.hasSelection ?? false}
      applyMenu={props.applyMenu ?? []}
      moveTargets={[{ id: 'acme', name: 'Acme' }]}
      actions={props.actions}
    />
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
  it('shows the leaf name with the resolved value and a path-first tooltip', async () => {
    const { user } = await renderWithDoc(
      <PillHarness path='space.md' actions={spyActions()} />,
      { setup: seed },
    );
    const button = pill('md');
    expect(button.textContent).toContain('16');
    expect(description(button)).toBeNull();
    await user.hover(button);
    const tooltip = await screen.findByRole('tooltip', { hidden: true });
    expect(tooltip.textContent?.split('\n')[0]).toBe('space.md');
    expect(tooltip.textContent).toContain('Set: Core');
  });

  it('draws a border radius into the pill, clamped', async () => {
    await renderWithDoc(
      <PillHarness path='radius.pill' actions={spyActions()} />,
      {
        setup: seed,
      },
    );
    expect(pill('pill').parentElement!.style.borderRadius).toBe('12px');
  });

  it('previews typography as Aa with size / weight', async () => {
    await renderWithDoc(
      <PillHarness path='type.heading' actions={spyActions()} />,
      {
        setup: seed,
      },
    );
    // "Aa" is decorative (aria-hidden), so the accessible name starts at the leaf.
    const button = pill('heading');
    expect(button.textContent).toContain('Aa');
    expect(button.textContent).toContain('32 / 600');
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

  it('applies on click when something is selected', async () => {
    const actions = spyActions();
    const { user } = await renderWithDoc(
      <PillHarness path='space.md' actions={actions} hasSelection />,
      { setup: seed },
    );
    await user.click(pill('md'));
    expect(actions.apply).toHaveBeenCalledTimes(1);
    expect(actions.edit).not.toHaveBeenCalled();
  });

  it('opens the editor on click with no selection, and on ⌘-click with one', async () => {
    const withoutSelection = spyActions();
    const first = await renderWithDoc(
      <PillHarness path='space.md' actions={withoutSelection} />,
      { setup: seed },
    );
    await first.user.click(pill('md'));
    expect(withoutSelection.edit).toHaveBeenCalledTimes(1);
    expect(withoutSelection.edit.mock.calls[0]![1]).toEqual(anchorRect);
    expect(withoutSelection.apply).not.toHaveBeenCalled();
    cleanup();

    const withSelection = spyActions();
    const { user } = await renderWithDoc(
      <PillHarness path='space.md' actions={withSelection} hasSelection />,
      { setup: seed },
    );
    await user.keyboard('{Meta>}');
    await user.click(pill('md'));
    await user.keyboard('{/Meta}');
    expect(withSelection.edit).toHaveBeenCalledTimes(1);
    expect(withSelection.apply).not.toHaveBeenCalled();
  });

  it('opens the editor exactly once on a double-click with no selection', async () => {
    const actions = spyActions();
    const { user } = await renderWithDoc(
      <PillHarness path='space.md' actions={actions} />,
      {
        setup: seed,
      },
    );
    await user.dblClick(pill('md'));
    expect(actions.edit).toHaveBeenCalledTimes(1);
    expect(actions.edit.mock.calls[0]![1]).toEqual(anchorRect);
    expect(actions.apply).not.toHaveBeenCalled();
  });

  it('applies once and then opens the editor once on a double-click with a selection', async () => {
    const actions = spyActions();
    const { user } = await renderWithDoc(
      <PillHarness path='space.md' actions={actions} hasSelection />,
      { setup: seed },
    );
    await user.dblClick(pill('md'));
    expect(actions.apply).toHaveBeenCalledTimes(1);
    expect(actions.edit).toHaveBeenCalledTimes(1);
  });

  it('opens the editor once on a double-click of an inert pill with a selection', async () => {
    const actions = spyActions();
    const { user } = await renderWithDoc(
      <PillHarness path='space.md' actions={actions} hasSelection />,
      {
        setup: (doc) => {
          seed(doc);
          doc.tokenStore.setTokenSetStatus('core', 'disabled');
          useActiveTokenSetStore.getState().filter('core');
        },
      },
    );
    await user.dblClick(pill('md'));
    expect(actions.edit).toHaveBeenCalledTimes(1);
    expect(actions.apply).not.toHaveBeenCalled();
  });

  it('renders a token of a disabled Set inert: a click with a selection does nothing', async () => {
    const actions = spyActions();
    const { user } = await renderWithDoc(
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
    // It still opens the editor, so it is described as inert rather than disabled.
    expect(button.hasAttribute('aria-disabled')).toBe(false);
    expect(description(button)).toContain('is disabled');
    await user.hover(button);
    expect(
      (await screen.findByRole('tooltip', { hidden: true })).textContent,
    ).toContain('is disabled');
    await user.click(button);
    expect(actions.apply).not.toHaveBeenCalled();
    expect(actions.edit).not.toHaveBeenCalled();
  });

  it('opens the editor for a disabled-Set token clicked with no selection, never applying', async () => {
    const actions = spyActions();
    const { user } = await renderWithDoc(
      <PillHarness path='space.md' actions={actions} />,
      {
        setup: (doc) => {
          seed(doc);
          doc.tokenStore.setTokenSetStatus('core', 'disabled');
          useActiveTokenSetStore.getState().filter('core');
        },
      },
    );
    await user.click(pill('md'));
    expect(actions.edit).toHaveBeenCalledTimes(1);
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

  it('offers the right-click menu, apply targets first', async () => {
    const actions = spyActions();
    const width: ApplyMenuNode = {
      kind: 'item',
      label: 'Width',
      target: { kind: 'transform', field: 'width' },
    };
    const { user } = await renderWithDoc(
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
  });

  it('routes the non-apply menu rows to their actions', async () => {
    const actions = spyActions();
    const { user } = await renderWithDoc(
      <PillHarness path='space.md' actions={actions} />,
      {
        setup: seed,
      },
    );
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
