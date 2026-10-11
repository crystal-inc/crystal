import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import { describe, expect, it, afterEach } from 'vitest';
import { screen, waitFor, cleanup } from '@testing-library/react';
import { renderWithDoc } from '../../../../_test-utils';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { ExportSection } from '@/features/editor/ui/properties/sections/ExportSection';
import { save } from '../../../../_setup/clientHost';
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
  it('starts collapsed and reveals the default PNG @1× row, with an add action', async () => {
    const { user, readSettings } = await renderRect();
    const toggle = screen
      .getAllByRole('button', { name: 'Export' })
      .find((button) => button.hasAttribute('aria-expanded'))!;

    expect((toggle as HTMLButtonElement).disabled).toBe(false);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByRole('button', { name: 'Add export' })).toBeTruthy();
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
  });

  it('changes an export row format to JPG via the Select', async () => {
    const { user, readSettings } = await renderRect();
    await openExport(user);

    await user.click(screen.getByRole('combobox', { name: 'Export format' }));
    await user.click(await screen.findByRole('option', { name: 'JPG' }));

    await waitFor(() => expect(readSettings()[0]?.format).toBe('jpg'));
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

  it('adds a second row beside the default one', async () => {
    const { user, readSettings } = await renderRect();
    await openExport(user);

    await user.click(screen.getByRole('button', { name: 'Add export' }));
    await waitFor(() => expect(readSettings()).toHaveLength(2));
    expect(
      screen.getAllByRole('combobox', { name: 'Export format' }),
    ).toHaveLength(2);
    // No suffix field for now; the stored suffix stays as it was.
    expect(screen.queryByLabelText('Suffix')).toBeNull();
  });

  it('removes an export row (clearing the component when empty)', async () => {
    const { user, readSettings } = await renderRect();
    await openExport(user);
    await user.click(screen.getByRole('combobox', { name: 'Export format' }));
    await user.click(await screen.findByRole('option', { name: 'JPG' }));
    await waitFor(() => expect(readSettings()).toHaveLength(1));

    await user.click(screen.getByTitle('Remove export'));
    await waitFor(() => expect(readSettings()).toHaveLength(0));
  });
});

it('offers a local HTML export for the selected node', async () => {
  const { user } = await renderRect();
  await openExport(user);
  expect(screen.getByRole('button', { name: 'Export HTML' })).toBeTruthy();
});

it('saves HTML for the inspector selection without mutating its document', async () => {
  save.mockClear();
  const { user, doc } = await renderRect();
  const graph = doc.getPages()[0]!.sceneGraph;
  const version = graph.getVersion();
  await openExport(user);
  await user.click(screen.getByRole('button', { name: 'Export HTML' }));
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith(
      expect.stringContaining('<!doctype html>'),
      'Rectangle.html',
      'text/html',
    ),
  );
  expect(graph.getVersion()).toBe(version);
});
