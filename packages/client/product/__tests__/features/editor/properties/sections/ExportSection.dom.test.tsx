import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import { describe, expect, it, afterEach } from 'vitest';
import { screen, waitFor, cleanup } from '@testing-library/react';
import { renderWithDoc } from '../../../../_test-utils';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { ExportSection } from '@/features/editor/ui/properties/sections/ExportSection';
import { createNode } from '@repo/engine/nodes';

/** Seed a single rect; render the Export section for it. */
async function renderRect() {
  const utils = await renderWithDoc(
    <PropertyPanelSelectionHarness ids={['rect']} component={ExportSection} />,
    {
      setup: (doc) => {
        const page = doc.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({
          ...createNode('rect', {
            transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
          }),
          id: 'rect',
        });
      },
    },
  );
  const page = utils.doc.getPages()[0];
  const readSettings = () =>
    page.sceneGraph.getNode('rect')?.components.exportSettings?.settings ?? [];
  return { ...utils, readSettings };
}

afterEach(() => cleanup());

async function openExport(
  user: Awaited<ReturnType<typeof renderRect>>['user'],
) {
  const toggle = screen
    .getAllByRole('button', { name: 'Export' })
    .find((button) => button.hasAttribute('aria-expanded'))!;
  await user.click(toggle);
}

describe('ExportSection', () => {
  it('opens an unsaved default and keeps what is changed in it, on one row', async () => {
    const { user, readSettings } = await renderRect();
    const toggle = screen
      .getAllByRole('button', { name: 'Export' })
      .find((button) => button.hasAttribute('aria-expanded'))!;

    expect((toggle as HTMLButtonElement).disabled).toBe(false);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByLabelText('Export format')).toBeNull();

    await user.click(toggle);

    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(
      screen.getByRole('combobox', { name: 'Export format' }).textContent,
    ).toContain('PNG');
    expect((screen.getByLabelText('Scale') as HTMLInputElement).value).toBe(
      '1',
    );
    expect(readSettings()).toHaveLength(0);

    await user.click(screen.getByRole('combobox', { name: 'Export format' }));
    await user.click(await screen.findByRole('option', { name: 'JPG' }));

    await waitFor(() => expect(readSettings()[0]?.format).toBe('jpg'));
    expect(readSettings()).toHaveLength(1);
    // One setting is all there is to set: nothing adds another or takes it away.
    expect(screen.queryByRole('button', { name: 'Add export' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove export' })).toBeNull();
    expect(screen.queryByLabelText('Suffix')).toBeNull();
  });

  it('shows every setting a file already holds, removable down to the last', async () => {
    const { user, readSettings, doc } = await renderRect();
    await openExport(user);
    await doc.atomic('Seed settings', () => {
      doc.getPages()[0]!.sceneGraph.updateComponent('rect', 'exportSettings', {
        settings: [
          { format: 'png', scale: 2, suffix: '@2x', contentsOnly: true },
          { format: 'svg', scale: 1, suffix: '', contentsOnly: true },
        ],
      });
    });
    const remove = () =>
      screen.queryAllByRole('button', { name: 'Remove export' });
    await waitFor(() => expect(remove()).toHaveLength(2));

    await user.click(remove()[0]!);
    await waitFor(() =>
      expect(readSettings().map(({ format }) => format)).toEqual(['svg']),
    );
    expect(remove()).toHaveLength(0);
  });

  it('normalizes scale to 1 and removes the scale editor when switching to SVG', async () => {
    const { user, readSettings, doc } = await renderRect();
    await openExport(user);
    await doc.atomic('Seed scale', () => {
      doc.getPages()[0]!.sceneGraph.updateComponent('rect', 'exportSettings', {
        settings: [{ format: 'png', scale: 2, suffix: '', contentsOnly: true }],
      });
    });
    await waitFor(() => expect(readSettings()[0]?.scale).toBe(2));

    await user.click(screen.getByRole('combobox', { name: 'Export format' }));
    await user.click(await screen.findByRole('option', { name: 'SVG' }));

    await waitFor(() =>
      expect(readSettings()[0]).toMatchObject({ format: 'svg', scale: 1 }),
    );
    expect(screen.queryByLabelText('Scale')).toBeNull();
  });
});
