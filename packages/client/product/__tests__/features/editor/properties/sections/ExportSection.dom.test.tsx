import { describe, expect, it, afterEach } from 'vitest';
import React from 'react';
import { screen, waitFor, cleanup } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';
import { renderWithDoc } from '../../../../_test-utils';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { ExportSection } from '@/features/editor/ui/properties/sections/ExportSection';
import { createNode } from '@repo/engine/nodes';

/** Seed a single rect; render the Export section for it. */
async function renderRect() {
  const utils = await renderWithDoc(<ExportSection ids={['rect']} />, {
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
  });
  const page = utils.doc.getPages()[0];
  const readSettings = () =>
    page.sceneGraph.getNode('rect')?.components.exportSettings?.settings ?? [];
  return { ...utils, readSettings };
}

const addRow = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByLabelText('Add export'));

afterEach(() => cleanup());

describe('ExportSection', () => {
  it('uses the shared quiet inspector empty-state treatment', async () => {
    await renderRect();

    const empty = screen.getByText('No export settings');
    expect(empty.classList.contains('h-7')).toBe(true);
    expect(empty.classList.contains('text-editor-label-muted')).toBe(true);
    expect(empty.classList.contains('italic')).toBe(false);
    expect(empty.classList.contains('opacity-60')).toBe(false);
  });

  it('adds a default PNG @1× export row to a node', async () => {
    const { user, readSettings } = await renderRect();
    await addRow(user);
    await waitFor(() => {
      const s = readSettings();
      expect(s).toHaveLength(1);
      expect(s[0]?.format).toBe('png');
      expect(s[0]?.scale).toBe(1);
    });
  });

  it('changes an export row format to JPG via the Select', async () => {
    const { user, readSettings } = await renderRect();
    await addRow(user);
    await waitFor(() => expect(readSettings()).toHaveLength(1));

    await user.click(screen.getByRole('combobox', { name: 'Export format' }));
    await user.click(await screen.findByRole('option', { name: 'JPG' }));

    await waitFor(() => expect(readSettings()[0]?.format).toBe('jpg'));
  });

  it('normalizes scale to 1 and removes the scale editor when switching to SVG', async () => {
    const { user, readSettings, doc } = await renderRect();
    await addRow(user);
    await waitFor(() => expect(readSettings()).toHaveLength(1));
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

  it('stores a typed suffix on the row', async () => {
    const { user, readSettings } = await renderRect();
    await addRow(user);
    await waitFor(() => expect(readSettings()).toHaveLength(1));

    await user.type(screen.getByLabelText('Suffix'), '@2x{Enter}');
    await waitFor(() => expect(readSettings()[0]?.suffix).toBe('@2x'));
  });

  it('removes an export row (clearing the component when empty)', async () => {
    const { user, readSettings } = await renderRect();
    await addRow(user);
    await waitFor(() => expect(readSettings()).toHaveLength(1));

    await user.click(screen.getByTitle('Remove export'));
    await waitFor(() => expect(readSettings()).toHaveLength(0));
  });
});
