import '@/styles/index.css';
import '../../../_setup/clientHost';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { createTestNode } from '@repo/engine/testing';
import { variantAxisId } from '@repo/engine/scene';
import { WorkSpaceComponents } from '@/features/editor/templates/primary/WorkSpaceComponents';
import { applyUtilities } from '../../../_setup/applyBrowserUtilities';
import { renderWithProductData } from '../../../_test-utils';

afterEach(cleanup);

it('opens a real component preview on one click and switches variants locally', async () => {
  await page.viewport(900, 720);
  const { container, doc } = await renderWithProductData(
    createElement(
      'div',
      {
        style: { display: 'flex', width: 340, height: 650 },
        className: 'bg-app-shell',
      },
      createElement(WorkSpaceComponents, { rootName: 'Untitled' }),
    ),
    {
      setup(doc) {
        const graph = doc.getPages()[0]!.sceneGraph;
        const axis = variantAxisId('size');
        const style = variantAxisId('variant');
        const variants = ['Small', 'Medium', 'Large'].map((size, index) => ({
          ...createTestNode('frame', {
            componentVariant: {
              coordinates: {
                [axis]: size,
                [style]: size === 'Large' ? 'Secondary' : 'Primary',
              },
            },
            children: { clipContent: false },
            transform: {
              x: 0,
              y: 0,
              width: 80 + index * 20,
              height: 36,
              rotation: 0,
            },
          }),
          name: size,
        }));
        const set = {
          ...createTestNode('frame', {
            componentSet: {
              defaultVariantId: variants[1]!.id,
              variantAxes: [
                {
                  id: style,
                  name: 'Variant',
                  values: ['Primary', 'Secondary'],
                  defaultValue: 'Primary',
                },
                {
                  id: axis,
                  name: 'Size',
                  values: variants.map((v) => v.name),
                  defaultValue: 'Medium',
                },
              ],
            },
          }),
          name: 'Controls/Button',
        };
        graph.addNode(set);
        for (const variant of variants) graph.addNode(variant, set.id);
      },
    },
  );
  const button = (name: RegExp) => screen.getByRole('button', { name });
  await page.getByRole('button', { name: /^Controls/ }).click();
  await applyUtilities();
  const panel = container.firstElementChild!.getBoundingClientRect();
  const row = button(/^Button/);
  const search = screen
    .getByRole('searchbox', { name: 'Search components' })
    .closest('label')!;
  expect(search.getBoundingClientRect().width).toBe(316);
  expect(row.getBoundingClientRect().top - panel.top).toBe(107);
  expect(row.getBoundingClientRect().height).toBe(30);
  expect(
    screen.getByText('Button').getBoundingClientRect().left - panel.left,
  ).toBe(68);
  const undoDepth = doc.undo.undoStackLength;
  await page.getByRole('button', { name: /^Button/ }).click();
  const dialog = await screen.findByRole('dialog', {
    name: 'Component preview',
  });
  await applyUtilities();
  await waitFor(() =>
    expect(dialog.getBoundingClientRect().left - panel.left).toBe(352),
  );
  expect(dialog.getBoundingClientRect().width).toBe(320);
  expect(dialog.getBoundingClientRect().height).toBe(388);
  expect(dialog.firstElementChild!.getBoundingClientRect().height).toBe(180);
  // The open row is grey; the search is a field, raised off the list.
  await waitFor(() =>
    expect(getComputedStyle(row).backgroundColor).toBe('rgb(239, 239, 239)'),
  );
  expect(getComputedStyle(search).backgroundColor).toBe('rgb(252, 252, 252)');
  expect(button(/^Medium$/).getAttribute('aria-pressed')).toBe('true');
  await waitFor(() =>
    expect(dialog.querySelector('img')?.src).toContain('data:image/svg+xml'),
  );
  const track = screen.getByRole('group', { name: 'Size' });
  document.documentElement.classList.add('dark');
  try {
    expect(getComputedStyle(button(/^Medium$/)).backgroundColor).not.toBe(
      getComputedStyle(track).backgroundColor,
    );
    // The row fades to the dark theme's colour, the variant takes it at once.
    await waitFor(() =>
      expect(getComputedStyle(row).color).toBe(
        getComputedStyle(button(/^Medium$/)).color,
      ),
    );
  } finally {
    document.documentElement.classList.remove('dark');
  }
  const medium = dialog.querySelector('img')!.src;
  await page.getByRole('button', { name: 'Large' }).click();
  expect(button(/^Large$/).getAttribute('aria-pressed')).toBe('true');
  expect(button(/^Secondary$/).getAttribute('aria-pressed')).toBe('true');
  await waitFor(() =>
    expect(dialog.querySelector('img')!.src).not.toBe(medium),
  );
  expect(doc.undo.undoStackLength).toBe(undoDepth);
  await page.getByRole('button', { name: /^Controls/ }).click();
  expect(
    screen.queryByRole('dialog', { name: 'Component preview' }),
  ).toBeNull();
});
