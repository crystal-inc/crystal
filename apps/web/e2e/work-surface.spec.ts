import { expect, test } from '@playwright/test';

test('keeps the dashboard work surface fixed-light inside dark shell chrome', async ({
  page,
}) => {
  await page.goto('/');
  await page.evaluate(() => document.documentElement.classList.add('dark'));

  await expect(page.locator('[data-work-surface]')).toHaveCSS(
    'background-color',
    'rgb(252, 252, 252)',
  );
  await expect(
    page.getByRole('heading', { name: 'What can I design for you?' }),
  ).toHaveCSS('color', 'rgb(17, 19, 24)');
  await expect(
    page.getByRole('button', {
      name: 'Design a personal finance dashboard',
    }),
  ).toHaveCSS('background-color', 'rgb(243, 243, 243)');
  await expect(
    page.getByRole('region', { name: 'Workspace dashboard' }),
  ).toHaveCSS('background-color', 'rgb(23, 23, 27)');
});
