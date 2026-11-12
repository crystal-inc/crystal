/**
 * The anchored Token editor (spec §4.5): one popover that creates a Token on
 * Create / Enter and cancels on Escape, and edits a Token live, committing on
 * close. Driven the way a user drives it, asserted against the real store.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { createNode } from '@repo/engine/nodes';
import { parseTokenId } from '@repo/engine/tokens';
import type { WorkspaceDoc } from '@repo/workspace';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useActiveTokenSetStore } from '@/features/editor/core/stores/activeTokenSet';
import { applyToken } from '@/features/editor/core/operations/values';
import { TokenLiveEditSession } from '@/features/editor/core/workspace/projections/TokenLiveEditProjection';
import { getTestToken, setTestToken } from '../../../_tokenTestUtils';
import {
  createTarget,
  editTarget,
  renderTokenEditor,
} from './_tokenEditorHarness';

const SIZE_ID = parseTokenId('tok-size-card');

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
  useActiveTokenSetStore.setState(useActiveTokenSetStore.getInitialState());
  useSelectionStore.getState().clearSelection();
});

describe('TokenEditorPopover — create', () => {
  it('opens on the preselected type and creates into the default Set', async () => {
    const onClose = vi.fn();
    const { user, doc } = await renderTokenEditor(
      createTarget({ type: 'spacing' }),
      {
        onClose,
        setup: (workspace) => {
          workspace.tokenStore.addSet({ id: 'core', name: 'Core', tokens: {} });
        },
      },
    );
    const dialog = screen.getByRole('dialog', { name: 'New Token' });
    expect(
      within(dialog).queryByRole('radiogroup', { name: 'Type' }),
    ).toBeNull();
    await user.type(within(dialog).getByLabelText('Name'), 'space.md');
    await user.type(within(dialog).getByLabelText('Value'), '16');
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(getTestToken(doc.tokenStore, 'core', 'space.md')?.value).toEqual({
      type: 'spacing',
      source: '16',
    });
    expect(useActiveTokenSetStore.getState().pickedSetId).toBe('core');
  });

  it('asks for a type first when none was preselected', async () => {
    const { user } = await renderTokenEditor(createTarget());
    const dialog = screen.getByRole('dialog', { name: 'New Token' });
    expect(within(dialog).queryByLabelText('Value')).toBeNull();
    expect(
      within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Create' })
        .disabled,
    ).toBe(true);
    await user.click(within(dialog).getByRole('radio', { name: 'Effect' }));
    expect(
      within(dialog)
        .getByRole('radio', { name: 'Effect' })
        .getAttribute('aria-checked'),
    ).toBe('true');
    // The header names the chosen type beside the radio that chose it.
    expect(within(dialog).getAllByText('Effect')).toHaveLength(2);
    expect(within(dialog).getByRole('group', { name: 'Value' })).toBeTruthy();
  });

  it('ignores a legacy List filter when choosing storage, and names Global when there are no Sets', async () => {
    await renderTokenEditor(createTarget({ type: 'color' }), {
      setup: (doc) => {
        doc.tokenStore.addSet({ id: 'core', name: 'Core', tokens: {} });
        doc.tokenStore.addSet({ id: 'acme', name: 'Acme', tokens: {} });
        useActiveTokenSetStore.getState().filter('acme');
      },
    });
    expect(screen.getByRole('combobox', { name: 'Set' }).textContent).toContain(
      'Core',
    );
    cleanup();
    useActiveTokenSetStore.setState(useActiveTokenSetStore.getInitialState());
    await renderTokenEditor(createTarget({ type: 'color' }));
    expect(screen.queryByRole('combobox', { name: 'Set' })).toBeNull();
    expect(screen.getByText(/Global/)).toBeTruthy();
  });

  it('re-derives the target Set when the chosen Set is deleted', async () => {
    const { doc, user } = await renderTokenEditor(
      createTarget({ type: 'color' }),
      {
        setup: (workspace) => {
          workspace.tokenStore.addSet({ id: 'core', name: 'Core', tokens: {} });
          workspace.tokenStore.addSet({ id: 'acme', name: 'Acme', tokens: {} });
        },
      },
    );
    await user.click(screen.getByRole('combobox', { name: 'Set' }));
    await user.click(screen.getByRole('option', { name: 'Acme' }));
    await act(async () => {
      doc.tokenStore.removeSet('acme');
    });
    expect(screen.getByRole('combobox', { name: 'Set' }).textContent).toContain(
      'Core',
    );
  });

  it('creates into the Set picked in the editor', async () => {
    const onClose = vi.fn();
    const { user, doc } = await renderTokenEditor(
      createTarget({ type: 'spacing' }),
      {
        onClose,
        setup: (workspace) => {
          workspace.tokenStore.addSet({ id: 'core', name: 'Core', tokens: {} });
          workspace.tokenStore.addSet({ id: 'acme', name: 'Acme', tokens: {} });
        },
      },
    );
    await user.click(screen.getByRole('combobox', { name: 'Set' }));
    await user.click(await screen.findByRole('option', { name: 'Acme' }));
    await user.type(screen.getByLabelText('Name'), 'gap');
    await user.type(screen.getByLabelText('Value'), '4');
    await user.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(getTestToken(doc.tokenStore, 'acme', 'gap')?.type).toBe('spacing');
    expect(getTestToken(doc.tokenStore, 'core', 'gap')).toBeUndefined();
  });

  it('creates on Enter from a text field', async () => {
    const onClose = vi.fn();
    const { user, doc } = await renderTokenEditor(
      createTarget({ type: 'spacing' }),
      {
        onClose,
        setup: (workspace) => {
          workspace.tokenStore.addSet({ id: 'core', name: 'Core', tokens: {} });
        },
      },
    );
    await user.type(screen.getByLabelText('Name'), 'space.sm');
    await user.type(screen.getByLabelText('Value'), '8');
    await user.click(screen.getByLabelText('Description'));
    await user.keyboard('{Enter}');
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(getTestToken(doc.tokenStore, 'core', 'space.sm')?.value).toEqual({
      type: 'spacing',
      source: '8',
    });
  });

  it('creates on Enter from the Value field', async () => {
    const onClose = vi.fn();
    const { user, doc } = await renderTokenEditor(
      createTarget({ type: 'spacing' }),
      {
        onClose,
        setup: (workspace) => {
          workspace.tokenStore.addSet({ id: 'core', name: 'Core', tokens: {} });
        },
      },
    );
    await user.type(screen.getByLabelText('Name'), 'space.lg');
    await user.type(screen.getByLabelText('Value'), '24');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(getTestToken(doc.tokenStore, 'core', 'space.lg')?.value).toEqual({
      type: 'spacing',
      source: '24',
    });
  });

  it('creates on Enter from the colour Value field, with the colour just typed', async () => {
    const onClose = vi.fn();
    const { user, doc } = await renderTokenEditor(
      createTarget({ type: 'color' }),
      {
        onClose,
        setup: (workspace) => {
          workspace.tokenStore.addSet({ id: 'core', name: 'Core', tokens: {} });
        },
      },
    );
    await user.type(screen.getByLabelText('Name'), 'brand.red');
    const colour = screen.getByRole('textbox', { name: 'Color value' });
    await user.clear(colour);
    await user.type(colour, '#ff0000');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(getTestToken(doc.tokenStore, 'core', 'brand.red')?.value).toEqual({
      type: 'color',
      source: '#ff0000ff',
    });
  });

  it('accepts a { suggestion on Enter without creating', async () => {
    const onClose = vi.fn();
    const { user, doc } = await renderTokenEditor(
      createTarget({ type: 'number' }),
      {
        onClose,
        setup: (workspace) => {
          workspace.tokenStore.addSet({ id: 'core', name: 'Core', tokens: {} });
          setTestToken(workspace.tokenStore, 'core', 'space.base', {
            name: 'space.base',
            type: 'number',
            value: { type: 'number', source: '8' },
          });
        },
      },
    );
    await user.type(screen.getByLabelText('Name'), 'space.alias');
    const value = screen.getByLabelText<HTMLInputElement>('Value');
    await user.type(value, '{{space.b');
    await user.keyboard('{Enter}');
    expect(value.value).toBe('{space.base}');
    expect(onClose).not.toHaveBeenCalled();
    expect(getTestToken(doc.tokenStore, 'core', 'space.alias')).toBeUndefined();
  });

  it('keeps the editor open when Escape closes the { suggestions', async () => {
    const onClose = vi.fn();
    const { user } = await renderTokenEditor(createTarget({ type: 'number' }), {
      onClose,
      setup: (workspace) => {
        workspace.tokenStore.addSet({ id: 'core', name: 'Core', tokens: {} });
        setTestToken(workspace.tokenStore, 'core', 'space.base', {
          name: 'space.base',
          type: 'number',
          value: { type: 'number', source: '8' },
        });
      },
    });
    await user.type(screen.getByLabelText('Name'), 'space.alias');
    await user.type(screen.getByLabelText('Value'), '{{space');
    expect(await screen.findByText('space.base')).toBeTruthy();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByText('space.base')).toBeNull());
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'New Token' })).toBeTruthy();
  });

  it('keeps the editor open when Escape closes the colour picker', async () => {
    const onClose = vi.fn();
    const { user } = await renderTokenEditor(createTarget({ type: 'color' }), {
      onClose,
      setup: (workspace) => {
        workspace.tokenStore.addSet({ id: 'core', name: 'Core', tokens: {} });
      },
    });
    await user.click(screen.getByRole('button', { name: 'Edit token color' }));
    const dialogsWithPicker = screen.getAllByRole('dialog').length;
    expect(dialogsWithPicker).toBeGreaterThan(1);
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.getAllByRole('dialog').length).toBeLessThan(
        dialogsWithPicker,
      ),
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'New Token' })).toBeTruthy();
  });

  it('cancels on Escape without writing', async () => {
    const onClose = vi.fn();
    const { user, doc } = await renderTokenEditor(
      createTarget({ type: 'spacing' }),
      {
        onClose,
        setup: (workspace) => {
          workspace.tokenStore.addSet({ id: 'core', name: 'Core', tokens: {} });
        },
      },
    );
    await user.type(screen.getByLabelText('Name'), 'space.md');
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
    expect(getTestToken(doc.tokenStore, 'core', 'space.md')).toBeUndefined();
  });

  it('suggests siblings after a group prefix', async () => {
    const { user } = await renderTokenEditor(
      createTarget({ type: 'color', prefix: 'brand' }),
      {
        setup: (doc) => {
          doc.tokenStore.addSet({ id: 'core', name: 'Core', tokens: {} });
          setTestToken(doc.tokenStore, 'core', 'brand.primary', {
            name: 'brand.primary',
            type: 'color',
            value: { type: 'color', source: '#000000ff' },
          });
        },
      },
    );
    const name = screen.getByLabelText<HTMLInputElement>('Name');
    expect(name.value).toBe('brand.');
    const listId = name.getAttribute('list')!;
    await user.click(name);
    const options = [
      ...document.getElementById(listId)!.querySelectorAll('option'),
    ].map((o) => o.value);
    expect(options).toContain('brand.primary');
  });
});

describe('TokenEditorPopover — edit', () => {
  function seedSizing(doc: WorkspaceDoc) {
    doc.tokenStore.addSet({ id: 'core', name: 'Core', tokens: {} });
    setTestToken(doc.tokenStore, 'core', 'size.card', {
      id: SIZE_ID,
      name: 'size.card',
      type: 'sizing',
      value: { type: 'sizing', source: '102' },
    });
  }
  const sizingTarget = () =>
    editTarget({ setId: 'core', tokenId: SIZE_ID, path: 'size.card' });

  it('names the type once in the header and the Token once, in the Name field', async () => {
    await renderTokenEditor(sizingTarget(), { setup: seedSizing });
    const dialog = screen.getByRole('dialog', { name: 'Edit Token' });
    expect(within(dialog).getByText('Sizing')).toBeTruthy();
    expect(within(dialog).queryByText('size.card')).toBeNull();
    expect(within(dialog).getByLabelText<HTMLInputElement>('Name').value).toBe(
      'size.card',
    );
    expect(
      within(dialog).queryByRole('radiogroup', { name: 'Type' }),
    ).toBeNull();
  });

  it('commits the live draft when closed', async () => {
    const onClose = vi.fn();
    const { user, doc } = await renderTokenEditor(sizingTarget(), {
      onClose,
      setup: seedSizing,
    });
    const dialog = screen.getByRole('dialog', { name: 'Edit Token' });
    expect(within(dialog).queryByRole('button', { name: 'Create' })).toBeNull();
    const value = within(dialog).getByLabelText('Value');
    await user.clear(value);
    await user.type(value, '120');
    await user.click(
      within(dialog).getByRole('button', { name: 'Close token editor' }),
    );
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(getTestToken(doc.tokenStore, 'core', 'size.card')?.value).toEqual({
      type: 'sizing',
      source: '120',
    });
  });

  it('discards an invalid draft on close and leaves the store alone', async () => {
    const onClose = vi.fn();
    const { user, doc } = await renderTokenEditor(sizingTarget(), {
      onClose,
      setup: seedSizing,
    });
    await user.clear(screen.getByLabelText('Name'));
    await user.click(
      screen.getByRole('button', { name: 'Close token editor' }),
    );
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(getTestToken(doc.tokenStore, 'core', 'size.card')?.value).toEqual({
      type: 'sizing',
      source: '102',
    });
  });

  function seedSizingAndSibling(doc: WorkspaceDoc) {
    seedSizing(doc);
    setTestToken(doc.tokenStore, 'core', 'size.other', {
      name: 'size.other',
      type: 'sizing',
      value: { type: 'sizing', source: '8' },
    });
  }

  it('commits on Enter from the Value field', async () => {
    const onClose = vi.fn();
    const { user, doc } = await renderTokenEditor(sizingTarget(), {
      onClose,
      setup: seedSizing,
    });
    const value = screen.getByLabelText('Value');
    await user.clear(value);
    await user.type(value, '130');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(getTestToken(doc.tokenStore, 'core', 'size.card')?.value).toEqual({
      type: 'sizing',
      source: '130',
    });
  });

  it('stays open on Enter while the draft cannot be saved, keeping the edits', async () => {
    const onClose = vi.fn();
    const { user, doc } = await renderTokenEditor(sizingTarget(), {
      onClose,
      setup: seedSizingAndSibling,
    });
    const value = screen.getByLabelText('Value');
    await user.clear(value);
    await user.type(value, '120');
    const name = screen.getByLabelText<HTMLInputElement>('Name');
    await user.clear(name);
    await user.type(name, 'size.other');
    await user.keyboard('{Enter}');
    expect(
      screen.getByText('A Token with this name already exists'),
    ).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    expect(name.value).toBe('size.other');
    expect(
      screen.getByRole('combobox', {
        name: 'Name',
        description: 'A Token with this name already exists',
      }),
    ).toBe(name);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>('Value').value).toBe('120');
    // Fixing the name then commits both edits.
    await user.clear(name);
    await user.type(name, 'size.panel');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(getTestToken(doc.tokenStore, 'core', 'size.panel')?.value).toEqual({
      type: 'sizing',
      source: '120',
    });
  });

  it('discards an invalid draft on Escape', async () => {
    const onClose = vi.fn();
    const { user, doc } = await renderTokenEditor(sizingTarget(), {
      onClose,
      setup: seedSizingAndSibling,
    });
    const name = screen.getByLabelText('Name');
    await user.clear(name);
    await user.type(name, 'size.other');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(getTestToken(doc.tokenStore, 'core', 'size.card')?.value).toEqual({
      type: 'sizing',
      source: '102',
    });
    expect(getTestToken(doc.tokenStore, 'core', 'size.other')?.value).toEqual({
      type: 'sizing',
      source: '8',
    });
  });

  it('stays open and shows the error when the commit fails', async () => {
    vi.spyOn(TokenLiveEditSession.prototype, 'commit').mockRejectedValue(
      new Error('boom'),
    );
    const onClose = vi.fn();
    const { user } = await renderTokenEditor(sizingTarget(), {
      onClose,
      setup: seedSizing,
    });
    const value = screen.getByLabelText('Value');
    await user.clear(value);
    await user.type(value, '140');
    await user.click(
      screen.getByRole('button', { name: 'Close token editor' }),
    );
    expect(await screen.findByText('Could not save Token')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('shows the Set and usages, and selects the consuming layers', async () => {
    const { user } = await renderTokenEditor(sizingTarget(), {
      setup: async (workspace) => {
        seedSizing(workspace);
        setCurrentDoc(workspace);
        const page = workspace.getPages()[0]!;
        attachSceneGraph(page.sceneGraph);
        const rect = createNode('rect', {
          transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
        });
        rect.id = 'bound-rect';
        page.sceneGraph.addNode(rect);
        await workspace.atomic('Bind', () => {
          applyToken(
            rect.id,
            { name: 'size.card', type: 'sizing' },
            { tokenStore: workspace.tokenStore },
            {
              target: { kind: 'transform', field: 'width' },
            },
          );
        });
      },
    });
    expect(screen.getByText('Core · 1 usage')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Select usages' }));
    const selected = useSelectionStore.getState().selection;
    expect([...selected.targets.values()]).toContainEqual({
      kind: 'node',
      nodeId: 'bound-rect',
    });
  });

  it('disables Select usages when nothing on this page uses the Token', async () => {
    const { user } = await renderTokenEditor(sizingTarget(), {
      setup: seedSizing,
    });
    expect(screen.getByText('Core · 0 usages')).toBeTruthy();
    const button = screen.getByRole('button', {
      name: 'Select usages',
      description: 'No usages on this page',
    });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    const selection = useSelectionStore.getState().selection;
    await user.click(button);
    expect(useSelectionStore.getState().selection).toBe(selection);
  });
});

it('describes invalid value text at its field without a live alert', async () => {
  const { user } = await renderTokenEditor(createTarget({ type: 'spacing' }));
  await user.type(screen.getByLabelText('Name'), 'space.bad');
  const value = screen.getByLabelText('Value');
  await user.type(value, '16');
  await user.clear(value);
  expect(value.getAttribute('aria-invalid')).toBe('true');
  const errorId = value.getAttribute('aria-describedby');
  expect(errorId).toBeTruthy();
  const error = document.getElementById(errorId!);
  expect(error?.textContent).toBeTruthy();
  expect(error?.getAttribute('aria-live')).toBe('off');
  expect(screen.queryByRole('alert')).toBeNull();
});

it('associates name validation with Name instead of Value', async () => {
  const { user } = await renderTokenEditor(createTarget({ type: 'spacing' }));
  await user.type(screen.getByLabelText('Value'), '16');
  const name = screen.getByLabelText('Name');
  await user.type(name, 'bad/name');
  expect(name.getAttribute('aria-invalid')).toBe('true');
  expect(
    document.getElementById(name.getAttribute('aria-describedby')!)
      ?.textContent,
  ).toContain('Name cannot contain');
  expect(screen.getByLabelText('Value').hasAttribute('aria-invalid')).toBe(
    false,
  );
  expect(screen.queryByRole('alert')).toBeNull();
});
