import '@/styles/index.css';
import '../../_setup/clientHost';
import { cleanup, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { TokensView } from '@/features/tokens/panel';
import { PANEL_SEGMENTS_CLASS } from '@/features/tokens/panel/panelSegments';
import { EditorListSearch } from '@/shared/app-shell/sidebar/EditorListSearch';
import { SegmentedControl } from '@repo/ui-kit/inputs/SegmentedControl';
import { applyUtilities } from '../../_setup/applyBrowserUtilities';
import { renderWithDoc } from '../../_test-utils';
import { addTestSet } from '../../_tokenTestUtils';

afterEach(cleanup);

it('lays out the token list and shows the resolved value on each row', async () => {
  await page.viewport(900, 720);
  const { container } = await renderWithDoc(
    createElement(
      'div',
      {
        style: { display: 'flex', width: 340, height: 650 },
        className: 'bg-app-shell',
      },
      createElement(TokensView),
    ),
    {
      setup(doc) {
        addTestSet(doc.tokenStore, {
          id: 'ui',
          name: 'Crystal UI',
          tokens: {
            'ui.color.chrome': {
              name: 'ui.color.chrome',
              type: 'color',
              value: { type: 'color', source: '#f2f2f2ff' },
            },
            'ui.color.control': {
              name: 'ui.color.control',
              type: 'color',
              value: { type: 'color', source: '#e8e8e8ff' },
            },
            'ui.radius.row': {
              name: 'ui.radius.row',
              type: 'borderRadius',
              value: { type: 'borderRadius', source: '6' },
            },
          },
        });
      },
    },
  );
  await applyUtilities();
  const panel = container.firstElementChild!;
  const bounds = panel.getBoundingClientRect();
  const btn = (name: string) => screen.getByRole('button', { name });
  const search = screen
    .getByRole('searchbox', { name: 'Search tokens' })
    .closest('label')!;
  const list = btn('List');
  const add = btn('Add token');
  const addTheme = btn('Add theme');
  const color = btn('Color');
  const first = btn('chrome');
  const second = btn('control');
  const radius = btn('row');
  // Every box starts 12px from the panel's edge and ends as far from the other
  // one; a control beside a field stands 8px after it.
  for (const [el, top, left, width, height] of [
    [list, 0, 12, 24, 24],
    [search, 32, 12, 278, 30],
    [add, 32, 298, 30, 30],
    [addTheme, 70, 12, 316, 30],
    [color.parentElement!, 116, 12, 316, 30],
    [first, 146, 12, 316, 30],
    [second, 177, 12, 316, 30],
    [btn('Border radius').parentElement!, 223, 12, 316, 30],
    [radius, 253, 12, 316, 30],
  ] as const) {
    const rect = el.getBoundingClientRect();
    expect(
      [rect.top - bounds.top, rect.left - bounds.left, rect.width, rect.height],
      el.textContent || el.ariaLabel || 'search',
    ).toEqual([top, left, width, height]);
  }
  // The view that is on is grey; the search is a field, raised off the list.
  expect(getComputedStyle(list).backgroundColor).toBe('rgb(239, 239, 239)');
  expect(getComputedStyle(search).backgroundColor).toBe('rgb(252, 252, 252)');
  expect(first.textContent).toContain('#F2F2F2');
  const value = screen.getByText('#E8E8E8');
  expect(value.getBoundingClientRect().right).toBe(bounds.right - 20);
  // A value is quieter than the name it belongs to.
  expect(getComputedStyle(value).color).toBe('rgb(115, 115, 115)');
  expect(getComputedStyle(screen.getByText('control')).color).toBe(
    'rgb(74, 74, 74)',
  );
  expect(getComputedStyle(radius).fontSize).toBe('12px');
  await page.getByRole('button', { name: 'control', exact: true }).hover();
  expect(getComputedStyle(screen.getByText('control')).color).toBe(
    'rgb(23, 23, 23)',
  );
  await page.getByRole('button', { name: 'control', exact: true }).click();
  const dialog = await screen.findByRole('dialog', { name: 'Edit Token' });
  await applyUtilities();
  expect(dialog.getBoundingClientRect().width).toBe(320);
  expect(dialog.firstElementChild!.getBoundingClientRect().height).toBe(180);
  expect(
    getComputedStyle(dialog.firstElementChild!.firstElementChild!)
      .backgroundColor,
  ).toBe('rgb(232, 232, 232)');
  await expect
    .poll(() => getComputedStyle(second.parentElement!).backgroundColor)
    .toBe('rgb(239, 239, 239)');
  await page.getByRole('button', { name: 'chrome', exact: true }).click();
  expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe(
    'ui.color.chrome',
  );
  await page.getByRole('button', { name: 'Add token', exact: true }).click();
  await screen.findByRole('dialog', { name: 'New Token' });
});

it('draws the theme switch with the fill and the edge of the search above it', async () => {
  render(
    createElement(
      'div',
      null,
      createElement(EditorListSearch, {
        label: 'Search tokens',
        query: '',
        onQueryChange: () => {},
      }),
      createElement(SegmentedControl<'light' | 'dark'>, {
        ariaLabel: 'Themes',
        className: PANEL_SEGMENTS_CLASS,
        value: 'light',
        onChange: () => {},
        options: [
          { value: 'light', content: 'Light' },
          { value: 'dark', content: 'Dark' },
        ],
      }),
    ),
  );
  await applyUtilities();
  const field = getComputedStyle(
    screen.getByRole('searchbox', { name: 'Search tokens' }).closest('label')!,
  );
  const themes = getComputedStyle(
    screen.getByRole('group', { name: 'Themes' }),
  );
  expect(themes.backgroundColor).toBe(field.backgroundColor);
  // A `shadow-*` utility writes its empty layers before the edge.
  expect(themes.boxShadow.endsWith(field.boxShadow)).toBe(true);
  expect(
    getComputedStyle(screen.getByRole('button', { name: 'Dark' })).color,
  ).not.toBe(
    getComputedStyle(screen.getByRole('button', { name: 'Light' })).color,
  );
});
