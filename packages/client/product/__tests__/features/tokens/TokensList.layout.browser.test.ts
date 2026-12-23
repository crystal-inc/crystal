import '@/styles/index.css';
import '../../_setup/clientHost';
import { cleanup, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { TokensView } from '@/features/tokens/panel';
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
  expect(getComputedStyle(add).opacity).toBe('1');
  const theme = getComputedStyle(addTheme);
  expect(getComputedStyle(add).color).toBe(theme.color);
  expect(getComputedStyle(add).fontWeight).toBe(theme.fontWeight);
  expect(getComputedStyle(add.querySelector('svg')!).color).toBe(theme.color);
  const color = btn('Color');
  const first = btn('chrome');
  const second = btn('control');
  const radius = btn('row');
  for (const [el, top] of [
    [list, 0],
    [search, 34],
    [color.parentElement!, 110],
    [first, 140],
    [second, 174],
    [btn('Border radius').parentElement!, 212],
    [radius, 242],
  ] as const) {
    const rect = el.getBoundingClientRect();
    expect(rect.top - bounds.top, el.textContent).toBe(top);
    expect(rect.height).toBe(30);
    expect(rect.left - bounds.left).toBe(12);
    expect(rect.width).toBe(el === list ? 30 : 322);
  }
  const tokenRect = add.getBoundingClientRect();
  const themeRect = addTheme.getBoundingClientRect();
  expect(tokenRect.top - bounds.top).toBe(68);
  expect(themeRect.top).toBe(tokenRect.top);
  expect(themeRect.left - tokenRect.right).toBe(4);
  expect(tokenRect.width).toBe(themeRect.width);
  expect(tokenRect.left).toBe(search.getBoundingClientRect().left);
  expect(themeRect.right).toBe(search.getBoundingClientRect().right);
  expect(tokenRect.height).toBe(30);
  expect(themeRect.height).toBe(30);
  // The view that is on is grey; the search is a field, raised off the list.
  expect(getComputedStyle(list).backgroundColor).toBe('rgb(239, 239, 239)');
  expect(getComputedStyle(search).backgroundColor).toBe('rgb(252, 252, 252)');
  expect(first.textContent).toContain('#F2F2F2');
  expect(screen.getByText('#E8E8E8').getBoundingClientRect().right).toBe(
    bounds.right - 18,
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
  expect(getComputedStyle(second.parentElement!).backgroundColor).toBe(
    'rgb(239, 239, 239)',
  );
  await page.getByRole('button', { name: 'chrome', exact: true }).click();
  expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe(
    'ui.color.chrome',
  );
  await page.getByRole('button', { name: 'Add token', exact: true }).click();
  await screen.findByRole('dialog', { name: 'New Token' });
});
