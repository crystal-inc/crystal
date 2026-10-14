import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createNode } from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import {
  attachSceneGraph,
  useSceneNode,
} from '@/features/editor/core/stores/scene';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { PropertyInput } from '@/features/editor/ui/properties/inputs';
import { renderWithDoc } from '../../../../_test-utils';
import { addTestSet, getTestToken } from '../../../../_tokenTestUtils';

const WIDTH = { kind: 'transform', field: 'width' } as const;

async function setup() {
  const { doc } = await renderWithDoc(<div />, {
    setup: (d) =>
      addTestSet(d.tokenStore, {
        id: 'core',
        name: 'Core',
        tokens: {
          'size.md': {
            name: 'size.md',
            type: 'sizing',
            value: { type: 'sizing', source: '120' },
          },
          'size.lg': {
            name: 'size.lg',
            type: 'sizing',
            value: { type: 'sizing', source: '240' },
          },
        },
      }),
  });
  // Unmount the temporary seeder before publishing the standalone field source.
  cleanup();
  setCurrentDoc(doc);
  const page = doc.getPages()[0]!;
  attachSceneGraph(page.sceneGraph);
  setCurrentLocalScene(new LocalScene(page.sceneGraph));
  const rect = createNode('rect', {
    transform: { x: 0, y: 0, width: 100, height: 70, rotation: 0 },
  });
  page.sceneGraph.addNode(rect);
  return { doc, page, rect };
}

function WidthField({
  doc,
  nodeId,
  mixed,
}: {
  doc: WorkspaceDoc;
  nodeId: string;
  mixed?: boolean;
}) {
  const node = useSceneNode(nodeId);
  return (
    <PropertyInput
      nodeId={nodeId}
      target={WIDTH}
      label='W'
      ariaLabel='Width'
      value={node?.components.transform.width ?? 0}
      mixed={mixed}
      onChange={(width) =>
        doc
          .getPages()[0]!
          .sceneGraph.updateComponent(nodeId, 'transform', { width })
      }
    />
  );
}

function renderWidth(doc: WorkspaceDoc, nodeId: string, mixed = false) {
  render(
    <WorkspaceDocProvider value={doc}>
      <WidthField doc={doc} nodeId={nodeId} mixed={mixed} />
    </WorkspaceDocProvider>,
  );
  return userEvent.setup();
}

/**
 * The right-click focused the input; moving focus into the editor schedules its
 * debounced blur-commit. A person naming the Token takes longer than that, so
 * let it land before typing — as it would — instead of racing the bind.
 */
const outlastBlurCommit = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, 250)));
const slot = () => screen.getByRole('button', { name: 'Token binding: Width' });
const source = (doc: WorkspaceDoc, id: string) =>
  doc.getPages()[0]!.sceneGraph.getNode(id)?.components.valueSources?.sources[
    'transform:width'
  ];
/** The value cell hides its input text while the bound pill stands in for it. */
const idleTextHidden = (input: HTMLElement) => {
  for (let el: HTMLElement | null = input; el; el = el.parentElement) {
    if (el.classList.contains('[&_input]:opacity-0')) return true;
  }
  return false;
};
const width = (doc: WorkspaceDoc, id: string) =>
  doc.getPages()[0]!.sceneGraph.getNode(id)?.components.transform.width;

describe('PropertyInput — Token binding from the field', () => {
  beforeEach(() => {
    HTMLElement.prototype.requestPointerLock = vi.fn();
    Document.prototype.exitPointerLock = vi.fn();
  });
  afterEach(cleanup);

  it('the label stays the plain scrub label; a separate hover-revealed trigger is the binding control', async () => {
    const { doc, rect } = await setup();
    renderWidth(doc, rect.id);
    expect(
      screen.getAllByRole('button', { name: 'Token binding: Width' }),
    ).toHaveLength(1);
    expect(slot().getAttribute('value')).toBe('unbound');
    // The label is the label: a native <label> for the input, with no button in it.
    const label = screen.getByText('W');
    expect(label.tagName).toBe('LABEL');
    expect(label.closest('button')).toBeNull();
    expect(slot().textContent).not.toContain('W');
    expect(screen.getByRole('textbox', { name: 'Width' })).toBeTruthy();
  });

  it('the trigger reserves no layout width and is hidden until the field is hovered', async () => {
    const { doc, rect } = await setup();
    renderWidth(doc, rect.id);
    const trigger = slot();
    // Absolutely positioned over the empty left edge of the right-aligned
    // value cell, so showing it never moves the value or widens the field.
    expect(trigger.className).toContain('absolute');
    const valueCell = trigger.parentElement!;
    expect(valueCell.className).toContain('relative');
    expect(
      valueCell.contains(screen.getByRole('textbox', { name: 'Width' })),
    ).toBe(true);
    expect(valueCell.previousElementSibling).toBe(screen.getByText('W'));
    expect(trigger.className).toContain('opacity-0');
    expect(trigger.className).toContain('group-hover/field:opacity-100');
    expect(trigger.className).toContain('focus-visible:opacity-100');
    expect(trigger.closest('.group\\/field')).not.toBeNull();
    // A tab stop of its own, so binding is reachable from the keyboard.
    expect(trigger.tabIndex).toBe(0);
  });

  it('a field with no label keeps its trigger in a small slot of its own, not over the value', async () => {
    const { doc, rect } = await setup();
    render(
      <WorkspaceDocProvider value={doc}>
        <PropertyInput
          nodeId={rect.id}
          target={WIDTH}
          ariaLabel='Width'
          value={100}
          onChange={() => {}}
        />
      </WorkspaceDocProvider>,
    );
    const trigger = slot();
    expect(trigger.className).not.toContain('absolute');
    expect(trigger.className).toContain('w-3');
    // A flex sibling BEFORE the value cell, not an overlay inside it.
    expect(
      trigger.nextElementSibling?.contains(
        screen.getByRole('textbox', { name: 'Width' }),
      ),
    ).toBe(true);
  });

  it('keeps the picker open while trying values and updates the bound field', async () => {
    const { doc, rect } = await setup();
    const user = renderWidth(doc, rect.id);

    await user.click(slot());
    const picker = await screen.findByRole('dialog', { name: 'Token picker' });
    const search = within(picker).getByRole('searchbox', {
      name: 'Search tokens',
    });
    await user.type(search, 'size.');
    await user.click(within(picker).getByRole('button', { name: 'size.lg' }));

    await waitFor(() => expect(width(doc, rect.id)).toBe(240));
    expect(source(doc, rect.id)).toMatchObject({ source: '{size.lg}' });
    // The pill is now the field's one binding control and readout.
    expect(
      screen.getAllByRole('button', { name: 'Token binding: Width' }),
    ).toHaveLength(1);
    const pill = slot();
    expect(pill.getAttribute('value')).toBe('size.lg');
    expect(pill.textContent).toBe('lg');
    expect(pill.querySelector('svg')).not.toBeNull();
    expect(pill.className).not.toContain('absolute');
    expect(screen.getByText('W').tagName).toBe('LABEL');
    expect(idleTextHidden(screen.getByRole('textbox', { name: 'Width' }))).toBe(
      true,
    );
    expect(screen.getByRole('dialog', { name: 'Token picker' })).toBe(picker);
    expect(
      within(picker)
        .getByRole('button', { name: 'size.lg' })
        .getAttribute('aria-current'),
    ).toBe('true');
    await user.click(within(picker).getByRole('button', { name: 'size.md' }));
    await waitFor(() => expect(width(doc, rect.id)).toBe(120));
    expect(source(doc, rect.id)).toMatchObject({ source: '{size.md}' });
    expect(slot().getAttribute('value')).toBe('size.md');
    expect(
      within(picker)
        .getByRole('button', { name: 'size.md' })
        .getAttribute('aria-current'),
    ).toBe('true');
    expect(
      within(picker)
        .getByRole('button', { name: 'size.lg' })
        .getAttribute('aria-current'),
    ).toBeNull();
    expect(search.getAttribute('value')).toBe('size.');
    await user.click(document.body);
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Token picker' })).toBeNull(),
    );
    await user.click(slot());
    await screen.findByRole('dialog', { name: 'Token picker' });
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Token picker' })).toBeNull(),
    );
    expect(source(doc, rect.id)).toMatchObject({ source: '{size.md}' });
  });

  it('dragging the label scrubs and does not open the picker', async () => {
    const { doc, rect } = await setup();
    renderWidth(doc, rect.id);
    const label = screen.getByText('W');

    fireEvent.pointerDown(label, { pointerId: 1, button: 0, clientX: 0 });
    act(() => {
      // The host has not granted pointer lock; native WebViews use ordinary cursor positions.
      fireEvent.pointerMove(window, { pointerId: 1, buttons: 1, clientX: 3 });
      fireEvent.pointerMove(window, { pointerId: 1, buttons: 1, clientX: 6 });
      fireEvent.pointerUp(window, { pointerId: 1, button: 0, clientX: 6 });
    });

    await waitFor(() => expect(width(doc, rect.id)).toBe(106));
    expect(screen.queryByRole('dialog', { name: 'Token picker' })).toBeNull();
  });

  it('a plain click on the label does nothing Token-related', async () => {
    const { doc, rect } = await setup();
    const user = renderWidth(doc, rect.id);

    await user.click(screen.getByText('W'));

    expect(screen.queryByRole('dialog', { name: 'Token picker' })).toBeNull();
    expect(source(doc, rect.id)).toBeUndefined();
    expect(width(doc, rect.id)).toBe(100);
  });

  it('typing { as the first edit opens the picker with the search focused', async () => {
    const { doc, rect } = await setup();
    const user = renderWidth(doc, rect.id);
    const input = screen.getByRole('textbox', {
      name: 'Width',
    }) as HTMLInputElement;

    await user.click(input);
    await user.type(input, '{{');

    const picker = await screen.findByRole('dialog', { name: 'Token picker' });
    const search = within(picker).getByRole('searchbox', {
      name: 'Search tokens',
    });
    await waitFor(() => expect(document.activeElement).toBe(search));
    await user.keyboard('lg');
    await user.click(within(picker).getByRole('button', { name: 'size.lg' }));
    await waitFor(() =>
      expect(source(doc, rect.id)).toMatchObject({ source: '{size.lg}' }),
    );
    expect(input.value).toBe('240');
  });

  it('typing { with the caret at the start of the unedited value still opens the picker', async () => {
    const { doc, rect } = await setup();
    const user = renderWidth(doc, rect.id);
    const input = screen.getByRole('textbox', {
      name: 'Width',
    }) as HTMLInputElement;

    await user.click(input);
    await user.type(input, '{{', {
      initialSelectionStart: 0,
      initialSelectionEnd: 0,
    });

    const picker = await screen.findByRole('dialog', { name: 'Token picker' });
    const search = within(picker).getByRole('searchbox', {
      name: 'Search tokens',
    });
    await waitFor(() => expect(document.activeElement).toBe(search));
    expect(input.value).toBe('100');
  });

  it('closing the picker a { opened leaves the field as it was and commits nothing', async () => {
    const { doc, rect } = await setup();
    const user = renderWidth(doc, rect.id);
    const input = screen.getByRole('textbox', {
      name: 'Width',
    }) as HTMLInputElement;
    const updates = vi.fn();
    doc.ydoc.on('update', updates);

    await user.click(input);
    await user.type(input, '{{');
    await screen.findByRole('dialog', { name: 'Token picker' });
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Token picker' })).toBeNull(),
    );
    // Outlast the input's debounced blur-commit.
    await act(() => new Promise((resolve) => setTimeout(resolve, 250)));

    doc.ydoc.off('update', updates);
    expect(updates).not.toHaveBeenCalled();
    expect(source(doc, rect.id)).toBeUndefined();
    expect(width(doc, rect.id)).toBe(100);
    expect(input.value).toBe('100');
  });

  it('a { typed after other edits keeps the inline reference autocomplete', async () => {
    const { doc, rect } = await setup();
    const user = renderWidth(doc, rect.id);
    const input = screen.getByRole('textbox', {
      name: 'Width',
    }) as HTMLInputElement;

    await user.click(input);
    await user.type(input, '+2{{');

    expect(input.value).toBe('100+2{');
    expect(screen.queryByRole('dialog', { name: 'Token picker' })).toBeNull();
    expect(document.activeElement).toBe(input);
  });

  it('right-click → Create token from value opens the editor holding the value and binds what it creates', async () => {
    const { doc, rect } = await setup();
    const user = renderWidth(doc, rect.id);

    await user.pointer({
      keys: '[MouseRight]',
      target: screen.getByRole('textbox', { name: 'Width' }),
    });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Create token from value' }),
    );
    const editor = await screen.findByRole('dialog', { name: 'New Token' });
    expect(
      (within(editor).getByLabelText('Value') as HTMLInputElement).value,
    ).toBe('100');
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(editor).getByLabelText('Name'),
      ),
    );
    await outlastBlurCommit();
    await user.keyboard('size.custom');
    await user.click(within(editor).getByRole('button', { name: 'Create' }));

    await waitFor(() =>
      expect(source(doc, rect.id)).toMatchObject({ source: '{size.custom}' }),
    );
    expect(getTestToken(doc.tokenStore, 'core', 'size.custom')?.value).toEqual({
      type: 'sizing',
      source: '100',
    });
    expect(width(doc, rect.id)).toBe(100);
  });

  it('after Create token from value, focus returns to the binding control, now the pill', async () => {
    const { doc, rect } = await setup();
    const user = renderWidth(doc, rect.id);
    const input = screen.getByRole('textbox', {
      name: 'Width',
    }) as HTMLInputElement;

    await user.pointer({ keys: '[MouseRight]', target: input });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Create token from value' }),
    );
    const editor = await screen.findByRole('dialog', { name: 'New Token' });
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(editor).getByLabelText('Name'),
      ),
    );
    await outlastBlurCommit();
    await user.keyboard('size.custom{Enter}');

    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'New Token' })).toBeNull(),
    );
    await waitFor(() =>
      expect(source(doc, rect.id)).toMatchObject({ source: '{size.custom}' }),
    );
    // Focus lands on the binding control, not the text input: the input would
    // open in edit mode on the raw `{size.custom}` source instead of the pill.
    await waitFor(() => expect(document.activeElement).toBe(slot()));
    expect(slot().getAttribute('value')).toBe('size.custom');
    expect(slot().textContent).toBe('custom');
    expect(input.value).not.toContain('{');
  });

  it('focusing and leaving a field without an edit reports no error', async () => {
    const { doc, rect } = await setup();
    const user = renderWidth(doc, rect.id);
    await user.click(screen.getByRole('textbox', { name: 'Width' }));
    await user.tab();
    await outlastBlurCommit();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(width(doc, rect.id)).toBe(100);
  });

  it('a mixed field offers no create-from-value and copies nothing', async () => {
    const { doc, rect } = await setup();
    const user = renderWidth(doc, rect.id, true);
    await user.pointer({
      keys: '[MouseRight]',
      target: screen.getByRole('textbox', { name: 'Width' }),
    });
    expect(
      (
        (await screen.findByRole('menuitem', {
          name: 'Create token from value',
        })) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(
      (
        screen.getByRole('menuitem', {
          name: 'Copy value',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(
      (
        screen.getByRole('menuitem', {
          name: 'Bind token…',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
  });

  it("the pill's ✕ detaches and keeps the value", async () => {
    const { doc, rect } = await setup();
    const user = renderWidth(doc, rect.id);
    await user.click(slot());
    await user.click(
      within(
        await screen.findByRole('dialog', { name: 'Token picker' }),
      ).getByRole('button', { name: 'size.lg' }),
    );
    await waitFor(() => expect(width(doc, rect.id)).toBe(240));

    await user.click(
      screen.getByRole('button', { name: 'Detach token from Width' }),
    );

    await waitFor(() => expect(source(doc, rect.id)).toBeUndefined());
    expect(width(doc, rect.id)).toBe(240);
    expect(slot().getAttribute('value')).toBe('unbound');
    expect(slot().className).toContain('absolute');
  });

  it('clicking the body of a short-named pill opens the picker and leaves the binding alone', async () => {
    const { doc, rect } = await setup();
    const user = renderWidth(doc, rect.id);
    await user.click(slot());
    await user.click(
      within(
        await screen.findByRole('dialog', { name: 'Token picker' }),
      ).getByRole('button', { name: 'size.lg' }),
    );
    await waitFor(() => expect(width(doc, rect.id)).toBe(240));
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Token picker' })).toBeNull(),
    );
    const undoDepth = doc.undo.undoStackLength;

    const open = slot();
    expect(open.textContent).toBe('lg');
    await user.click(open);

    await screen.findByRole('dialog', { name: 'Token picker' });
    expect(source(doc, rect.id)).toMatchObject({ source: '{size.lg}' });
    expect(doc.undo.undoStackLength).toBe(undoDepth);
  });

  it('a bound read-only field shows the pill over a hidden idle number', async () => {
    const { doc, page, rect } = await setup();
    await doc.atomic('seed', () => {
      page.sceneGraph.updateComponent(rect.id, 'transform', { width: 240 });
      page.sceneGraph.updateComponent(rect.id, 'valueSources', {
        sources: { 'transform:width': { source: '{size.lg}' } },
      });
    });
    render(
      <WorkspaceDocProvider value={doc}>
        <PropertyInput
          nodeId={rect.id}
          target={WIDTH}
          label='W'
          ariaLabel='Width'
          value={240}
          onChange={() => {}}
          readOnly
        />
      </WorkspaceDocProvider>,
    );

    const pill = await screen.findByRole('button', {
      name: 'Token binding: Width',
    });
    expect(pill.textContent).toBe('lg');
    expect(pill.getAttribute('value')).toBe('size.lg');
    const input = screen.getByRole('textbox', {
      name: 'Width',
    }) as HTMLInputElement;
    expect(input.value).toBe('240');
    expect(idleTextHidden(input)).toBe(true);
  });

  it('an unbound field leaves its idle number visible', async () => {
    const { doc, rect } = await setup();
    renderWidth(doc, rect.id);
    expect(idleTextHidden(screen.getByRole('textbox', { name: 'Width' }))).toBe(
      false,
    );
  });

  it('a field that disables binding keeps its plain label and no binding control', async () => {
    const { doc, rect } = await setup();
    render(
      <WorkspaceDocProvider value={doc}>
        <PropertyInput
          nodeId={rect.id}
          target={{ kind: 'transform', field: 'x' }}
          label='X'
          value={0}
          onChange={() => {}}
          showUnboundTokenPicker={false}
        />
      </WorkspaceDocProvider>,
    );
    expect(
      screen.queryByRole('button', { name: 'Token binding: X' }),
    ).toBeNull();
    expect(screen.getByText('X').tagName).toBe('LABEL');
  });
});
